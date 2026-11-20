import assert from 'node:assert/strict';
import { test } from 'node:test';
import { legacyKey, projectKey, projectPreferences, repositoryFor } from '../app/demo-store.ts';
import { pilot } from '../app/projects/pilot.ts';
import { secondProject } from '../app/projects/second.ts';
import { applyCommand } from '../app/workflow.ts';
import { copy, memoryStorage } from './fixtures.ts';

const setup = { name: 'City Gardens', audience: 'New gardeners', voice: 'Practical and friendly' };
const second = secondProject(setup);

test('legacy data is recovered for the pilot alone and written in the versioned key', () => {
  const storage = memoryStorage();
  const legacy = JSON.stringify({
    items: [
      { ...copy, status: 'Published', date: '2026-11-18' },
      { ...copy, id: 'other', status: 'In production', date: 'wrong' },
      { ...copy, status: 'Draft' },
      { id: 'corrupt' }, null,
    ],
    completed: ['Fact-check grocery receipts', 42, 'Fact-check grocery receipts'],
  });
  storage.setItem(legacyKey, legacy);
  const pilotRepo = repositoryFor(pilot, () => storage);
  const otherRepo = repositoryFor(second, () => storage);
  assert.deepEqual(otherRepo.getSnapshot().data, { items: [], completed: [], audit: [] });
  const { data, warning } = pilotRepo.getSnapshot();
  assert.ok(warning);
  assert.deepEqual(data.items.map(item => [item.status, item.date]), [['in_review', '2026-11-18'], ['draft', '']]);
  assert.deepEqual(data.completed, ['Fact-check grocery receipts']);
  pilotRepo.update(previous => previous);
  assert.equal(JSON.parse(storage.getItem(projectKey(pilot.id))!).version, 2);
  assert.equal(storage.getItem(legacyKey), legacy);
  assert.deepEqual(repositoryFor(pilot, () => storage).getSnapshot(), { data });
});

test('malformed JSON and unsupported versions have stable fallback snapshots', () => {
  const storage = memoryStorage();
  const repo = repositoryFor(pilot, () => storage);
  for (const broken of ['{', '{"version":99,"data":{}}']) {
    storage.setItem(projectKey(pilot.id), broken);
    assert.ok(repo.getSnapshot().warning);
    assert.strictEqual(repo.getSnapshot(), repo.getSnapshot());
    assert.deepEqual(repo.getSnapshot().data.items, pilot.publications);
  }
});

test('malformed audit cannot retain an approved or published status', () => {
  const storage = memoryStorage();
  storage.setItem(projectKey(pilot.id), JSON.stringify({
    version: 2,
    data: { items: [{ ...copy, status: 'published' }], completed: [], audit: [{ action: 'approve' }] },
  }));
  const { data, warning } = repositoryFor(pilot, () => storage).getSnapshot();
  assert.ok(warning);
  assert.equal(data.items[0].status, 'in_review');
  assert.deepEqual(data.audit, []);
});

test('project setup, switching, writes and reset preserve independent namespaces', () => {
  const storage = memoryStorage();
  const preferences = projectPreferences(() => storage);
  preferences.setup.update(() => setup);
  preferences.active.update(() => second.id);
  const p = repositoryFor(pilot, () => storage);
  const s = repositoryFor(second, () => storage);
  for (const [repo, title] of [[p, 'Pilot'], [s, 'Second']] as const) {
    repo.update(state => applyCommand(state, { type: 'create', id: copy.id, status: 'draft', title, format: 'Threads text' }));
  }
  p.update(state => ({ ...state, completed: ['Fact-check grocery receipts'] }));
  const reloaded = repositoryFor(second, () => storage);
  assert.equal(reloaded.getSnapshot().data.items[0].title, 'Second');
  assert.equal(reloaded.getSnapshot().data.audit[0].title, 'Second');
  assert.deepEqual(reloaded.getSnapshot().data.completed, []);
  const reloadedPreferences = projectPreferences(() => storage);
  assert.deepEqual(reloadedPreferences.setup.getSnapshot().data, setup);
  assert.equal(reloadedPreferences.active.getSnapshot().data, second.id);
  s.update(() => s.getServerSnapshot().data);
  preferences.active.update(() => pilot.id);
  assert.equal(repositoryFor(pilot, () => storage).getSnapshot().data.items[0].title, 'Pilot');
  assert.equal(reloaded.getSnapshot().data.items.length, 0);
  assert.ok(storage.getItem(projectKey(pilot.id)));
  assert.ok(storage.getItem(projectKey(second.id)));
});

test('failed writes keep edits available in the current session', () => {
  const storage = { getItem: () => null, setItem() { throw new Error('Quota exceeded'); } };
  const repo = repositoryFor(second, () => storage);
  repo.update(state => applyCommand(state, { type: 'create', id: copy.id, status: 'draft', title: copy.title, format: 'Threads text' }));
  assert.equal(repo.getSnapshot().data.items[0].title, copy.title);
  assert.match(repo.getSnapshot().warning!, /session only/);
});

test('transient read failures preserve the last loaded data and recover on retry', () => {
  const backend = memoryStorage();
  let offline = false;
  const repo = repositoryFor(second, () => {
    if (offline) throw new Error('Storage unavailable');
    return backend;
  });
  repo.update(state => applyCommand(state, { type: 'create', id: copy.id, status: 'draft', title: copy.title, format: 'Threads text' }));
  offline = true;
  assert.equal(repo.getSnapshot().data.items[0].title, copy.title);
  assert.ok(repo.getSnapshot().warning);
  offline = false;
  assert.equal(repo.getSnapshot().data.items[0].title, copy.title);
  assert.equal(repo.getSnapshot().warning, undefined);
});
