import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTelegramOperator } from '../scripts/telegram-operator.mjs';

const env = {
  TELEGRAM_BOT_TOKEN: '314:fixture_value_never_contact_telegram',
  TELEGRAM_WEBHOOK_URL: 'https://pilot.example.test/api/telegram/webhook',
  TELEGRAM_WEBHOOK_SECRET: 'test_only_webhook_secret_with_32_chars',
  TELEGRAM_PAIRING_PROOF: 'a'.repeat(32),
};
const info = (url: string) => Response.json({ ok: true, result: { url, pending_update_count: 0 } });

test('activate checks both endpoint responses and confirms registration without printing secrets', async () => {
  let registered = '';
  const calls: string[] = [];
  const result = await runTelegramOperator('activate', env, async (input, init) => {
    const url = String(input);
    assert.ok(init);
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/getWebhookInfo')) { calls.push('info'); return info(registered); }
    if (url.endsWith('/setWebhook')) {
      calls.push('register');
      assert.ok(typeof init.body === 'string');
      assert.deepEqual(JSON.parse(init.body), {
        url: env.TELEGRAM_WEBHOOK_URL, secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ['message'], max_connections: 1, drop_pending_updates: false,
      });
      registered = env.TELEGRAM_WEBHOOK_URL;
      return Response.json({ ok: true, result: true });
    }
    assert.equal(url, env.TELEGRAM_WEBHOOK_URL);
    assert.equal(init.body, '{}');
    const secret = new Headers(init.headers).get('x-telegram-bot-api-secret-token');
    calls.push(secret ? 'signed' : 'unsigned');
    if (secret) assert.equal(secret, env.TELEGRAM_WEBHOOK_SECRET);
    return new Response(null, { status: secret ? 400 : 403 });
  });
  assert.deepEqual(calls, ['info', 'unsigned', 'signed', 'register', 'info']);
  assert.deepEqual(result, { active: true, expectedUrl: true, pending: 0, lastErrorReported: false });
});

test('activation and pause never mutate a different registered webhook', async () => {
  for (const command of ['activate', 'pause']) {
    await assert.rejects(() => runTelegramOperator(command, env, async input => {
      assert.ok(String(input).endsWith('/getWebhookInfo'));
      return info('https://different.example.test/webhook');
    }), /different endpoint/);
  }
});

test('activation stops on deployment protection or a mismatched secret', async () => {
  await assert.rejects(() => runTelegramOperator('activate', env, async input => {
    const url = String(input);
    if (url.endsWith('/getWebhookInfo')) return info('');
    assert.equal(url, env.TELEGRAM_WEBHOOK_URL);
    return new Response(null, { status: 401 });
  }), /Endpoint check failed/);
});

test('identify reports only a unique private sender/chat for the agreed proof', async () => {
  const fixture = (id: number, extra = {}) => ({ message: {
    text: env.TELEGRAM_PAIRING_PROOF, date: Math.floor(Date.now() / 1000), from: { id, is_bot: false }, chat: { id, type: 'private' }, ...extra,
  } });
  for (const conflicts of [false, true]) {
    const identification = runTelegramOperator('identify', env, async input => {
      if (String(input).endsWith('/getWebhookInfo')) return info('');
      assert.ok(String(input).endsWith('/getUpdates'));
      return Response.json({ ok: true, result: [
        fixture(111),
        fixture(888, { forward_origin: {} }),
        fixture(777, { date: 1 }),
        fixture(999, { chat: { id: -1, type: 'group' } }),
        ...(conflicts ? [fixture(222)] : []),
      ] });
    });
    if (conflicts) await assert.rejects(() => identification, /No unique verified sender\/chat/);
    else assert.deepEqual(await identification, { botId: 314, userId: 111, chatId: 111 });
  }
});

test('pausing the expected webhook preserves Telegram pending updates', async () => {
  let url = env.TELEGRAM_WEBHOOK_URL;
  const result = await runTelegramOperator('pause', env, async (input, init) => {
    if (String(input).endsWith('/getWebhookInfo')) {
      return Response.json({ ok: true, result: { url, pending_update_count: 4 } });
    }
    assert.ok(String(input).endsWith('/deleteWebhook'));
    assert.equal(init?.body, '{"drop_pending_updates":false}');
    url = '';
    return Response.json({ ok: true, result: true });
  });
  assert.deepEqual(result, { active: false, expectedUrl: null, pending: 4, lastErrorReported: false });
});
