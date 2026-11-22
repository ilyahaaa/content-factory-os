import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Scope, TelegramDelivery } from '../stage/database';
import { stagePath } from '../stage/paths';
import { RepositoryError, result } from '../stage/repository';
import { isUuid } from '../stage/validation';

export function inboxPath(scope: Scope) {
  return stagePath(scope.tenant, scope.project) + '&view=inbox';
}

export function validScope(scope: Scope) {
  return scope && isUuid(scope.tenant) && isUuid(scope.project);
}

export function telegramId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
}

function confirmation(row: Pick<TelegramDelivery, 'status' | 'retry_at' | 'created_at'>, now: number) {
  if (row.status === 'sending' && Date.parse(row.retry_at) <= now) return 'uncertain';
  if (row.status === 'retry' && Date.parse(row.created_at) < now - 86_400_000) return 'failed';
  return row.status;
}

export function inboxRepository(client: SupabaseClient<Database>, userId: string, scope: Scope) {
  const { tenant, project } = scope;
  const args = { p_tenant: tenant, p_project: project };

  async function requireAccess(ownerOnly = false) {
    const { role } = result(await client.from('memberships').select('role')
      .eq('tenant_id', tenant).eq('user_id', userId).maybeSingle());
    if (role !== 'owner' && (ownerOnly || role !== 'editor')) throw new RepositoryError('forbidden');
    result(await client.from('projects').select('id').eq('tenant_id', tenant).eq('id', project).maybeSingle());
    return role;
  }

  return {
    async list() {
      const role = await requireAccess();
      const ideas = result(await client.from('incoming_ideas').select('*').eq('tenant_id', tenant)
        .eq('project_id', project).order('created_at', { ascending: false }).order('id').limit(100));
      const [statuses, connections] = await Promise.all([
        ideas.length ? client.from('telegram_deliveries').select('bot_id, update_id, status, retry_at, created_at').eq('tenant_id', tenant)
          .eq('project_id', project).in('update_id', ideas.map(idea => idea.update_id)) : null,
        role === 'owner' ? client.from('telegram_connections')
          .select('id, bot_id, telegram_user_id, telegram_chat_id, activated_at, revoked_at, pairing_expires_at')
          .eq('tenant_id', tenant).eq('project_id', project).is('revoked_at', null)
          .order('pairing_expires_at', { ascending: false }).limit(50) : null,
      ]);
      const now = Date.now();
      const delivery = new Map((statuses ? result(statuses) : []).map(row => [`${row.bot_id}/${row.update_id}`, confirmation(row, now)]));
      return { role, ideas: ideas.map(idea => ({ ...idea, delivery: delivery.get(`${idea.bot_id}/${idea.update_id}`) })),
        connections: connections ? result(connections).map(link => ({
          ...link, expired: Date.parse(link.pairing_expires_at) <= now,
        })) : [] };
    },
    async requestLink(bot: number, user: string, chat: string, commands: boolean, actor?: string) {
      await requireAccess(true);
      const values = { ...args, p_bot: bot, p_user: user, p_chat: chat };
      if (commands) return result(await client.rpc('cfos_telegram_request_actor_link', { ...values, p_actor: actor }));
      return result(await client.rpc('cfos_telegram_request_link', values));
    },
    async revoke(connection: string) {
      await requireAccess(true);
      return result(await client.rpc('cfos_telegram_revoke_link', { ...args, p_link: connection }));
    },
    async triage(idea: string, operation: 'convert' | 'dismiss', format?: Database['public']['Functions']['cfos_telegram_triage']['Args']['p_format']) {
      await requireAccess();
      const { data, error } = await client.rpc('cfos_telegram_triage', { ...args, p_idea: idea, p_action: operation, p_format: format });
      return error ? result({ data, error }) : data;
    },
  };
}
