import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reelCaptions } from '../lib/production/reel.ts';
import { experimentProfile, experimentReel, experimentTemplate, parseProjectTemplate } from '../lib/stage/project-template.ts';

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

test('the Russian starter uses the existing template contract and five short editable captions', () => {
  const template = experimentTemplate('  Тест  ');
  assert.equal(template.name,'Тест');
  assert.deepEqual(parseProjectTemplate(JSON.stringify(template)),template);
  assert.throws(()=>experimentTemplate(' '));
  assert.equal(experimentProfile.language,'ru');
  const captions=reelCaptions(experimentReel.body);
  assert.equal(captions.length,5);
  assert.ok(captions.every(c=>c.length && [...c].length<=42));
});
