import { timingSafeEqual } from 'node:crypto';
import { runSampleJob } from '../../../lib/production/runner.ts';

type Runner = Parameters<typeof runSampleJob>[0];
const batchLimit = 3;
const budgetMs = 12_000;

export function contentRunnerHandler(secret: string | undefined, connect: (signal: AbortSignal) =>
  Promise<{ database: Runner; close(): Promise<void> }>, now = () => performance.now()) {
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
    if (request.body !== null) return json(400, { error: 'unexpected body' });

    const deadline = now() + budgetMs;
    const signal = AbortSignal.timeout(budgetMs);
    let connection: Awaited<ReturnType<typeof connect>> | undefined;
    const counts = { completed: 0, failed: 0, leaseLost: 0 };
    try {
      connection = await connect(signal);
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
