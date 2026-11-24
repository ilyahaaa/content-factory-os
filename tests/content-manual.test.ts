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

test('manual ChatGPT prompt uses the format-specific brief and reviewed project reference', () => {
  const draft = { ...entry, format: 'Reels storyboard' as const };
  const prompt = JSON.parse(manualPrompt({ ...binding, format: draft.format }, draft, {
    audience: 'Readers', voice: 'Plain', hook: 'Start with why', cta: 'Reply with examples',
    reviewed_source_url: 'https://evidence.example.test/report',
  }));
  assert.ok(prompt.instructions.some((instruction: string) => instruction.includes('timed shot list')));
  assert.equal(prompt.input.preferredHook, 'Start with why');
  assert.equal(prompt.input.reviewedProjectReference, 'https://evidence.example.test/report');
});

test('manual import records unverified claims and permits only clean candidate HTTPS links', () => {
  const raw = { ...output, unverifiedClaims: ['Estimate needs a date'],
    candidateSources: ['https://evidence.example.test/report'] };
  const imported = parseManualImport(binding, JSON.stringify(raw));
  assert.match(imported.body, /\[Unverified claim\] Estimate needs a date/);
  assert.match(imported.body, /\[Unverified reference\] https:\/\/evidence.example.test\/report/);
  assert.throws(() => parseManualImport(binding, JSON.stringify({
    ...raw, candidateSources: ['https://user:secret@evidence.example.test/report'],
  })));
  const { unverifiedClaims, candidateSources, ...legacy } = raw;
  assert.equal(unverifiedClaims.length + candidateSources.length, 2);
  assert.match(parseManualImport(binding, JSON.stringify({ ...legacy, version: 1 })).body, /New text/);
});
