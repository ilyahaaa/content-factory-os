import { X509Certificate } from 'node:crypto';
import { appMode } from '../stage/config.ts';

type Env = Record<string, string | undefined>;

export const webhookPath = '/api/telegram/webhook';
export const telegramSecretPattern = /^[A-Za-z0-9_-]{32,256}$/;

function positiveId(value: string | undefined) {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function telegramBotId(token: string | undefined) {
  const parts = token && /^([1-9]\d{0,15}):[A-Za-z0-9_-]{20,128}$/.exec(token);
  return positiveId(parts ? parts[1] : undefined);
}

export function webhookUrl(value: string | undefined) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && value === url.origin + webhookPath) return url;
  } catch {
    return;
  }
}

export function telegramPairingBotId(env: Env = process.env) {
  if (appMode(env) !== 'staging') return;
  return env.TELEGRAM_BOT_ID ? positiveId(env.TELEGRAM_BOT_ID) : telegramConfig(env)?.botId;
}

export function telegramConfig(env: Env = process.env) {
  const mode = appMode(env);
  const hosted = env.VERCEL !== undefined || env.VERCEL_ENV !== undefined || env.VERCEL_TARGET_ENV !== undefined;
  // Hosted credentials are usable only by the production ingress.
  if (hosted && (mode !== 'telegram-ingress' || env.VERCEL_ENV !== 'production')) return;
  if (env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== 'production') return;
  // A protected editor using a standalone ingress has only the bot ID.
  if (mode !== 'telegram-ingress' && (mode !== 'staging' || env.TELEGRAM_BOT_ID)) return;
  const token = env.TELEGRAM_BOT_TOKEN;
  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  const webhook = env.TELEGRAM_WEBHOOK_URL;
  const database = env.TELEGRAM_DATABASE_URL;
  const botId = telegramBotId(token);
  if (!botId || !token || !secret || !webhook || !database || !telegramSecretPattern.test(secret) || !webhookUrl(webhook)) return;

  try {
    const db = new URL(database);
    const user = decodeURIComponent(db.username);
    if (db.protocol !== 'postgresql:' || !db.hostname || !db.password || db.pathname.length < 2 ||
      !/^cfos_telegram_login(?:\.[a-z0-9]+)?$/.test(user) || db.search || db.hash) return;
    const ca = env.TELEGRAM_DATABASE_CA_PEM?.trim() || undefined;
    if (ca) {
      if (ca.length > 16_384 || !ca.startsWith('-----BEGIN CERTIFICATE-----')) return;
      new X509Certificate(ca);
    }
    return { botId, token, secret, webhook, database, ca };
  } catch {
    return;
  }
}
