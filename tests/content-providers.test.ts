import assert from 'node:assert/strict';
import { test } from 'node:test';
import { manualProvider } from '../lib/production/manual.ts';
import { sampleProvider } from '../lib/production/runner.ts';

test('runner accepts only its free offline provider and never falls back from an unknown name', () => {
  assert.equal(sampleProvider().id, 'sample');
  assert.equal(manualProvider.execution, 'operator');
  for (const requested of ['', 'gemini', 'manual-chatgpt', 'paid']) {
    assert.throws(() => sampleProvider(requested), /zero-cost policy/);
  }
});
