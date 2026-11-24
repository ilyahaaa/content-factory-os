import { timingSafeEqual } from 'node:crypto';
import { runSampleJob } from '../../../lib/production/runner.ts';

type Runner = Parameters<typeof runSampleJob>[0];
const batchLimit = 3;
const budgetMs = 12_000;

async function emptyPayload(request: Request, signal: AbortSignal) {
  if (!request.body) return true;
  const reader = request.body.getReader();
  const payload = new Uint8Array(64);
  let length = 0;
  const stop = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    while (true) {
      const next = await reader.read();
      if (signal.aborted) return false;
      if (next.done) break;
      if (length + next.value.length > payload.length) {
        void reader.cancel().catch(() => {});
        return false;
      }
      payload.set(next.value, length);
      length += next.value.length;
    }
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(payload.subarray(0, length));
    if (!length) return true;
    const parsed = JSON.parse(decoded);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && !Object.keys(parsed).length;
  } catch {
    return false;
  } finally {
    signal.removeEventListener('abort', stop);
    reader.releaseLock();
  }
}

export function contentRunnerHandler(secret: string | undefined, connect: (signal: AbortSignal) =>
  Promise<{ database: Runner; reserve(): Promise<boolean>; close(): Promise<void> }>, now = () => performance.now()) {
  const encoder = new TextEncoder();
  const expected = secret && /^[A-Za-z0-9_-]{43,128}$/.test(secret) ? encoder.encode('Bearer ' + secret) : null;
  return async (request: Request): Promise<Response> => {
    const json = (status: number, data: object) => Response.json(data, { status });
    if (request.method !== 'POST') return json(405, { error: 'method' });
    if (!expected) return json(503, { error: 'unconfigured' });
    const supplied = encoder.encode(request.headers.get('authorization') ?? '');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return json(401, { error: 'authorization' });
    }
    const deadline = now() + budgetMs;
    const signal = AbortSignal.timeout(budgetMs);
    if (!await emptyPayload(request, signal)) return json(400, { error: 'unexpected body' });
    let connection: Awaited<ReturnType<typeof connect>> | undefined;
    const counts = { completed: 0, failed: 0, leaseLost: 0 };
    try {
      connection = await connect(signal);
      if (!await connection.reserve()) return json(429, { error: 'daily quota unavailable' });
      for (let index = 0; index < batchLimit && !signal.aborted && now() < deadline; index++) {
        const status = await runSampleJob(connection.database);
        if (status === 'idle') break;
        if (status === 'invalid-claim') return json(503, { error: status, ...counts });
        if (status === 'lease-lost') counts.leaseLost++;
        else counts[status]++;
      }
      return json(200, counts);
    } catch {
      return json(503, { error: 'queue unavailable', ...counts });
    } finally {
      await connection?.close().catch(() => {});
    }
  };
}
