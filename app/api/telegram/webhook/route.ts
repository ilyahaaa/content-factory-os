import { telegramConfig } from '../../../../lib/telegram/config';
import { telegramStore } from '../../../../lib/telegram/postgres';
import { handleTelegramWebhook, methodNotAllowed, telegramTransport } from '../../../../lib/telegram/webhook';

export const runtime = 'nodejs';
export const maxDuration = 30;

export { methodNotAllowed as GET, methodNotAllowed as HEAD, methodNotAllowed as OPTIONS,
  methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };

export async function POST(request: Request) {
  const config = telegramConfig();
  if (!config) return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  return handleTelegramWebhook(request, config, {
    store: telegramStore(config.database, config.ca),
    send: telegramTransport(config.token),
  });
}
