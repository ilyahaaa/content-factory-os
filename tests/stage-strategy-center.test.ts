import assert from 'node:assert/strict';
import test from 'node:test';
import { compareCompetitors, nextMonitorDate, parseStrategyRows } from '../lib/stage/strategy-center.ts';

test('research import accepts candidates and hypotheses with usable citations', () => {
  const row = { finding: 'Synthetic claim', source: 'https://example.test/source', date: '2026-01-05', status: 'candidate' };
  assert.deepEqual(parseStrategyRows('market', JSON.stringify([row])), [row]);
  for (const patch of [{ status: 'verified' }, { source: 'http://example.test' },
    { source: 'https://reader:secret@example.test' }, { date: '2026-02-31' }, { extra: 'unexpected' }]) {
    assert.throws(() => parseStrategyRows('market', JSON.stringify([{ ...row, ...patch }])));
  }
});

test('market comparison distinguishes changes and refreshes to citations', () => {
  assert.deepEqual(compareCompetitors(
    [{name: 'Archive', date: '2026-01-02'}, {name: 'News', pillars: 'Housing'}, {name: 'New competitor'}],
    [{name: 'archive', date: '2026-01-01'}, {name: 'News', pillars: 'Receipts'}, {name: 'Removed'}],
  ), {
    added: ['New competitor'], removed: ['Removed'],
    changed: [{ name: 'Archive', fields: ['name'] }, { name: 'News', fields: ['pillars'] }],
  });
});

test('monitoring runs weekly and on calendar months', () => {
  assert.equal(nextMonitorDate('2026-01-31', 'weekly'), '2026-02-07');
  assert.equal(nextMonitorDate('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(nextMonitorDate('2024-01-31', 'monthly'), '2024-02-29');
});
