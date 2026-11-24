import assert from 'node:assert/strict';
import { test } from 'node:test';
import { manualImportState, manualPrompt, parseManualImport } from '../lib/production/manual.ts';
import type { ServerPublication } from '../lib/stage/database';

const entry = { id: 'draft', title: 'Example', body: 'Original', format: 'Threads text', revision: 7,
  status: 'draft' } satisfies Pick<ServerPublication, 'id' | 'title' | 'body' | 'format' | 'revision' | 'status'>;
const binding = { tenant: 'tenant-a', project: 'project-a', ...entry };
const prompt = JSON.parse(manualPrompt(binding, entry, { audience: 'Readers', voice: 'Plain' }));
const output = { ...prompt.outputShape, title: ' New title ', sections: [{ heading: 'Hook', text: 'New text' }] };

test('manual export and canonical import bind project, format and revision', () => {
  const imported = parseManualImport(binding, JSON.stringify(output));
  assert.equal(imported.title, 'New title');
  assert.match(imported.body, /Manual import.*\n\nHook\nNew text/);
  for (const patch of [{ tenant: 'tenant-b' }, { project: 'project-b' }, { revision: 8 },
    { format: 'Carousel' }, { mode: 'sample' }, { extra: true }, { sections: [] }]) {
    assert.throws(() => parseManualImport(binding, JSON.stringify({ ...output, ...patch })), /Paste plain JSON/);
  }
  assert.equal(manualImportState(binding, entry, imported), 'ready');
  assert.equal(manualImportState(binding, { ...entry, ...imported, revision: 8 }, imported), 'replayed');
  assert.equal(manualImportState(binding, { ...entry, revision: 8 }, imported), 'stale');
  assert.equal(manualImportState(binding, { ...entry, ...imported, revision: 9 }, imported), 'stale');
});
