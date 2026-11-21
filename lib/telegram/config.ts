import { appMode } from '../stage/config.ts';

export const webhookPath = '/api/telegram/webhook';
export const telegramSecretPattern = /^[A-Za-z0-9_-]{32,256}$/;

export function telegramConfig(env: Record<string, string | undefined> = process.env) {
  if (appMode(env) !== 'staging') return;
  const token = env.TELEGRAM_BOT_TOKEN;
  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  const webhook = env.TELEGRAM_WEBHOOK_URL;
  const database = env.TELEGRAM_DATABASE_URL;
  if (!token || !secret || !webhook || !database || !telegramSecretPattern.test(secret)) return;
  const tokenParts = /^([1-9]\d{0,15}):[A-Za-z0-9_-]{20,128}$/.exec(token);
  const botId = Number(tokenParts?.[1]);
  if (!Number.isSafeInteger(botId)) return;

  try {
    const url = new URL(webhook);
    const db = new URL(database);
    if (url.protocol !== 'https:' || webhook !== url.origin + webhookPath) return;
    const user = decodeURIComponent(db.username);
    if (db.protocol !== 'postgresql:' || !db.hostname || !db.password || db.pathname.length < 2 ||
      !/^cfos_telegram_login(?:\.[a-z0-9]+)?$/.test(user) || db.search || db.hash) return;
    return { botId, token, secret, webhook, database };
  } catch {
    return;
  }
}
