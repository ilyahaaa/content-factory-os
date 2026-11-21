import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { handleTelegramWebhook, telegramTransport } from '../../lib/telegram/webhook.ts';

const [container] = process.argv.slice(2);
assert.match(container, /^[a-f0-9]{12,64}$/);
const a = 'aaaaaaaa-0000-0000-0000-000000000001';
const b = 'bbbbbbbb-0000-0000-0000-000000000002';
const ownerA = '10000000-0000-0000-0000-000000000001';
const ownerB = '10000000-0000-0000-0000-000000000002';
const editor = '10000000-0000-0000-0000-000000000003';
const reviewer = '10000000-0000-0000-0000-000000000004';
const config = {
  botId: 314, webhook: 'https://pilot.example.test/api/telegram/webhook',
  secret: 'test_only_webhook_secret_with_32_chars',
};

function query(role, sql, vars = {}, actor = null) {
  const values = { ...vars, claims: JSON.stringify(actor ? { sub: actor } : {}) };
  const args = Object.entries(values).flatMap(([name, value]) => ['-v', `${name}=${value}`]);
  const result = spawnSync('docker', ['exec', '-i', container, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'postgres', '-d', 'cfos_test', ...args], {
    input: `begin;\nset local role ${role};\nset local request.jwt.claims = :'claims';\n${sql}\ncommit;\n`, encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

const member = (actor, sql, vars) => query('authenticated', sql, vars, actor);
query('postgres', `
  insert into auth.users values (:'ownerA'), (:'ownerB'), (:'editor'), (:'reviewer');
  insert into public.tenants (id, name) values (:'a', 'Organization A'), (:'b', 'Organization B');
  insert into public.memberships (tenant_id, user_id, role) values
    (:'a', :'ownerA', 'owner'), (:'b', :'ownerB', 'owner'), (:'a', :'editor', 'editor'), (:'a', :'reviewer', 'reviewer');
`, { a, b, ownerA, ownerB, editor, reviewer });
const projectA = member(ownerA, "select cfos_create_project(:'tenant', 'Pilot A', 'Audience A', 'Voice A');", { tenant: a });
const projectB = member(ownerB, "select cfos_create_project(:'tenant', 'Pilot B', 'Audience B', 'Voice B');", { tenant: b });
const scope = { tenant: a, project: projectA };
const code = member(ownerA, "select cfos_telegram_request_link(:'tenant', :'project', 314, 123, 123);", scope);

const replies = [];
let unavailable = false;
let rejectOnce = true;
const send = telegramTransport('synthetic-token', async (_url, init) => {
  const reply = JSON.parse(init.body);
  replies.push(reply);
  if (reply.text === 'Idea received.') {
    assert.equal(member(editor, "select count(*) from incoming_ideas where tenant_id = :'tenant' and project_id = :'project';", scope), '1');
    if (rejectOnce) {
      rejectOnce = false;
      return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 1 } }, { status: 429 });
    }
  }
  return Response.json({ ok: true, result: { message_id: replies.length } });
});

const store = {
  async receive(bot, update) {
    if (unavailable) throw new Error('Synthetic database outage');
    return JSON.parse(query('cfos_telegram_worker', `
      select coalesce(cfos_telegram_receive(:'bot', :'updateId', :'userId', :'chatId', :'messageId',
        :'messageAt', :'kind', nullif(:'text', '')), 'null'::jsonb);
    `, { bot, ...update, text: update.text ?? '' }));
  },
  async finish(bot, update, lease, outcome) {
    return query('cfos_telegram_worker', "select cfos_telegram_finish(:'bot', :'update', :'lease', :'status', :'delay');",
      { bot, update, lease, status: outcome.status, delay: outcome.delay ?? 1 }) || null;
  },
};
const dated = Math.floor(Date.now() / 1000);
function telegram(update, text, { chat = 123, user = 123, secret = config.secret } = {}) {
  return new Request(config.webhook, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify({ update_id: update, message: { message_id: update, date: dated,
      chat: { id: chat, type: 'private' }, from: { id: user, is_bot: false }, text } }),
  });
}
const handle = request => handleTelegramWebhook(request, config, { store, send });
assert.equal((await handle(telegram(1, `/start ${code}`, { chat: 124 }))).status, 200);
assert.equal((await handle(telegram(2, 'Unauthenticated', { secret: config.secret + '1' }))).status, 403);
assert.equal(replies.length, 0);
assert.equal((await handle(telegram(3, `/start ${code}`))).status, 200);
assert.deepEqual(replies[0], { chat_id: 123, text: 'Your Telegram link is confirmed.' });
assert.equal((await handle(telegram(4, 'Unknown', { user: 124 }))).status, 200);
assert.equal(replies.length, 1);

unavailable = true;
assert.equal((await handle(telegram(5, 'Pilot idea'))).status, 503);
assert.equal(replies.length, 1);
assert.equal(member(editor, 'select count(*) from incoming_ideas;'), '0');
unavailable = false;

assert.equal((await handle(telegram(5, 'Pilot idea'))).status, 503);
assert.equal(member(ownerA, 'select status from telegram_deliveries where update_id = 5;'), 'retry');
query('postgres', "update telegram_deliveries set retry_at = now() - interval '1 second' where update_id = 5;");
assert.equal((await handle(telegram(5, 'Changed replay payload'))).status, 200);
assert.equal((await handle(telegram(5, 'Changed replay payload'))).status, 200);
assert.deepEqual(replies.slice(1), [{ chat_id: 123, text: 'Idea received.' }, { chat_id: 123, text: 'Idea received.' }]);
assert.equal(member(ownerA, 'select status from telegram_deliveries where update_id = 5;'), 'sent');
assert.equal(member(ownerB, 'select count(*) from incoming_ideas;'), '0');
assert.equal(member(reviewer, 'select count(*) from incoming_ideas;'), '0');
assert.equal(member(editor, 'select body from incoming_ideas;'), 'Pilot idea');

const idea = member(editor, 'select id from incoming_ideas;');
assert.throws(() => member(ownerB, "select cfos_telegram_triage(:'tenant', :'project', :'idea', 'convert', 'Threads text');",
  { tenant: b, project: projectB, idea }), /Idea unavailable/);
const publication = member(editor, "select cfos_telegram_triage(:'tenant', :'project', :'idea', 'convert', 'Threads text');", { ...scope, idea });
assert.equal(member(editor, "select status || ':' || body from publications where id = :'id';", { id: publication }), 'draft:Pilot idea');
assert.equal(member(editor, "select publication_id from incoming_ideas where id = :'idea';", { idea }), publication);

const command = "select cfos_apply_publication(:'tenant', :'project', :'action', :'id', :'revision');";
const fields = { ...scope, id: publication };
assert.throws(() => member(editor, command, { ...fields, action: 'approve', revision: 2 }), /unavailable/);
assert.equal(member(editor, command, { ...fields, action: 'submit', revision: 2 }), publication);
assert.throws(() => member(ownerB, command, { tenant: b, project: projectB, id: publication, action: 'approve', revision: 3 }), /unavailable/);
assert.equal(member(reviewer, command, { ...fields, action: 'approve', revision: 3 }), publication);
assert.equal(member(ownerA, "select status from publications where id = :'id';", { id: publication }), 'approved');
assert.equal(member(ownerA, "select string_agg(action, ',' order by publication_revision) from audit_events where publication_id = :'id';", { id: publication }), 'create,edit,submit,approve');
assert.equal(member(ownerB, 'select count(*) from publications;'), '0');
console.log('Mock Telegram → webhook → PostgreSQL/RLS Inbox → draft → review → human approval passed.');
