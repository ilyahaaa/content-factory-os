import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runSampleJob } from '../lib/production/runner.ts';
import { contentRunnerHandler } from '../supabase/functions/content-runner/handler.ts';

const secret = 'fixture_'.repeat(6);
const identity = {
  tenant: '10000000-0000-0000-0000-000000000001', project: '20000000-0000-0000-0000-000000000001',
  id: '30000000-0000-0000-0000-000000000001', lease: '40000000-0000-0000-0000-000000000001',
};

test('a malformed payload can fail only its intact lease', async () => {
  let failures = 0;
  const finish = async (fence: typeof identity, sample: unknown) => {
    assert.deepEqual(fence, identity);
    assert.equal(sample, null);
    failures++;
    return 'failed' as const;
  };
  assert.equal(await runSampleJob({ claim: async () => ({ ...identity, version: 2 }), finish }), 'failed');
  assert.equal(await runSampleJob({ claim: async () => ({ ...identity, lease: 'invalid' }), finish }), 'invalid-claim');
  assert.equal(failures, 1);
});

test('edge authorization gates bounded claims and closes the connection', async () => {
  let claims = 0;
  let closes = 0;
  const handle = contentRunnerHandler(secret, async () => ({
    reserve: async () => true,
    database: { claim: async () => { claims++; return identity; }, finish: async () => 'failed' },
    close: async () => { closes++; },
  }));
  const request = (token: string, body?: string) => new Request('https://fixture.test/runner',
    { method: 'POST', headers: { authorization: 'Bearer ' + token }, body });
  assert.equal((await handle(request('wrong'))).status, 401);
  assert.equal((await handle(request(secret, '{"limit":4}'))).status, 400);
  assert.equal((await handle(request(secret, '[]'))).status, 400);
  assert.equal((await handle(request(secret, ' '.repeat(65) + '{}'))).status, 400);
  assert.equal(claims, 0);
  assert.deepEqual(await (await handle(request(secret))).json(), { completed: 0, failed: 3, leaseLost: 0 });
  assert.equal(claims, 3);
  assert.equal(closes, 1);
  assert.equal((await handle(request(secret, '{}'))).status, 200);
  assert.equal(claims, 6);
  assert.equal(closes, 2);
});

test('edge stops starting work at the deadline', async () => {
  let clock = 0;
  let claims = 0;
  const handle = contentRunnerHandler(secret, async () => ({
    reserve: async () => true,
    database: {
      claim: async () => { claims++; clock = 12_000; return identity; },
      finish: async () => null,
    },
    close: async () => {},
  }), () => clock);
  const response = await handle(new Request('https://fixture.test/runner',
    { method: 'POST', headers: { authorization: 'Bearer ' + secret } }));
  assert.deepEqual(await response.json(), { completed: 0, failed: 0, leaseLost: 1 });
  assert.equal(claims, 1);
});

test('database quota denies work before any claim', async () => {
  let closed = false;
  const handle = contentRunnerHandler(secret, async () => ({
    reserve: async () => false,
    database: {
      claim: async () => { assert.fail('claim outside quota'); },
      finish: async () => { assert.fail('finish outside quota'); },
    },
    close: async () => { closed = true; },
  }));
  const response = await handle(new Request('https://fixture.test/runner',
    { method: 'POST', body: '{}', headers: { authorization: 'Bearer ' + secret } }));
  assert.equal(response.status, 429);
  assert.equal(closed, true);
});
