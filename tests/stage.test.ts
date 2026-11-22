import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appMode, stageConfig } from '../lib/stage/config.ts';
import { canRun, projectInput, publicationInput } from '../lib/stage/validation.ts';

const scope = {
  tenant: 'aaaaaaaa-0000-0000-0000-000000000001',
  project: 'aaaaaaaa-0000-0000-0000-000000000002',
};
const publication = 'aaaaaaaa-0000-0000-0000-000000000003';

function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) result.set(key, value);
  return result;
}

test('production requires an explicit mode and staging fails closed on incomplete configuration', () => {
  assert.equal(appMode({ NODE_ENV: 'development' }), 'demo');
  assert.equal(appMode({ NODE_ENV: 'production' }), 'unconfigured');
  assert.equal(appMode({ CFOS_MODE: 'typo' }), 'unconfigured');
  assert.equal(appMode({ CFOS_MODE: 'demo', NODE_ENV: 'production' }), 'demo');
  assert.equal(stageConfig({ CFOS_MODE: 'staging' }), undefined);
});

test('provider configuration accepts HTTPS or loopback and rejects privileged API keys', () => {
  const key = 'sb_publishable_fixture';
  const env = {
    CFOS_MODE: 'staging', CFOS_SUPABASE_URL: 'https://auth.example.test',
    CFOS_STAGE_ORIGIN: 'https://workspace.example.test', CFOS_SUPABASE_PUBLISHABLE_KEY: key,
  };
  assert.deepEqual(stageConfig(env), { url: 'https://auth.example.test', origin: 'https://workspace.example.test', key, secureCookies: true });
  assert.equal(stageConfig({ ...env, CFOS_MODE: 'demo' }), undefined);
  assert.equal(stageConfig({ ...env, CFOS_SUPABASE_URL: 'http://auth.example.test' }), undefined);
  assert.equal(stageConfig({ ...env, CFOS_SUPABASE_URL: 'https://auth.example.test/rest/v1' }), undefined);
  assert.equal(stageConfig({ ...env, CFOS_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_fixture' }), undefined);
  const legacy = (role: string) => `header.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.signature`;
  assert.equal(stageConfig({ ...env, CFOS_SUPABASE_PUBLISHABLE_KEY: legacy('service_role') }), undefined);
  assert.equal(stageConfig({ ...env, CFOS_SUPABASE_PUBLISHABLE_KEY: legacy('anon') })?.secureCookies, true);
  assert.equal(stageConfig({ ...env, CFOS_STAGE_ORIGIN: 'http://127.0.0.1:3000' })?.secureCookies, false);
});

test('roles separate editorial changes and review decisions', () => {
  assert.equal(canRun('editor', 'submit'), true);
  assert.equal(canRun('editor', 'approve'), false);
  assert.equal(canRun('reviewer', 'reject'), true);
  assert.equal(canRun('reviewer', 'edit'), false);
  assert.equal(canRun('reviewer', 'publish'), false);
  assert.equal(canRun('owner', 'publish'), true);
});

test('project creation validates the organization and editorial profile', () => {
  const fields = form({ name: ' City Gardens ', audience: 'Gardeners', voice: 'Practical' });
  assert.deepEqual(projectInput(scope.tenant, fields), {
    p_tenant: scope.tenant, p_name: 'City Gardens', p_audience: 'Gardeners', p_voice: 'Practical',
  });
  assert.throws(() => projectInput('other', fields), /organization/);
  fields.set('voice', ' \t');
  assert.throws(() => projectInput(scope.tenant, fields), /voice/);
});

test('publication action rejects arbitrary status, malformed IDs, stale revision shape and invalid dates', () => {
  const fields = { publication, revision: '3' };
  assert.throws(() => publicationInput(scope, form({ ...fields, operation: 'published' })), /action/);
  assert.throws(() => publicationInput(scope, form({ ...fields, operation: 'approve', publication: 'other' })), /revision/);
  assert.throws(() => publicationInput(scope, form({ ...fields, operation: 'approve', revision: '1e3' })), /revision/);
  assert.throws(() => publicationInput(scope, form({ ...fields, operation: 'schedule', date: '2026-02-30' })), /valid publication date/);
  assert.throws(() => publicationInput(scope, form({ ...fields, operation: 'reject', note: '   ' })), /note/);
  assert.throws(() => publicationInput(scope, form({ operation: 'create', title: 'Title', format: 'Carousel', initialStatus: 'published' })), /draft/);
});

test('only validated command fields are forwarded to the database', () => {
  assert.deepEqual(publicationInput(scope, form({
    operation: 'reject', publication, revision: '3', note: ' Cite source. ',
    p_tenant: 'other', p_actor: 'other', status: 'published', date: '2026-11-25',
  })), {
    p_tenant: scope.tenant, p_project: scope.project, p_publication: publication, p_revision: 3, p_action: 'reject', p_note: 'Cite source.',
  });
});
