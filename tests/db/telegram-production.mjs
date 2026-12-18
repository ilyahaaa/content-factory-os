import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { runSampleJob } from '../../lib/production/runner.ts';
import { handleTelegramWebhook, telegramTransport } from '../../lib/telegram/webhook.ts';

const [container] = process.argv.slice(2);
assert.match(container, /^[a-f0-9]{12,64}$/);
const tenant = 'aaaaaaaa-0000-0000-0000-000000000101';
const otherTenant = 'bbbbbbbb-0000-0000-0000-000000000102';
const owner = '10000000-0000-0000-0000-000000000101';
const otherOwner = '10000000-0000-0000-0000-000000000102';
const editor = '10000000-0000-0000-0000-000000000103';
const reviewer = '10000000-0000-0000-0000-000000000104';
const bot = 415;
const config = { botId: bot, webhook: 'https://pilot.example.test/api/telegram/webhook',
  secret: 'production_sample_mock_secret_only' };

function sql(text, vars = {}, { actor, login = 'postgres' } = {}) {
  const params = Object.entries({ ...vars, claims: JSON.stringify({ sub: actor }), tenant, otherTenant, owner,
    otherOwner, editor, reviewer, bot }).flatMap(([key, value]) => ['-v', `${key}=${value}`]);
  const path = actor ? "set local role authenticated;\nset local request.jwt.claims = :'claims';" : '';
  const result = spawnSync('docker', ['exec', '-i', container, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'postgres', '-d', 'cfos_test', ...params], {
    input: `begin;\nset session authorization ${login};\n${path}\n${text}\ncommit;\n`, encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

sql(`
  create role cfos_telegram_test login inherit in role cfos_telegram_worker;
  create role cfos_content_test login inherit in role cfos_content_runner;
  create role cfos_unscoped_test login inherit in role cfos_telegram_worker, cfos_content_runner;
  insert into auth.users values (:'owner'), (:'otherOwner'), (:'editor'), (:'reviewer');
  insert into public.tenants (id, name) values (:'tenant', 'Production A'), (:'otherTenant', 'Production B');
  insert into public.memberships (tenant_id, user_id, role) values
    (:'tenant', :'owner', 'owner'), (:'tenant', :'editor', 'editor'), (:'tenant', :'reviewer', 'reviewer'),
    (:'otherTenant', :'otherOwner', 'owner');
`);
const project = sql("select cfos_create_project(:'tenant', 'Pilot A', 'Audience A', 'Voice A');", {}, { actor: owner });
const secondProject = sql("select cfos_create_project(:'tenant', 'Pilot A2', 'Audience A2', 'Voice A2');", {}, { actor: owner });
const otherProject = sql("select cfos_create_project(:'otherTenant', 'Pilot B', 'Audience B', 'Voice B');", {}, { actor: otherOwner });
const scope = { project, secondProject, otherProject };
sql(`
  insert into cfos_private.telegram_command_logins values ('cfos_telegram_test', :'bot');
  insert into cfos_private.content_runner_projects values ('cfos_content_test', :'tenant', :'project');
`, scope);
const createLink = (user, actor, projectKey = project, org = tenant, ownerActor = owner) => sql(
  "select cfos_telegram_request_actor_link(:'org', :'projectKey', :'bot', :'user', :'user', :'actor');",
  { org, projectKey, user, actor }, { actor: ownerActor });
assert.throws(() => createLink(801, otherOwner), /Member unavailable/);
assert.throws(() => createLink(801, editor, project, tenant, editor), /Operation is unavailable/);
const links = new Map([
  [801, createLink(801, editor)],
  [802, createLink(802, reviewer)],
  [803, createLink(803, otherOwner, otherProject, otherTenant, otherOwner)],
  [804, createLink(804, owner, secondProject)],
]);
const dated = Math.floor(Date.now() / 1000);
let update = 1000;
const replies = [];
let retry = false;
const send = telegramTransport('synthetic-token', async (url, init) => {
  const body = JSON.parse(init.body);
  replies.push(body);
  if (retry) {
    retry = false;
    return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 1 } }, { status: 429 });
  }
  return Response.json({ ok: true, result: url.endsWith('/answerCallbackQuery') ? true : { message_id: replies.length } });
});

function incoming(user, payload, updateId, login = 'cfos_telegram_test') {
  const message = { message_id: updateId, date: dated, chat: { type: 'private', id: user } };
  const from = { id: user, is_bot: false };
  const raw = typeof payload === 'string' ? { message: { ...message, from, text: payload } }
    : { callback_query: { id: `callback-${updateId}`, data: payload.data, message, from } };
  const request = new Request(config.webhook, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': config.secret },
    body: JSON.stringify({ update_id: updateId, ...raw }) });
  return handleTelegramWebhook(request, config, { send, store: {
    async receive(botId, event) {
      return JSON.parse(sql(`select coalesce(cfos_telegram_receive(:'botId', :'updateId', :'userId', :'chatId', :'messageId',
        :'messageAt', :'kind', nullif(:'text', '')), 'null'::jsonb);`, { botId, ...event, text: event.text ?? '' }, { login }));
    },
    async finish(botId, updateId, lease, outcome) {
      return sql("select cfos_telegram_finish(:'botId', :'updateId', :'lease', :'status', :'delay');",
        { botId, updateId, lease, status: outcome.status, delay: outcome.delay ?? 1 }, { login }) || null;
    },
  } });
}
async function command(user, text) {
  const previous = replies.length;
  assert.equal((await incoming(user, text, ++update)).status, 200);
  assert.equal(replies.length, previous + 1);
  return replies.at(-1);
}
const click = (user, data) => command(user, { data });
const button = (reply, label) => reply.reply_markup.inline_keyboard.flat().find(item => item.text === label).callback_data;
for (const [user, code] of links) assert.match((await command(user, '/start ' + code)).text, /confirmed/);
assert.match((await command(804, '/help')).text, /\/new.*\/week/s);
assert.match((await command(804, '/week')).text, /Week of.*UTC.*No scheduled items/s);
const prev = replies.length;
assert.equal((await incoming(899, '/new Outsider', ++update)).status, 200);
assert.equal((await incoming(801, '/new Unscoped', ++update, 'cfos_unscoped_test')).status, 200);
assert.equal(replies.length, prev);
assert.match((await command(802, '/new Invalid reviewer input')).text, /Only an Owner or Editor/);

const setStrategy = (revision, hook, actor = owner) => sql(`
  select cfos_update_project_strategy(:'tenant', :'project', :'revision', 'Intended audience',
    'Evidence-led voice', :'hook', 'Tell us your example', 'Check dates and units', 'https://evidence.example.test/report');`,
  { ...scope, revision, hook }, { actor });
assert.throws(() => setStrategy(1, 'Editor override', editor), /Operation is unavailable/);
assert.throws(() => setStrategy(1, 'Foreign override', otherOwner), /Operation is unavailable/);
assert.equal(setStrategy(1, 'Opening hook at enqueue'), '2');
assert.throws(() => setStrategy(1, 'Stale override'), /strategy changed/);
assert.equal(sql("select reviewed_source_by = :'owner' and reviewed_source_at is not null from brand_configurations where project_id = :'project';", scope), 't');

const ideaUpdate = ++update;
retry = true;
assert.equal((await incoming(801, '/new carousel\nSynthetic price comparison', ideaUpdate)).status, 503);
const firstReply = replies.at(-1).text;
const job = firstReply.split('/status ')[1];
assert.match(job, /^[a-f\d-]{36}$/);
sql("update telegram_deliveries set retry_at = now() - interval '1 second' where update_id = :'ideaUpdate';", { ideaUpdate });
assert.equal((await incoming(801, '/new Changed replay', ideaUpdate)).status, 200);
assert.equal(replies.at(-1).text, firstReply);
assert.equal((await incoming(801, '/new Changed replay', ideaUpdate)).status, 200);
assert.equal(sql('select count(id) from content_jobs;', {}, { actor: editor }), '1');
assert.equal(sql("select body from incoming_ideas where tenant_id = :'tenant';", {}, { actor: editor }), 'Synthetic price comparison');
assert.match((await command(801, '/status ' + job)).text, /queued/);
assert.match((await command(803, '/status ' + job)).text, /Job unavailable/);
assert.match((await command(804, '/status ' + job)).text, /Job unavailable/);
assert.equal(sql("select cfos_content_claim();", {}, { login: 'cfos_unscoped_test' }), '');
assert.throws(() => sql('select id from content_jobs;', {}, { login: 'cfos_telegram_test' }), /permission denied/);
assert.throws(() => sql('select id from publications;', {}, { login: 'cfos_content_test' }), /permission denied/);
assert.throws(() => sql('select cfos_content_claim();', {}, { actor: owner }), /permission denied/);

assert.equal(setStrategy(2, 'Hook changed after enqueue'), '3');
assert.equal(sql("select config->>'hook' from content_jobs where id = :'job';", { job }), 'Opening hook at enqueue');
const worker = { login: 'cfos_content_test' };
const reserveQuota = 'select cfos_content_edge_reserve();';
assert.throws(() => sql(reserveQuota, {}, { actor: owner }), /permission denied/);
assert.equal(sql(reserveQuota, {}, { login: 'cfos_unscoped_test' }), 'f');
assert.equal(sql(reserveQuota, {}, worker), 't');
assert.throws(() => sql('select reserved from cfos_private.content_edge_quota;', {}, worker), /permission denied/);
sql("update cfos_private.content_edge_quota set reserved = 297 where runner_login = 'cfos_content_test';");
const competingReservations = await Promise.all([1, 2].map(async () => {
  const result = await promisify(execFile)('docker', ['exec', container, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'postgres', '-d', 'cfos_test', '-c', 'set session authorization cfos_content_test; ' + reserveQuota]);
  return result.stdout.trim();
}));
assert.deepEqual(competingReservations.sort(), ['f', 't']);
assert.equal(sql(reserveQuota, {}, worker), 'f');

const claim = () => JSON.parse(sql("select coalesce(cfos_content_claim(), 'null'::jsonb);", {}, worker));
const lease = claim();
assert.equal(lease.id, job);
assert.equal(claim(), null);
const heartbeat = (overrides = {}, actor = worker) => sql(
  "select cfos_content_heartbeat(:'org', :'project', :'job', :'token');",
  { org: tenant, project, job, token: lease.lease, ...overrides }, actor);
const deadline = () => Number(sql("select extract(epoch from lease_expires_at) from content_jobs where id = :'job';", { job }));
const initialDeadline = deadline();
assert.throws(() => heartbeat({}, { actor: owner }), /permission denied/);
assert.equal(heartbeat({}, { login: 'cfos_unscoped_test' }), 'f');
assert.equal(heartbeat({ org: otherTenant }), 'f');
assert.equal(heartbeat({ token: '50000000-0000-0000-0000-000000000001' }), 'f');
assert.equal(heartbeat(), 't');
assert.equal(deadline() - initialDeadline, 30);
assert.equal(heartbeat(), 't');
assert.equal(deadline() - initialDeadline, 30);

assert.equal(sql("select extract(epoch from retry_at - lease_expires_at) from content_jobs where id = :'job';",
  { job }), '15.000000');
sql("update content_jobs set lease_expires_at = now() - interval '1 second' where id = :'job';", { job });
assert.equal(claim(), null);
assert.match((await command(801, '/status ' + job)).text, /awaiting retry/);
sql("update content_jobs set retry_at = now() - interval '100 milliseconds' where id = :'job';", { job });
assert.equal(heartbeat(), 'f');
let currentLease;
const result = await runSampleJob({
  async claim() { currentLease = claim(); return currentLease; },
  async finish(newJob, sample) {
    assert.notEqual(newJob.lease, lease.lease);
    assert.equal(sample.copy.parts.length, 5);
    assert.match(sample.body, /Opening hook at enqueue/);
    assert.doesNotMatch(sample.body, /Hook changed after enqueue/);
    assert.match(sample.body, /Tell us your example/);
    assert.match(sample.body, /relevance still to verify/);

    const params = { project, job, lease: newJob.lease, stale: lease.lease, sample: JSON.stringify(sample) };
    assert.equal(sql("select cfos_content_finish(:'tenant', :'project', :'job', :'stale', :'sample');", params, worker), '');
    assert.equal(sql("select cfos_content_finish(:'otherTenant', :'project', :'job', :'lease', :'sample');", params, worker), '');
    return sql("select cfos_content_finish(:'tenant', :'project', :'job', :'lease', :'sample');", params, worker);
  },
});
assert.equal(result, 'completed');
assert.equal(claim(), null);
assert.equal(sql("select cfos_content_finish(:'tenant', :'project', :'job', :'lease', null);",
  { project, job, lease: currentLease.lease }, worker), '');
const status = (await command(801, '/status ' + job)).text;
assert.match(status, /completed.*Attempts: 2/);
const publication = status.split('/drafts ')[1];
assert.match((await command(803, '/drafts ' + publication)).text, /Draft unavailable/);
assert.match((await command(804, '/drafts ' + publication)).text, /Draft unavailable/);
assert.match((await command(801, '/drafts')).text, /Synthetic price comparison/);
const draft = await command(801, '/drafts ' + publication);
assert.match(draft.text, /Sample draft/);
const submit = button(draft, 'Request review');
assert.match((await click(802, submit)).text, /button is unavailable/);
assert.match((await click(801, submit)).text, /Submitted/);

const reviewerDraft = await command(802, '/drafts ' + publication);
const staleApproval = button(reviewerDraft, 'Approve this version');
assert.match((await click(803, staleApproval)).text, /button is unavailable/);
const item = { ...scope, publication };
const versionArgs = ":'tenant', :'project'";
const ageReceipts = () => sql("update telegram_deliveries set created_at = now() - interval '2 minutes' where bot_id = :'bot';");
ageReceipts();
assert.match((await command(801, '/revise ' + publication + ' 3')).text, /new approval/);
assert.match((await command(803, '/edit ' + publication + ' 4 1 Cross-tenant copy')).text, /Draft unavailable/);
assert.match((await command(802, '/edit ' + publication + ' 4 1 Unauthorized copy')).text, /Only an Owner or Editor/);
assert.match((await command(801, '/edit ' + publication + ' 3 1 Stale edit')).text, /draft changed/);
sql(`select cfos_apply_publication(${versionArgs}, 'edit', :'publication', 4, 'Revised draft',
  repeat('🌍', 1400) || ' Updated human copy', 'Carousel');`, item, { actor: editor });
const firstPage = await command(801, '/drafts ' + publication);
assert.match(firstPage.text, /page 1\/2/);
assert.equal(firstPage.reply_markup, undefined);
assert.ok(firstPage.text.length < 4096);
assert.match((await command(801, '/edit ' + publication + ' 5 2 Updated human copy')).text, /Draft updated/);
assert.match((await command(801, '/drafts ' + publication + ' 5 2')).text, /draft changed/);
const finalPage = await command(801, '/drafts ' + publication + ' 6 2');
assert.match(finalPage.text, /page 2\/2.*Updated human copy/s);
assert.match((await click(801, button(finalPage, 'Request review'))).text, /Submitted/);
assert.match((await click(802, staleApproval)).text, /draft changed/);
assert.equal((await command(801, '/drafts ' + publication)).reply_markup, undefined);
const reviewFirstPage = await command(802, '/drafts ' + publication);
assert.equal(reviewFirstPage.reply_markup, undefined);
const current = await command(802, '/drafts ' + publication + ' 7 2');
assert.match(current.text, /Updated human copy/);
const expired = button(current, 'Approve this version');
sql("update cfos_private.telegram_review_callbacks set expires_at = now() - interval '1 minute' where id = :'expired';",
  { expired: expired.slice(7) });
assert.match((await click(802, expired)).text, /button is unavailable/);
const approve = button(await command(802, '/drafts ' + publication + ' 7 2'), 'Approve this version');
assert.match((await click(802, approve)).text, /Exact review version approved/);
assert.match((await click(802, approve)).text, /button is unavailable/);
assert.equal(sql("select status from publications where id = :'publication';", item, { actor: owner }), 'approved');
assert.equal(sql(`select v.body from publication_review_versions v join approvals a
  using (tenant_id, project_id, publication_id, review_revision) where a.publication_id = :'publication'
  and a.actor_id = :'reviewer' and a.decision = 'approved';`, item, { actor: owner }), '🌍'.repeat(1400) + 'Updated human copy');
assert.equal(sql("select count(*) from publication_review_versions where publication_id = :'publication';", item, { actor: owner }), '2');
assert.equal(sql('select count(id) from content_jobs;', {}, { actor: otherOwner }), '0');
assert.equal(sql('select count(*) from publication_review_versions;', {}, { actor: otherOwner }), '0');
assert.throws(() => sql("update publication_review_versions set body = 'Changed';", {}, { actor: owner }), /permission denied/);

const exportAt = (rev, actor = owner, scopeOverride = {}) => sql(
  "select cfos_approved_export(:'org', :'project', :'publication', :'rev');",
  { org: tenant, ...item, rev, ...scopeOverride }, { actor });
assert.equal(exportAt(7), '');
assert.equal(exportAt(8, otherOwner), '');
assert.equal(exportAt(8, owner, { project: secondProject }), '');
const beforeSchedule = exportAt(8);
assert.equal(JSON.parse(beforeSchedule).mode, 'manual');
assert.equal(JSON.parse(beforeSchedule).reviewRevision, 7);
assert.equal(exportAt(8), beforeSchedule);

ageReceipts();
assert.throws(() => sql(`select cfos_apply_publication(${versionArgs}, 'publish', :'publication', 8);`, item,
  { actor: editor }), /Action is unavailable/);
sql("update public.projects set editorial_timezone = 'Europe/Moscow' where (tenant_id, id) = (:'tenant', :'project');", item);
assert.match((await command(801, '/schedule ' + publication + ' 8 2035-02-30')).text, /valid date/);
assert.match((await command(801, '/schedule ' + publication + ' 7 2035-01-01')).text, /draft changed/);
assert.match((await command(802, '/schedule ' + publication + ' 8 2035-01-01')).text, /Only an Owner or Editor/);
assert.match((await command(801, '/schedule ' + publication + ' 8 2035-01-01')).text, /Scheduled.*Europe\/Moscow/);
assert.match((await command(802, '/plan 2035-01-01')).text, /Europe\/Moscow.*2035-01-01 · scheduled · Revised draft/s);
assert.match((await command(803, '/plan 2035-01-01')).text, /No scheduled items/);

assert.equal(exportAt(8), '');
assert.equal(exportAt(9), beforeSchedule);
const mockPublish = (revision, actor = editor, projectId = project) => sql(
  "select cfos_mock_publish(:'tenant', :'projectId', :'publication', :'revision');",
  { publication, projectId, revision }, { actor });
assert.throws(() => mockPublish(8), /current scheduled revision/);
assert.throws(() => mockPublish(9, reviewer), /Operation is unavailable/);
assert.throws(() => mockPublish(9, otherOwner), /Operation is unavailable/);
assert.throws(() => mockPublish(9, editor, secondProject), /current scheduled revision/);
const simulated = mockPublish(9);
assert.equal(JSON.parse(simulated).channel, 'instagram');
assert.equal(JSON.parse(simulated).status, 'simulated');
assert.equal(mockPublish(9), simulated);
assert.equal(sql("select status from publications where id=:'publication';", { publication }, { actor: editor }), 'scheduled');


// A distinct review exercises rejection without resetting the scheduled publication.
ageReceipts();
const returned = sql(`select cfos_apply_publication(${versionArgs}, 'create',
  p_title => 'Return fixture', p_format => 'Threads text', p_initial_status => 'draft');`, item, { actor: editor });
sql(`select cfos_apply_publication(${versionArgs}, 'edit', :'returned', 1,
  'Return fixture', 'Copy that needs another review', 'Threads text');`, { ...item, returned }, { actor: editor });
const readyToSubmit = await command(801, '/drafts ' + returned);
assert.match((await click(801, button(readyToSubmit, 'Request review'))).text, /Submitted/);
const toReject = await command(802, '/drafts ' + returned);
const reject = button(toReject, 'Return to draft');
assert.match((await click(802, reject)).text, /Returned to draft/);
assert.match((await click(802, reject)).text, /button is unavailable/);
assert.match((await click(802, button(toReject, 'Approve this version'))).text, /draft changed/);
assert.match((await command(801, '/schedule ' + returned + ' 4 2035-01-01')).text, /Action unavailable/);
assert.equal(exportAt(4, owner, { publication: returned }), '');
assert.equal(sql("select decision from approvals where publication_id = :'returned';",
  { returned }, { actor: owner }), 'rejected');

ageReceipts();
assert.match((await command(801, '/updates')).text, /completed.*\/status/s);
assert.match((await command(802, '/updates')).text, /No finished jobs/);
assert.doesNotMatch((await command(803, '/updates')).text, new RegExp(job));

const chooser = 805;
assert.match((await command(chooser, '/start ' + createLink(chooser, owner))).text, /confirmed/);
assert.match((await command(chooser, '/start ' + createLink(chooser, owner, secondProject))).text, /confirmed/);
const foreignPair = createLink(chooser, otherOwner, otherProject, otherTenant, otherOwner);
const beforeForeignPair = replies.length;
assert.equal((await incoming(chooser, '/start ' + foreignPair, ++update)).status, 200);
assert.equal(replies.length, beforeForeignPair);
assert.match((await command(chooser, '/start')).text, /Управление редакцией/);
assert.match((await command(chooser, '/settings')).text, /Проект: Pilot A\nЧасовой пояс: Europe\/Moscow\nРоль: владелец/);
const listed = await command(chooser, '/projects');
assert.match(listed.text, /Pilot A \(selected\)/);
assert.match(listed.text, /Pilot A2/);
assert.doesNotMatch(listed.text, /Pilot B/);
assert.match((await command(chooser, '/project ' + otherProject)).text, /unavailable/);
const oldButton = button(await command(chooser, '/drafts ' + returned), 'Request review');
const staleUpdate = ++update;
const switchUpdate = ++update;
assert.equal((await incoming(chooser, '/project ' + secondProject, switchUpdate)).status, 200);
assert.match(replies.at(-1).text, /Selected project: Pilot A2/);
const afterSwitch = replies.length;
assert.equal((await incoming(chooser, '/project ' + project, staleUpdate)).status, 200);
assert.equal((await incoming(chooser, '/project ' + project, switchUpdate)).status, 200);
assert.equal(replies.length, afterSwitch);
assert.match((await command(chooser, '/drafts ' + returned)).text, /Draft unavailable/);
assert.match((await command(chooser, '/status ' + job)).text, /Job unavailable/);
assert.match((await click(chooser, oldButton)).text, /button is unavailable/);
assert.match((await command(chooser, '/project ' + project)).text, /Selected project: Pilot A$/);
assert.match((await click(chooser, oldButton)).text, /button is unavailable/);
const selectedLink = sql("select id from telegram_connections where telegram_user_id = :'chooser' and selected_at is not null;",
  { chooser });
assert.equal(sql("select cfos_telegram_revoke_link(:'tenant', :'project', :'selectedLink');",
  { ...item, selectedLink }, { actor: owner }), 't');
const afterChooserRevocation = replies.length;
assert.equal((await incoming(chooser, '/new Must not fall through to another project', ++update)).status, 200);
assert.equal(replies.length, afterChooserRevocation);
assert.match((await command(chooser, '/projects')).text, /Pilot A2/);
assert.match((await command(chooser, '/project ' + secondProject)).text, /Selected project: Pilot A2/);

const planIntent = (revision, day, actor = editor, projectId = project) => sql(
  "select cfos_set_editorial_intent(:'tenant', :'projectId', :'returned', :'revision', nullif(:'day','')::date);",
  { returned, projectId, revision, day }, { actor });
assert.throws(() => planIntent(4, '2035-01-01', reviewer), /Operation is unavailable/);
assert.throws(() => planIntent(4, '2035-01-01', otherOwner), /Operation is unavailable/);
assert.throws(() => planIntent(4, '2035-01-01', editor, secondProject), /Publication unavailable/);
assert.equal(planIntent(4, '2035-01-01'), '5');
assert.equal(planIntent(5, '2035-01-01'), '5');
assert.throws(() => planIntent(4, '2035-01-03'), /publication changed/);
assert.equal(sql("select planned_on || ':' || status || ':' || (scheduled_on is null) from publications where id = :'returned';",
  { returned }, { actor: owner }), '2035-01-01:draft:true');
assert.equal(exportAt(5, owner, { publication: returned }), '');
assert.equal(planIntent(5, ''), '6');
const profilePayload = { language: 'en', theme: 'paper', topic: 'Everyday costs', pillars: 'Food\nTransport',
  monetization: 'Research brief', platforms: ['threads', 'instagram'] };
const setProfile = (profile, actor = owner) => sql(
  "select cfos_update_project_profile(:'tenant', :'project', 3, 'Readers', 'Plain', 'Hook changed after enqueue', '', '', '', :'profile');",
  { project, profile: JSON.stringify(profile) }, { actor });
assert.throws(() => setProfile(profilePayload, editor), /Operation is unavailable/);
assert.throws(() => setProfile(profilePayload, otherOwner), /Operation is unavailable/);
assert.throws(() => setProfile({ ...profilePayload, platforms: ['private'] }), /Invalid editorial platforms/);
assert.equal(setProfile(profilePayload), '4');
assert.throws(() => setProfile(profilePayload), /strategy changed/);
assert.equal(sql("select editorial_profile->>'theme' from brand_configurations where project_id=:'project';",
  { project }, { actor: owner }), 'paper');
assert.equal(sql("select editorial_profile->>'theme' from brand_configurations where project_id=:'secondProject';",
  { secondProject }, { actor: owner }), 'midnight');
const exportStarter = (actor) => sql(
  "select cfos_export_project_template(:'tenant', :'project');", scope, { actor });
assert.equal(exportStarter(editor), '');
assert.equal(exportStarter(otherOwner), '');
const starter = exportStarter(owner);
assert.equal(JSON.parse(starter).strategy.hook, 'Hook changed after enqueue');
assert.equal(JSON.parse(starter).strategy.reviewedSourceUrl, undefined);
const importStarter = (manifest, org = tenant, actor = owner) => sql(
  "select cfos_import_project_template(:'org', :'manifest');", { manifest, org }, { actor });
assert.throws(() => importStarter(starter, tenant, editor), /Operation is unavailable/);
assert.throws(() => importStarter(starter, otherTenant, owner), /Operation is unavailable/);
assert.throws(() => importStarter(JSON.stringify({ ...JSON.parse(starter), tenant: otherTenant })), /Invalid project starter/);
const copied = importStarter(starter);
assert.notEqual(copied, project);
assert.equal(importStarter(starter), copied);
assert.notEqual(importStarter(starter, otherTenant, otherOwner), copied);
assert.equal(sql("select hook || ':' || reviewed_source_url from brand_configurations where project_id = :'copied';",
  { copied }, { actor: owner }), 'Hook changed after enqueue:');

const measurementDay = sql('select current_date;');
const importMetrics = (count, actor = editor, projectId = project) => sql(
  "select cfos_import_publication_metrics(:'tenant', :'projectId', :'publication', :'day', 120, :'count', 2, 1);",
  { publication, projectId, day: measurementDay, count }, { actor });
assert.throws(() => importMetrics(12), /Published item unavailable/);
sql("select cfos_apply_publication(:'tenant', :'project', 'publish', :'publication', 9);",
  { publication, project }, { actor: editor });
assert.throws(() => importMetrics(12, reviewer), /Operation is unavailable/);
assert.throws(() => importMetrics(12, otherOwner), /Operation is unavailable/);
assert.throws(() => importMetrics(12, editor, secondProject), /Published item unavailable/);
assert.throws(() => importMetrics(121), /check constraint/);
assert.equal(importMetrics(12), 't');
assert.equal(importMetrics(12), 't');
assert.throws(() => importMetrics(13), /Different metrics/);
const extendMetrics = (reach, actor = editor) => sql(
  "select cfos_import_extended_metrics(:'tenant', :'project', :'publication', :'day', 120, 12, 2, 1, :'reach', 2, 0, 1);",
  { publication, project, day: measurementDay, reach }, { actor });
assert.throws(() => extendMetrics(90, otherOwner), /Operation is unavailable/);
assert.equal(extendMetrics(90), 't');
assert.equal(extendMetrics(90), 't');
assert.throws(() => extendMetrics(95), /Different extended metrics/);
assert.equal(sql("select reach || ':' || clicks from publication_metrics;", {}, { actor: owner }), '90:0');
assert.equal(sql("select reactions from publication_metrics where publication_id = :'publication';",
  { publication }, { actor: owner }), '12');
assert.equal(sql("select count(publication_id) from publication_metrics;", {}, { actor: otherOwner }), '0');
assert.throws(() => sql("select recorded_by from publication_metrics;", {}, { actor: owner }), /permission denied/);

// The per-connection pilot limit remains in force. Age receipts for later smoke steps.
ageReceipts();
assert.match((await command(803, '/new reels Other tenant topic')).text, /queued/);
assert.equal(claim(), null);
const exhaustion = (await command(801, '/new Exhausted leases')).text.split('/status ')[1];
for (let attempt = 0; attempt < 3; attempt++) {
  assert.equal(claim().id, exhaustion);
  assert.equal(sql("select coalesce(extract(epoch from retry_at - lease_expires_at)::text, 'terminal') from content_jobs where id = :'exhaustion';",
    { exhaustion }), ['15.000000', '30.000000', 'terminal'][attempt]);
  sql(`update content_jobs set lease_expires_at = now() - interval '1 second',
    retry_at = case when retry_at is not null then now() - interval '100 milliseconds' end
    where id = :'exhaustion';`, { exhaustion });
}
assert.equal(claim(), null);
assert.match((await command(801, '/status ' + exhaustion)).text, /failed.*Attempts: 3/);
assert.match((await command(801, '/new Future revoked topic')).text, /queued/);
sql("delete from memberships where tenant_id = :'tenant' and user_id = :'editor';");
assert.equal(sql("select count(*) from telegram_connections where actor_user_id = :'editor' and revoked_at is not null;"), '1');
const afterRemoval = replies.length;
assert.equal((await incoming(801, { data: submit }, ++update)).status, 200);
assert.equal(replies.length, afterRemoval);
assert.equal((await incoming(801, '/drafts', ++update)).status, 200);
assert.equal(replies.length, afterRemoval);
assert.equal(await runSampleJob({
  async claim() { return claim(); },
  async finish(entry, sample) {
    return sql("select cfos_content_finish(:'tenant', :'project', :'job', :'lease', :'sample');",
      { project, job: entry.id, lease: entry.lease, sample: JSON.stringify(sample) }, worker);
  },
}), 'failed');
assert.equal(sql("select failure from content_jobs where failure = 'access_revoked';"), 'access_revoked');

console.log('Mock Telegram → Inbox → PostgreSQL retry/backoff/recovery → sample draft → immutable review → rejection or approval → scheduling, project selection, strategy, starter import and daily metrics passed with two tenants.');
