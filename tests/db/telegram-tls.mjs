import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { telegramConfig } from '../../lib/telegram/config.ts';
import { telegramStore } from '../../lib/telegram/postgres.ts';

const [testCase, port, caFile] = process.argv.slice(2);
const ca = testCase === 'untrusted' ? undefined : readFileSync(caFile, 'utf8');
const host = testCase === 'wrong-host' ? '127.0.0.1' : 'localhost';
const database = `postgresql://cfos_telegram_login:${process.env.CFOS_TLS_TEST_PASSWORD}@${host}:${port}/cfos_tls_test`;
const config = telegramConfig({
  CFOS_MODE: 'telegram-ingress', TELEGRAM_BOT_TOKEN: '314:fixture_value_never_contact_telegram',
  TELEGRAM_WEBHOOK_URL: 'https://pilot.example.test/api/telegram/webhook',
  TELEGRAM_WEBHOOK_SECRET: 'test_only_webhook_secret_with_32_chars',
  TELEGRAM_DATABASE_URL: database, TELEGRAM_DATABASE_CA_PEM: ca,
});
assert.ok(config);
const store = telegramStore(config.database, config.ca);
const update = { updateId: 1, userId: 123, chatId: 123, messageId: 1, messageAt: new Date().toISOString(),
  kind: 'text', text: 'Unknown test sender' };
if (testCase === 'untrusted') {
  await assert.rejects(() => store.receive(314, update), /unable to verify|self.signed/i);
} else if (testCase === 'wrong-host') {
  await assert.rejects(() => store.receive(314, update), /does not match certificate/i);
} else {
  assert.equal(await store.receive(314, update), null);
  assert.equal(await store.finish(314, update.updateId, 'aaaaaaaa-0000-0000-0000-000000000001', { status: 'sent' }), null);
}
console.log(`PostgreSQL TLS worker check passed: ${testCase}`);
