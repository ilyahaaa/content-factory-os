import { generateSample, parseLease } from './sample.ts';

export function contentDatabaseUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'postgresql:' && url.hostname && url.password && url.pathname.length > 1 &&
        /^cfos_content_login(?:\.[a-z0-9]+)?$/.test(decodeURIComponent(url.username)) && !url.search && !url.hash) return url.href;
  } catch {
    // Configuration errors never include the connection string.
  }
  throw new Error('Set a valid CONTENT_RUNNER_DATABASE_URL for the restricted runner account.');
}

export async function runSampleJob(database: {
  claim(): Promise<unknown>;
  finish(job: ReturnType<typeof parseLease>, sample: ReturnType<typeof generateSample> | null): Promise<'completed' | 'failed' | null>;
}) {
  const claimed = await database.claim();
  if (claimed === null) return 'idle';
  const job = parseLease(claimed);
  let sample: ReturnType<typeof generateSample> | null = null;
  try {
    sample = generateSample(job);
  } catch {
    // The database records a terminal validation failure without retaining invalid sample text.
  }
  return await database.finish(job, sample) ?? 'lease-lost';
}
