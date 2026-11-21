import { createHash, timingSafeEqual } from 'node:crypto';
import { telegramSecretPattern, webhookPath } from './config.ts';

const maxBytes = 64 * 1024;
const maxText = 4000;
const mediaKeys = ['animation', 'audio', 'contact', 'dice', 'document', 'game', 'location',
  'paid_media', 'photo', 'poll', 'sticker', 'story', 'venue', 'video', 'video_note', 'voice'];

type Kind = 'pair' | 'text' | 'media' | 'too_long';
type Update = {
  updateId: number; userId: number; chatId: number; messageId: number; messageAt: string;
  kind: Kind; text: string | null;
};
export type Claim = { lease: string; kind: Kind } | { wait: true } | null;
export type Outcome = { status: 'sent' | 'retry' | 'failed' | 'uncertain'; delay?: number };
type WebhookStore = {
  receive(botId: number, update: Update): Promise<Claim>;
  finish(botId: number, updateId: number, lease: string, outcome: Outcome): Promise<Outcome['status'] | null>;
};
type Dependencies = {
  store: WebhookStore;
  send(chatId: number, message: string): Promise<Outcome>;
  now?: () => number;
};

const replies: Record<Kind, string> = {
  pair: 'Your Telegram link is confirmed.',
  text: 'Idea received.',
  media: 'Send a plain text message to submit an idea. This attachment was ignored.',
  too_long: 'This message was too long. Send up to 4,000 characters as plain text.',
};

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function integer(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}

function parseUpdate(raw: unknown, now: number): Update | 'ignore' | undefined {
  const update = record(raw);
  if (!update || !integer(update.update_id, 0)) return;
  if (!Object.hasOwn(update, 'message')) return 'ignore';
  const message = record(update.message);
  const chat = record(message?.chat);
  if (!message || !chat || !integer(message.message_id, 1) || !integer(message.date, 1) || typeof chat.type !== 'string') return;
  if (chat.type !== 'private') return 'ignore';
  const from = record(message.from);
  if (!from || typeof from.is_bot !== 'boolean' || !integer(from.id, 1) || !integer(chat.id, 1)) return;
  const sentAt = message.date * 1000;
  if (from.is_bot || sentAt < now - 86_400_000 || sentAt > now + 300_000) return 'ignore';

  const common = { updateId: update.update_id, chatId: chat.id, userId: from.id, messageId: message.message_id,
    messageAt: new Date(sentAt).toISOString() };
  if (mediaKeys.some(key => Object.hasOwn(message, key))) return { ...common, kind: 'media', text: null };
  if (message.text === undefined) return 'ignore';
  if (typeof message.text !== 'string' || message.text.includes('\0')) return;
  const text = message.text.trim();
  if (!text) return 'ignore';
  if (text.startsWith('/')) {
    const pair = /^\/start ([a-f0-9]{32})$/.exec(text);
    return pair ? { ...common, kind: 'pair', text: pair[1] } : 'ignore';
  }
  return [...text].length > maxText ? { ...common, kind: 'too_long', text: null } : { ...common, kind: 'text', text };
}

async function readBody(request: Request) {
  if (!request.body) return { status: 400 } as const;
  const reader = request.body.getReader();
  try {
    if (Number(request.headers.get('content-length')) > maxBytes) {
      void reader.cancel().catch(() => {});
      return { status: 413 } as const;
    }
    const bytes = new Uint8Array(maxBytes);
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > maxBytes) {
        void reader.cancel().catch(() => {});
        return { status: 413 } as const;
      }
      bytes.set(value, length);
      length += value.length;
    }
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    return { data } as const;
  } catch {
    return { status: 400 } as const;
  } finally {
    reader.releaseLock();
  }
}

function response(status: number) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function methodNotAllowed() {
  return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
}

function matchesEndpoint(request: Request, webhook: string) {
  // Next.js may use the bound internal host in Request.url when self-hosted.
  // The trusted ingress preserves Host and overwrites the forwarded protocol.
  const url = new URL(request.url);
  return url.protocol === 'https:' && url.href === url.origin + webhookPath &&
    (request.headers.get('host') ?? url.host) === new URL(webhook).host;
}

export async function handleTelegramWebhook(request: Request, config: { webhook: string; secret: string; botId: number } | undefined,
  dependencies: Dependencies) {
  if (request.method !== 'POST') return methodNotAllowed();
  if (!config) return response(503);
  if (!matchesEndpoint(request, config.webhook)) return response(404);

  const secret = request.headers.get('x-telegram-bot-api-secret-token');
  if (!secret || !telegramSecretPattern.test(secret) || !timingSafeEqual(digest(secret), digest(config.secret))) {
    return response(403);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return response(415);
  const body = await readBody(request);
  if (body.status !== undefined) return response(body.status);
  const update = parseUpdate(body.data, dependencies.now?.() ?? Date.now());
  if (!update) return response(400);
  if (update === 'ignore') return response(200);

  try {
    const claim = await dependencies.store.receive(config.botId, update);
    if (!claim) return response(200);
    if ('wait' in claim) return response(503);
    const outcome = await dependencies.send(update.chatId, replies[claim.kind]).catch(() => ({ status: 'uncertain' } as const));
    const recorded = await dependencies.store.finish(config.botId, update.updateId, claim.lease, outcome);
    if (!recorded || recorded === 'retry') return response(503);
    return response(200);
  } catch {
    return response(503);
  }
}

export function telegramTransport(token: string, fetcher: typeof fetch = fetch) {
  return async (chatId: number, text: string): Promise<Outcome> => {
    try {
      const result = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(7000),
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text }),
      });
      const payload = record(await result.json());
      if (result.ok && payload?.ok === true && integer(record(payload.result)?.message_id, 1)) {
        return { status: 'sent' };
      }
      if (payload?.ok === false && integer(payload.error_code, 400)) {
        if (payload.error_code === 429 || payload.error_code >= 500) {
          const delay = record(payload.parameters)?.retry_after;
          return { status: 'retry', delay: integer(delay, 1) ? Math.min(delay, 3600) : 5 };
        }
        return { status: 'failed' };
      }
    } catch {
      // A timeout or lost response does not establish whether Telegram sent the reply.
    }
    return { status: 'uncertain' };
  };
}
