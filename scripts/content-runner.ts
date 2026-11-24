import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { contentDatabaseUrl, runSampleJob, sampleProvider } from '../lib/production/runner.ts';

async function main() {
  const provider = sampleProvider(process.env.CONTENT_GENERATION_PROVIDER);
  const database = new Pool({
    connectionString: contentDatabaseUrl(process.env.CONTENT_RUNNER_DATABASE_URL),
    ssl: { rejectUnauthorized: true, ca: process.env.CONTENT_RUNNER_DATABASE_CA || undefined },
    max: 1,
    connectionTimeoutMillis: 4000,
    query_timeout: 10000,
    statement_timeout: 9000,
    idleTimeoutMillis: 5000,
  });
  database.on('error', () => {});
  const databaseAdapter: Parameters<typeof runSampleJob>[0] = {
    async claim() {
      const { rows } = await database.query<{ claim: unknown }>('select public.cfos_content_claim() as claim');
      return rows[0].claim;
    },
    async finish(job, sample) {
      const { rows } = await database.query<{ status: 'completed' | 'failed' | null }>(
        'select public.cfos_content_finish($1, $2, $3, $4, $5::jsonb) as status',
        [job.tenant, job.project, job.id, job.lease, sample === null ? null : JSON.stringify(sample)],
      );
      return rows[0].status;
    },
  };
  const watch = process.argv.includes('--watch');
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let failures = 0;
  try {
    do {
      let interval = 0;
      try {
        const status = await runSampleJob(databaseAdapter, provider);
        failures = 0;
        if (status !== 'idle') console.log('Sample runner status', status);
        if (!watch && (status === 'failed' || status === 'lease-lost' || status === 'invalid-claim')) process.exitCode = 1;
        if (status === 'idle' || status === 'invalid-claim') interval = 3000;
      } catch (error) {
        if (!watch) throw error;
        failures = Math.min(failures + 1, 6);
        interval = 1000 * 2 ** failures;
        console.error('Sample runner database operation failed. Retrying in seconds:', interval / 1000);
      }
      if (watch && interval && !shutdown.signal.aborted) {
        await delay(interval, undefined, { signal: shutdown.signal }).catch(error => {
          if (error.name !== 'AbortError') throw error;
        });
      }
    } while (watch && !shutdown.signal.aborted);
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await database.end();
  }
}

main().catch(() => {
  console.error('The sample runner could not process a job. Check its restricted database connection and permissions.');
  process.exitCode = 1;
});
