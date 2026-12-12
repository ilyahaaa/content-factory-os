import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptationSource, draftSections, editorialDay, enrichPrompt, nextMaterial, perThousand } from '../lib/stage/editorial.ts';
import { manualPrompt, parseManualImport } from '../lib/production/manual.ts';
import type { ServerPublication } from '../lib/stage/database.ts';

const today = '2026-03-01';
const item: ServerPublication = {
  tenant_id: 'a', project_id: 'one', id: 'writer', revision: 3, format: 'Threads text', status: 'draft',
  title: 'Notes', body: 'Own text', deleted_at: null, scheduled_on: null, updated_at: today,
};

test('editorial day and focus respect project time, role, deleted items and due dates', () => {
  const utc = new Date('2026-03-01T22:15:00Z');
  assert.equal(editorialDay('America/New_York', utc), today);
  assert.equal(editorialDay('Europe/Moscow', utc), '2026-03-02');
  const review = { ...item, id: 'review', status: 'in_review' as const };
  const due = { ...item, id: 'due', status: 'scheduled' as const, scheduled_on: today };
  const later = { ...due, scheduled_on: '2026-03-02' };
  const list = [item, review, later, due];
  assert.equal(nextMaterial(list, 'owner', today), due);
  assert.equal(nextMaterial(list, 'reviewer', today), review);
  assert.equal(nextMaterial([review, later, item], 'editor', today), item);
  assert.equal(nextMaterial([item, review], 'owner', today), review);
  assert.equal(nextMaterial([{ ...due, deleted_at: today }, { ...item, status: 'published' }], 'owner', today), undefined);
  assert.equal(list[0], item);
});

test('manual adaptation keeps the target binding and rejects stale, linked-scope or non-draft source copies', () => {
  const target = { ...item, id: 'next', revision: 1, body: '', format: 'Carousel' as const };
  const source = adaptationSource(target, item, '3', 'editor');
  assert.equal(source?.body, item.body);
  for (const patch of [{ tenant_id: 'b' }, { project_id: 'two' }, { revision: 4 }, { deleted_at: today },
    { status: 'approved' as const }, { format: target.format }, { id: target.id }]) {
    assert.equal(adaptationSource(target, { ...item, ...patch }, '3', 'owner'), undefined);
  }
  assert.equal(adaptationSource(target, item, '3', 'reviewer'), undefined);
  assert.equal(adaptationSource({ ...target, body: 'new work' }, item, '3', 'editor'), undefined);
  const binding = { tenant: 'a', project: 'one', id: target.id, revision: 1, format: target.format };
  const raw = manualPrompt(binding, target, { voice: 'Brief', audience: 'Readers' });
  const adapted = JSON.parse(enrichPrompt(raw, 'Try contrast', source));
  assert.equal(adapted.input.editorialObservation, 'Try contrast');
  assert.equal(adapted.input.original.body, item.body);
  assert.deepEqual(adapted.outputShape, JSON.parse(raw).outputShape);
  const result = { ...adapted.outputShape, title: 'New', sections: [{ heading: 'Cover', text: 'Example' }] };
  assert.equal(parseManualImport(binding, JSON.stringify(result)).title, 'New');
  assert.throws(() => parseManualImport({ ...binding, id: item.id }, JSON.stringify(result)));
  assert.equal(JSON.parse(enrichPrompt(raw, '')).input.original, undefined);
});

test('editorial preview respects paragraph breaks and daily rates preserve missing values', () => {
  assert.deepEqual(draftSections('First\ncaption\r\n\r\n Second \n\n'), ['First\ncaption', 'Second']);
  assert.equal(perThousand(1, 150), 6.7);
  assert.equal(perThousand(0, 100), 0);
  assert.equal(perThousand(null, 100), null);
  assert.equal(perThousand(undefined, 100), null);
  assert.equal(perThousand(0, 0), null);
});
