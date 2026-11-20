import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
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
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production' };
  delete env.CFOS_MODE;
  delete env.CFOS_SUPABASE_URL;
  delete env.CFOS_SUPABASE_PUBLISHABLE_KEY;
  delete env.CFOS_STAGE_ORIGIN;
  if (mode) env.CFOS_MODE = mode;
  if (configured) Object.assign(env, {
    CFOS_SUPABASE_URL: 'http://127.0.0.1:1',
    CFOS_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    CFOS_STAGE_ORIGIN: origin,
  });
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  const exit = once(child, 'exit');
  const get = path => fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (typeof child.exitCode === 'number') throw new Error(output);
      const response = await get('/').catch(() => null);
      if (response) {
        await response.body?.cancel();
        await verify(get);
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
});
console.log('Production demo routes, mode gating, unauthenticated redirect and no-store checks passed.');
