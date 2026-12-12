import assert from 'node:assert/strict';
import { test } from 'node:test';
import { metricRecommendation, parseDailyMetrics } from '../lib/stage/metrics.ts';

const row = { date: '2026-11-24', views: 120, reactions: 12, comments: 2, shares: 1 };

test('metrics import rejects invalid fields and produces a bounded recommendation', () => {
  const latest = parseDailyMetrics(JSON.stringify(row));
  assert.equal(latest.measured_on, row.date);
  assert.match(metricRecommendation([latest]), /Пока рано/);
  assert.match(metricRecommendation([{ ...latest, reactions: 0 }, latest]), /стало меньше/);
  assert.match(metricRecommendation([latest, { ...latest, reactions: 0 }]), /стало больше/);
  assert.match(metricRecommendation([latest, latest]), /почти не изменилась/);
  for (const invalid of [{ ...row, views: -1 }, { ...row, shares: 300 }, { ...row, comments: 1.5 },
    { ...row, date: '2026-02-30' }, { ...row, project: 'other' }]) {
    assert.throws(() => parseDailyMetrics(JSON.stringify(invalid)), /Paste daily metrics JSON/);
  }
});

test('extended metrics preserve reported zeros and reject incomplete aggregates', () => {
  const extended = { ...row, reach: 115, saves: 1, clicks: 0, follows: 0 };
  const parsed = parseDailyMetrics(JSON.stringify(extended));
  assert.equal(parsed.clicks, 0);
  assert.match(metricRecommendation([parsed, parsed]), /одно конкретное действие/);
  assert.throws(() => parseDailyMetrics(JSON.stringify({ ...row, reach: 100 })), /Paste daily metrics/);
});
