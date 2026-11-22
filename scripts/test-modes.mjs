import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { setTimeout } from 'node:timers/promises';

async function availablePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function withServer(mode, configured, verify) {
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production',
    CFOS_MODE: mode ?? '', CFOS_SUPABASE_URL: '', CFOS_SUPABASE_PUBLISHABLE_KEY: '', CFOS_STAGE_ORIGIN: '',
    TELEGRAM_BOT_ID: '', TELEGRAM_BOT_TOKEN: '', TELEGRAM_WEBHOOK_URL: '', TELEGRAM_WEBHOOK_SECRET: '',
    TELEGRAM_DATABASE_URL: '', TELEGRAM_DATABASE_CA_PEM: '',
  };
  if (configured) Object.assign(env, {
    CFOS_SUPABASE_URL: 'http://127.0.0.1:1',
    CFOS_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    CFOS_STAGE_ORIGIN: origin,
    TELEGRAM_BOT_TOKEN: '314:fixture_value_never_contact_telegram',
    TELEGRAM_WEBHOOK_URL: 'https://pilot.example.test/api/telegram/webhook',
    TELEGRAM_WEBHOOK_SECRET: 'test_only_webhook_secret_with_32_chars',
    TELEGRAM_DATABASE_URL: 'postgresql://cfos_telegram_login:fixture@127.0.0.1:1/postgres',
  });
  if (configured && mode === 'staging') env.TELEGRAM_BOT_ID = '314';
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  const exit = once(child, 'exit');
  const get = (path, options) => fetch(origin + path, { ...options, redirect: 'manual', signal: AbortSignal.timeout(5000) });
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (typeof child.exitCode === 'number') throw new Error(output);
      const response = await get('/').catch(() => null);
      if (response) {
        await response.body?.cancel();
        await verify(get, origin);
        return;
      }
      await setTimeout(100);
    }
    throw new Error(`Next.js failed to start.\n${output}`);
  } finally {
    child.kill();
    await exit;
  }
}

await withServer('demo', false, async get => {
  for (const route of ['/', '/content-studio', '/calendar', '/ai-team', '/analytics', '/brand-brain', '/settings']) {
    assert.equal((await get(route)).status, 200, route);
  }
  assert.match(await (await get('/')).text(), /Russia: The Real Cost/);
  assert.match(await (await get('/stage')).text(), /disabled in demo mode/);
  const method = await get('/api/telegram/webhook');
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('allow'), 'POST');
  assert.equal((await get('/api/telegram/webhook', { method: 'POST' })).status, 503);
});

for (const mode of [undefined, 'staging']) {
  await withServer(mode, false, async get => {
    assert.equal((await get('/content-studio')).headers.get('location')?.endsWith('/stage'), true);
    const stage = await get('/stage');
    assert.match(stage.headers.get('cache-control'), /no-store/);
    const body = await stage.text();
    assert.match(body, /Staging unavailable/);
    assert.doesNotMatch(body, /Russia: The Real Cost/);
  });
}

await withServer('staging', true, async get => {
  const stage = await get('/stage');
  assert.equal(stage.status, 307);
  assert.equal(stage.headers.get('location'), '/stage/login');
  const login = await get('/stage/login');
  assert.match(login.headers.get('cache-control'), /no-store/);
  assert.match(await login.text(), /Sign in to Content Factory OS/);
  assert.equal((await get('/api/telegram/webhook', { method: 'POST' })).status, 503);
});

await withServer('telegram-ingress', true, async (get, origin) => {
  for (const path of ['/', '/stage', '/stage/login', '/content-studio', '/calendar', '/ai-team', '/analytics', '/brand-brain', '/settings']) {
    const response = await get(path);
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), '', path);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }

  const path = '/api/telegram/webhook';
  const headers = { host: 'pilot.example.test', 'x-forwarded-proto': 'https', 'content-type': 'application/json' };
  // Use node:http to preserve the external Host as a reverse proxy does.
  const post = (headers, body = '{}') => new Promise((resolve, reject) => {
    const outgoing = request(origin + path, { method: 'POST', headers, timeout: 5000 }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    outgoing.on('error', reject).on('timeout', () => outgoing.destroy(new Error('Webhook test timed out')));
    outgoing.end(body);
  });
  assert.equal(await post(headers), 403, 'HTTPS proxy request reaches secret verification');
  const signed = { ...headers, 'x-telegram-bot-api-secret-token': 'test_only_webhook_secret_with_32_chars' };
  assert.equal(await post(signed), 400, 'Signed malformed update reaches JSON validation without a DB call');
  assert.equal(await post({ ...signed, host: 'other.example.test' }), 404);
  assert.equal(await post({ ...signed, 'x-forwarded-proto': 'http' }), 404);
  const valid = JSON.stringify({ update_id: 1, message: { message_id: 1, date: Math.floor(Date.now() / 1000),
    chat: { id: 123, type: 'private' }, from: { id: 123, is_bot: false }, text: 'Fixture' } });
  assert.equal(await post(signed, valid), 503, 'Unavailable PostgreSQL stops the real route before delivery');
});
console.log('Production demo routes, mode gating, staging auth and proxied Telegram webhook checks passed.');
