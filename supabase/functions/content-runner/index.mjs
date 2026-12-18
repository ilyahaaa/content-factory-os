import pg from 'npm:pg@8.23.1';
import { contentDatabaseUrl, sampleProvider } from '../../../lib/production/runner.ts';
import { contentRunnerHandler } from './handler.ts';

Deno.serve(contentRunnerHandler(Deno.env.get('CONTENT_RUNNER_TRIGGER_SECRET'), async signal => {
  sampleProvider(Deno.env.get('CONTENT_GENERATION_PROVIDER'));
  signal.throwIfAborted();
  const client = new pg.Client({
    connectionString: contentDatabaseUrl(Deno.env.get('CONTENT_RUNNER_DATABASE_URL')),
    ssl: { rejectUnauthorized: true, ca: Deno.env.get('CONTENT_RUNNER_DATABASE_CA') || undefined },
    connectionTimeoutMillis: 3000,
    query_timeout: 2500,
    statement_timeout: 2200,
  });
  client.on('error', () => {});
  let closing;
  const close = () => closing ??= client.end();
  const abort = () => { void close().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const query = (...args) => {
    signal.throwIfAborted();
    return client.query(...args);
  };
  try {
    await client.connect();
    return {
      close: () => {
        signal.removeEventListener('abort', abort);
        return close();
      },
      async reserve() {
        return (await query('select public.cfos_content_edge_reserve() as allowed')).rows[0].allowed === true;
      },
      database: {
        async claim() {
          return (await query('select public.cfos_content_claim() as value')).rows[0].value;
        },
        async finish(job, sample) {
          const fence = [job.tenant, job.project, job.id, job.lease];
          const heartbeat = await query('select public.cfos_content_heartbeat($1,$2,$3,$4) as value', fence);
          if (!heartbeat.rows[0].value) return null;
          return (await query('select public.cfos_content_finish($1,$2,$3,$4,$5::jsonb) as value',
            [...fence, sample === null ? null : JSON.stringify(sample)])).rows[0].value;
        },
      },
    };
  } catch (error) {
    signal.removeEventListener('abort', abort);
    await close().catch(() => {});
    throw error;
  }
}));
