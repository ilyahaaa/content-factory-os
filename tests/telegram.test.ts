import assert from 'node:assert/strict';
import { test } from 'node:test';
import { telegramConfig, telegramPairingBotId } from '../lib/telegram/config.ts';
import { handleTelegramWebhook, telegramTransport } from '../lib/telegram/webhook.ts';

const webhook = 'https://pilot.example.test/api/telegram/webhook';
const secret = 'test_only_webhook_secret_with_32_chars';
const botId = 314;
const now = 1780000000000;
const config = { webhook, secret, botId };
const header = 'x-telegram-bot-api-secret-token';
const syntheticToken = '314:fixture_value_never_contact_telegram';
const env = {
  CFOS_MODE: 'staging', TELEGRAM_BOT_TOKEN: syntheticToken, TELEGRAM_WEBHOOK_URL: webhook, TELEGRAM_WEBHOOK_SECRET: secret,
  TELEGRAM_DATABASE_URL: 'postgresql://cfos_telegram_login.sample:fixture@db.example.test/postgres',
};

function fixture(message: Record<string, unknown> = {}, updateId = 42) {
  return { update_id: updateId, message: {
    message_id: 19, date: now / 1000, from: { id: 123, is_bot: false }, chat: { type: 'private', id: 123 },
    text: 'Synthetic grocery cost idea', ...message,
  } };
}

function request(body: unknown, options: { url?: string; secret?: string; type?: string; raw?: string; host?: string } = {}) {
  return new Request(options.url ?? webhook, {
    method: 'POST', headers: { [header]: options.secret ?? secret, 'content-type': options.type ?? 'application/json',
      ...(options.host ? { host: options.host } : {}), },
    body: options.raw ?? JSON.stringify(body),
  });
}

const denied = {
  now: () => now,
  store: {
    async receive() { assert.fail('Invalid input reached the database'); },
    async finish() { assert.fail('Invalid input attempted to finalize a reply'); },
  },
  async send() { assert.fail('Invalid input contacted Telegram'); },
};

test('configuration is fail-closed with explicit staging, HTTPS and a least-privilege login', () => {
  assert.equal(telegramConfig(env)?.botId, botId);
  assert.equal(telegramConfig({ ...env, CFOS_MODE: 'telegram-ingress' })?.botId, botId);
  assert.equal(telegramConfig({ ...env, TELEGRAM_BOT_ID: '314' }), undefined);
  assert.equal(telegramPairingBotId({ CFOS_MODE: 'staging', TELEGRAM_BOT_ID: '314' }), botId);
  assert.equal(telegramPairingBotId({ CFOS_MODE: 'staging', TELEGRAM_BOT_ID: '9007199254740992' }), undefined);
  assert.equal(telegramPairingBotId({ ...env, CFOS_MODE: 'telegram-ingress' }), undefined);
  assert.equal(telegramPairingBotId(env), botId);
  assert.equal(telegramConfig({ ...env, TELEGRAM_DATABASE_CA_PEM: 'not a certificate' }), undefined);
  assert.equal(telegramConfig({ ...env, CFOS_MODE: 'demo' }), undefined);
  assert.equal(telegramConfig({ ...env, TELEGRAM_WEBHOOK_URL: webhook.replace('https:', 'http:') }), undefined);
  assert.equal(telegramConfig({ ...env, TELEGRAM_WEBHOOK_URL: webhook + '?token=wrong' }), undefined);
  assert.equal(telegramConfig({ ...env, TELEGRAM_WEBHOOK_URL: webhook + '/' }), undefined);
  assert.equal(telegramConfig({ ...env, TELEGRAM_WEBHOOK_SECRET: 'short' }), undefined);
  assert.equal(telegramConfig({ ...env, TELEGRAM_DATABASE_URL: env.TELEGRAM_DATABASE_URL.replace('cfos_telegram_login.sample', 'postgres') }), undefined);
  assert.equal(telegramConfig({ ...env, TELEGRAM_DATABASE_URL: env.TELEGRAM_DATABASE_URL + '?sslmode=disable' }), undefined);
});

test('Vercel permits webhook configuration only on production ingress', () => {
  const hosted = { ...env, VERCEL: '1', VERCEL_ENV: 'production' };
  assert.equal(telegramConfig(hosted), undefined);
  assert.equal(telegramPairingBotId(hosted), undefined);
  assert.equal(telegramPairingBotId({ ...hosted, TELEGRAM_BOT_ID: '314' }), botId);

  const ingress = { ...hosted, CFOS_MODE: 'telegram-ingress' };
  assert.equal(telegramConfig(ingress)?.botId, botId);
  for (const target of ['preview', 'development', '', undefined]) {
    assert.equal(telegramConfig({ ...ingress, VERCEL_ENV: target }), undefined);
  }
  assert.equal(telegramConfig({ ...ingress, VERCEL: undefined, VERCEL_ENV: 'preview' }), undefined);
  assert.equal(telegramConfig({ ...ingress, VERCEL_TARGET_ENV: 'production' })?.botId, botId);
  assert.equal(telegramConfig({ ...ingress, VERCEL_TARGET_ENV: 'pilot-preview' }), undefined);
  assert.equal(telegramConfig({ ...env, VERCEL: '' }), undefined);
  assert.equal(telegramConfig({ ...env, VERCEL_TARGET_ENV: 'preview' }), undefined);
});

test('webhook rejects other methods, incomplete config, wrong origin or path, bad secret and invalid encodings before intake', async () => {
  assert.equal((await handleTelegramWebhook(new Request(webhook), config, denied)).status, 405);
  assert.equal((await handleTelegramWebhook(request(fixture()), undefined, denied)).status, 503);
  for (const url of [webhook + '/', webhook + '?test=yes', webhook.replace('https:', 'http:'), webhook.replace('pilot', 'other')]) {
    assert.equal((await handleTelegramWebhook(request(fixture(), { url }), config, denied)).status, 404);
  }
  const missing = new Request(webhook, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
  assert.equal((await handleTelegramWebhook(missing, config, denied)).status, 403);
  const proxied = { url: 'https://127.0.0.1:3000/api/telegram/webhook', host: 'pilot.example.test', secret: 'wrong' };
  assert.equal((await handleTelegramWebhook(request(fixture(), proxied), config, denied)).status, 403);
  assert.equal((await handleTelegramWebhook(request(fixture(), { ...proxied, host: 'unexpected.example.test' }), config, denied)).status, 404);
  assert.equal((await handleTelegramWebhook(request(fixture(), { secret: 'x'.repeat(secret.length) }), config, denied)).status, 403);
  assert.equal((await handleTelegramWebhook(request(fixture(), { type: 'text/plain' }), config, denied)).status, 415);
  assert.equal((await handleTelegramWebhook(request({}, { raw: '[' }), config, denied)).status, 400);
  assert.equal((await handleTelegramWebhook(request({}, { raw: 'x'.repeat(65537) }), config, denied)).status, 413);
  assert.equal((await handleTelegramWebhook(request({ update_id: 1, message: null }), config, denied)).status, 400);
  assert.equal((await handleTelegramWebhook(request(fixture({ text: 'invalid\0text' })), config, denied)).status, 400);
});

test('group, bot, stale and unrelated updates cannot reach the database', async () => {
  for (const body of [fixture({ chat: { type: 'group', id: -1 } }), fixture({ from: { id: 1, is_bot: true } }),
    fixture({ date: now / 1000 - 86401 }), fixture({ text: '/start invalid-code' }), { update_id: 7, edited_message: {} }]) {
    assert.equal((await handleTelegramWebhook(request(body), config, denied)).status, 200);
  }
});

test('media and over-limit text pass no content to storage and receive static acknowledgements', async () => {
  const replies: string[] = [];
  for (const [body, expected] of [[fixture({ photo: [{}], caption: 'Private caption', text: undefined }), 'media'],
    [fixture({ text: '🚲'.repeat(4001) }), 'too_long']] as const) {
    assert.equal((await handleTelegramWebhook(request(body), config, {
      now: () => now,
      store: {
        async receive(bot, update) {
          assert.equal(bot, botId);
          assert.equal(update.kind, expected);
          assert.equal(update.text, null);
          return { lease: 'fixture', kind: update.kind };
        },
        async finish(_bot, _update, _lease, outcome) { return outcome.status; },
      },
      async send(chat, text) { assert.equal(chat, 123); replies.push(text); return { status: 'sent' }; },
    })).status, 200);
  }
  assert.match(replies[0], /attachment was ignored/);
  assert.match(replies[1], /too long/);
  assert.ok(replies.every(reply => !reply.includes('Private caption')));
});

test('database outage prevents acknowledgement and an unknown identity is silently dropped', async () => {
  for (const failing of [true, false]) {
    const result = await handleTelegramWebhook(request(fixture()), config, {
      ...denied, store: { ...denied.store, async receive() {
        if (failing) throw new Error('database unavailable');
        return null;
      } },
    });
    assert.equal(result.status, failing ? 503 : 200);
  }
});

test('official sendMessage transport distinguishes acceptance, known retry, rejection and ambiguous outage', async () => {
  type Reply = [number, unknown];
  const replies: (Reply | null)[] = [
    [200, { ok: true, result: { message_id: 4 } }],
    [429, { ok: false, error_code: 429, parameters: { retry_after: 12 } }],
    [403, { ok: false, error_code: 403 }],
    [502, { unavailable: true }],
    null,
  ];
  const send = telegramTransport(syntheticToken, async (input, init) => {
    assert.equal(input, `https://api.telegram.org/bot${syntheticToken}/sendMessage`);
    assert.deepEqual(JSON.parse(init?.body as string), { chat_id: 123, text: 'Idea received.' });
    assert.equal(init?.redirect, 'error');
    const response = replies.shift();
    if (!response) throw new Error('timeout');
    return Response.json(response[1], { status: response[0] });
  });
  for (const outcome of [{ status: 'sent' }, { status: 'retry', delay: 12 }, { status: 'failed' },
    { status: 'uncertain' }, { status: 'uncertain' }]) {
    assert.deepEqual(await send(123, 'Idea received.'), outcome);
  }
});
