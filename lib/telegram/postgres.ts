import 'server-only';

import { Pool } from 'pg';
import type { Claim, Outcome } from './webhook';

let pool: Pool | undefined;

export function telegramStore(database: string, ca?: string) {
  pool ??= new Pool({
    connectionString: database, ssl: { rejectUnauthorized: true, ca }, max: 1,
    connectionTimeoutMillis: 4000, query_timeout: 5000, idleTimeoutMillis: 5000, allowExitOnIdle: true,
  });
  // Idle connections can be dropped by the provider. Never log credentials or payloads.
  if (!pool.listenerCount('error')) pool.on('error', () => {});
  const connection = pool;
  return {
    async receive(botId: number, update: { updateId: number; userId: number; chatId: number; messageId: number;
      messageAt: string; kind: string; text: string | null }) {
      const { rows } = await connection.query<{ claim: Claim }>(
        'select public.cfos_telegram_receive($1, $2, $3, $4, $5, $6, $7, $8) as claim',
        [botId, update.updateId, update.userId, update.chatId, update.messageId, update.messageAt, update.kind, update.text],
      );
      return rows[0].claim;
    },
    async finish(botId: number, updateId: number, lease: string, outcome: Outcome) {
      const { rows } = await connection.query<{ status: Outcome['status'] | null }>(
        'select public.cfos_telegram_finish($1, $2, $3, $4, $5) as status',
        [botId, updateId, lease, outcome.status, outcome.delay ?? null],
      );
      return rows[0].status;
    },
  };
}
