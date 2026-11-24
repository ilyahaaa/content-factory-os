import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProjectTemplate } from '../lib/stage/project-template.ts';

const document = { version: 1, name: ' Copy ', strategy: {
  audience: 'Readers', voice: 'Plain', hook: '', cta: '', evidenceNotes: '',
} };

test('starter template strips whitespace and rejects tenant data and unsupported fields', () => {
  assert.equal(parseProjectTemplate(JSON.stringify(document)).name, 'Copy');
  for (const invalid of [{ ...document, tenant: 'different' }, { ...document, version: 2 },
    { ...document, strategy: { ...document.strategy, reviewedSourceUrl: 'https://example.test' } }]) {
    assert.throws(() => parseProjectTemplate(JSON.stringify(invalid)), /Paste a version 1 starter template/);
  }
});
