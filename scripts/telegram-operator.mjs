import { pathToFileURL } from 'node:url';
import { telegramBotId, telegramSecretPattern, webhookUrl } from '../lib/telegram/config.ts';

class OperatorError extends Error {}
const reject = message => { throw new OperatorError(message); };

function status(info, expectedUrl) {
  return {
    active: !!info.url,
    expectedUrl: info.url && expectedUrl ? info.url === expectedUrl : null,
    pending: info.pending_update_count,
    lastErrorReported: Number.isSafeInteger(info.last_error_date),
  };
}

/** @param {string} command
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} fetcher
 */
export async function runTelegramOperator(command, env = process.env, fetcher = fetch) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const botId = telegramBotId(token);
  if (!botId) reject('Set TELEGRAM_BOT_TOKEN in the private operator environment.');
  if (!['identify', 'status', 'activate', 'pause'].includes(command)) reject('Use identify, status, activate or pause.');
  const url = webhookUrl(env.TELEGRAM_WEBHOOK_URL)?.href;
  if ((command === 'activate' || command === 'pause') && !url) reject('Set the exact HTTPS TELEGRAM_WEBHOOK_URL.');

  async function post(endpoint, body, headers = {}) {
    try {
      return await fetcher(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
      });
    } catch {
      reject('Network or redirect error. Check the approved HTTPS endpoint and service availability.');
    }
  }

  async function api(method, body = {}) {
    const response = await post(`https://api.telegram.org/bot${token}/${method}`, body);
    const reply = await response.json().catch(() => null);
    if (!response.ok || reply?.ok !== true) reject(`Telegram ${method} failed (HTTP ${response.status}).`);
    return reply.result;
  }

  async function info() {
    const result = await api('getWebhookInfo');
    if (typeof result?.url !== 'string' || !Number.isSafeInteger(result.pending_update_count)) {
      reject('Telegram returned an unexpected webhook status.');
    }
    return result;
  }

  const current = await info();
  if (command === 'status') return status(current, url);
  if (command === 'identify') {
    if (current.url) reject('Run identify before activation or after an approved pause.');
    const proof = env.TELEGRAM_PAIRING_PROOF;
    if (!proof || !/^[a-f0-9]{32}$/.test(proof)) reject('Set a fresh 32-character hexadecimal TELEGRAM_PAIRING_PROOF.');
    const updates = await api('getUpdates', { allowed_updates: ['message'], limit: 100, timeout: 0 });
    if (!Array.isArray(updates)) reject('Telegram returned an unexpected message list.');
    const pairs = new Map();
    const now = Math.floor(Date.now() / 1000);
    for (const update of updates) {
      const message = update?.message;
      const userId = message?.from?.id;
      const chatId = message?.chat?.id;
      if (message?.text === proof && message.chat?.type === 'private' && message.from?.is_bot === false &&
        !message.forward_origin && Number.isSafeInteger(message.date) && message.date >= now - 900 && message.date <= now + 60 &&
        Number.isSafeInteger(userId) && userId > 0 && Number.isSafeInteger(chatId) && chatId > 0) {
        pairs.set(`${userId}/${chatId}`, { userId, chatId });
      }
    }
    if (pairs.size !== 1) reject('No unique verified sender/chat pair. Use a fresh proof and try again.');
    return { botId, ...pairs.values().next().value };
  }

  if (current.url && current.url !== url) reject('This bot is registered to a different endpoint. No change was made.');
  if (command === 'pause') {
    if (!current.url) return status(current, url);
    if (await api('deleteWebhook', { drop_pending_updates: false }) !== true) reject('Telegram did not confirm the pause.');
    const updated = await info();
    if (updated.url) reject('Telegram still reports an active webhook.');
    return status(updated, url);
  }

  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || !telegramSecretPattern.test(secret)) reject('Set TELEGRAM_WEBHOOK_SECRET before activation.');
  if ((await post(url, {})).status !== 403 ||
    (await post(url, {}, { 'X-Telegram-Bot-Api-Secret-Token': secret })).status !== 400) {
    reject('Endpoint check failed. Expect HTTP 403 without the secret and 400 for signed empty JSON.');
  }
  const reviewCallbacks = env.TELEGRAM_REVIEW_CALLBACKS === '1';
  const allowedUpdates = reviewCallbacks ? ['message', 'callback_query'] : ['message'];
  if (await api('setWebhook', { url, secret_token: secret, allowed_updates: allowedUpdates,
    max_connections: 1, drop_pending_updates: false }) !== true) reject('Telegram did not confirm activation.');
  const updated = await info();
  if (updated.url !== url) reject('Telegram did not report the expected URL after activation.');
  if (reviewCallbacks && (!Array.isArray(updated.allowed_updates) ||
    !allowedUpdates.every(type => updated.allowed_updates.includes(type)))) {
    reject('Telegram did not confirm both message and callback updates after activation.');
  }
  return status(updated, url);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(JSON.stringify(await runTelegramOperator(process.argv[2]), null, 2));
  } catch (error) {
    console.error(error instanceof OperatorError ? error.message : 'Operation failed.');
    process.exitCode = 1;
  }
}
