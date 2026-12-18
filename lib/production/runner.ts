import { requireZeroCostProvider } from './providers.ts';
import { generateSample, parseLease, parseLeaseIdentity, type LeaseIdentity } from './sample.ts';

const providers = [{ id: 'sample', execution: 'offline', maxCost: 0, generate: generateSample }] as const;

export function sampleProvider(requested: string | undefined = 'sample') {
  return requireZeroCostProvider(providers, requested, 'offline');
}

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
  finish(job: LeaseIdentity, sample: ReturnType<typeof generateSample> | null): Promise<'completed' | 'failed' | null>;
}, provider = sampleProvider()) {
  const claimed = await database.claim();
  if (claimed === null) return 'idle';
  let identity: LeaseIdentity;
  try {
    identity = parseLeaseIdentity(claimed);
  } catch {
    // Without an intact fence, only lease expiry can recover the claim.
    return 'invalid-claim';
  }
  let sample: ReturnType<typeof generateSample> | null = null;
  try {
    sample = provider.generate(parseLease(claimed));
  } catch {
    // The database records a terminal validation failure without retaining invalid sample text.
  }
  return await database.finish(identity, sample) ?? 'lease-lost';
}
