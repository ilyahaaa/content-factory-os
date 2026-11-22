import { Pool } from 'pg';
import { contentDatabaseUrl, runSampleJob } from '../lib/production/runner.ts';

async function main() {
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
  try {
    const status = await runSampleJob({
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
    });
    console.log('Sample runner status', status);
    if (status === 'failed' || status === 'lease-lost') process.exitCode = 1;
  } finally {
    await database.end();
  }
}

main().catch(() => {
  console.error('The sample runner could not process a job. Check its restricted database connection and permissions.');
  process.exitCode = 1;
});
