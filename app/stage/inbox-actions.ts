'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { Format, Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { RepositoryError } from '../../lib/stage/repository';
import { stageSession } from '../../lib/stage/session';
import { isUuid } from '../../lib/stage/validation';
import { telegramPairingBotId } from '../../lib/telegram/config';
import { inboxPath, inboxRepository, telegramId, validScope } from '../../lib/telegram/inbox';
import { channelFor } from '../workflow';
import type { FormState } from './forms';

const unavailable = { error: 'The Idea Inbox is unavailable. Check staging and database configuration.' };

async function repository(scope: Scope) {
  if (!validScope(scope)) return;
  const session = await stageSession(true);
  if (session.status === 'signed-out') redirect('/stage/login');
  if (session.status === 'ready') return inboxRepository(session.client, session.userId, scope);
}

function failure(error: unknown) {
  return error instanceof RepositoryError ? { error: error.message } : unavailable;
}

export async function requestTelegramLink(scope: Scope, _previous: FormState, form: FormData): Promise<FormState> {
  const repo = await repository(scope);
  const botId = telegramPairingBotId();
  if (!repo || !botId) return unavailable;
  const user = form.get('user');
  const chat = form.get('chat');
  const commands = form.get('commands') === 'on';
  const actor = form.get('actor');
  if (!telegramId(user) || !telegramId(chat)) return { error: 'Enter the verified numeric user and private chat IDs.' };
  if (commands && actor && !isUuid(actor)) return { error: 'Enter a valid organization member UUID.' };
  try {
    const code = await repo.requestLink(botId, user, chat, commands, isUuid(actor) ? actor : undefined);
    revalidatePath('/stage');
    return { message: `Share this one-time command privately with the verified sender. It expires in 15 minutes: /start ${code}` };
  } catch (error) {
    return failure(error);
  }
}

export async function revokeTelegramLink(scope: Scope, _previous: FormState, form: FormData): Promise<FormState> {
  const repo = await repository(scope);
  const connection = form.get('connection');
  if (!repo || !isUuid(connection)) return unavailable;
  try {
    if (!await repo.revoke(connection)) return { error: 'This link is unavailable or already revoked.' };
    revalidatePath('/stage');
    return { message: 'Telegram link revoked.' };
  } catch (error) {
    return failure(error);
  }
}

export async function triageTelegramIdea(scope: Scope, _previous: FormState, form: FormData): Promise<FormState> {
  const repo = await repository(scope);
  const id = form.get('idea');
  const operation = form.get('operation');
  if (!repo || !isUuid(id) || (operation !== 'convert' && operation !== 'dismiss')) return unavailable;
  const format = form.get('format');
  if (operation === 'convert' && (typeof format !== 'string' || !channelFor(format))) return { error: 'Choose a draft format.' };

  let publication: string | null;
  try {
    publication = await repo.triage(id, operation, operation === 'convert' ? format as Format : undefined);
  } catch (error) {
    return failure(error);
  }
  revalidatePath('/stage');
  redirect(publication ? stagePath(scope.tenant, scope.project, publication) : inboxPath(scope));
}
