import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Scope, TelegramDelivery } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { telegramPairingBotId } from '../../lib/telegram/config';
import { inboxRepository } from '../../lib/telegram/inbox';
import { requestTelegramLink, revokeTelegramLink, triageTelegramIdea } from './inbox-actions';
import { TelegramIdeaForm, TelegramLinkForm, TelegramRevokeForm } from './inbox-forms';

const deliveryLabel: Record<TelegramDelivery['status'], string> = {
  sending: 'Confirmation pending', retry: 'Waiting for confirmation retry', sent: 'Telegram accepted confirmation',
  failed: 'Confirmation failed', uncertain: 'Confirmation unverified',
};

export async function IdeaInbox({ scope, client, userId }: { scope: Scope; client: SupabaseClient<Database>; userId: string }) {
  const botId = telegramPairingBotId();
  let data;
  try {
    data = await inboxRepository(client, userId, scope).list();
  } catch {
    return <section className="panel detail-panel stage-project">
      <h2>Idea Inbox</h2>
      <p role="alert">The Inbox is unavailable. Check your project access and database migration.</p>
    </section>;
  }

  return <section className="panel detail-panel stage-project" aria-labelledby="idea-inbox">
    <div className="section-heading"><h2 id="idea-inbox">Idea Inbox</h2>
      <Link href={stagePath(scope.tenant, scope.project)} prefetch={false}>Back to publications</Link>
    </div>
    <p className="stage-hint">{botId ? 'Bot configured for pairing. Senders must complete a verified link before submitting ideas.'
      : 'Telegram intake is disabled or unconfigured. You can still triage existing ideas.'}</p>

    {data.role === 'owner' && <details className="audit">
      <summary>Manage Telegram links</summary>
      <p className="stage-hint">Verify both numeric IDs with the sender before sharing a one-time code.</p>
      {botId && <TelegramLinkForm action={requestTelegramLink.bind(null, scope)} />}
      {!data.connections.length && <p>No Telegram links have been set up for this project.</p>}
      <ul className="inbox-list">{data.connections.map(link => {
        const status = link.activated_at ? 'Paired' : link.expired ? 'Pairing expired' : 'Awaiting pairing';
        return <li key={link.id}>
          <p>{status} · User {link.telegram_user_id} · Private chat {link.telegram_chat_id}
            {botId && link.bot_id !== botId && ' · Previous bot'}</p>
          <TelegramRevokeForm id={link.id} action={revokeTelegramLink.bind(null, scope)} />
        </li>;
      })}</ul>
    </details>}

    {data.ideas.length ? <ul className="inbox-list">{data.ideas.map(idea => <li key={idea.id}>
      <div className="section-heading">
        <span className="badge draft">{idea.status === 'new' ? 'New' : idea.status === 'converted' ? 'Converted' : 'Dismissed'}</span>
        <time dateTime={idea.message_at}>{new Date(idea.message_at).toISOString().slice(0, 16).replace('T', ' ')} UTC</time>
      </div>
      <p className="inbox-copy">{idea.body}</p>
      <p className="stage-hint">Telegram · {idea.delivery ? deliveryLabel[idea.delivery] : 'Confirmation unavailable'}</p>
      {idea.status === 'new' && <TelegramIdeaForm id={idea.id} action={triageTelegramIdea.bind(null, scope)} />}
      {idea.publication_id && <Link className="button secondary" href={stagePath(scope.tenant, scope.project, idea.publication_id)}
        prefetch={false}>Open draft</Link>}
    </li>)}</ul> : <p>No Telegram ideas yet.</p>}
  </section>;
}
