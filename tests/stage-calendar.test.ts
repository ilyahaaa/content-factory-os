import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorialWeek } from '../lib/stage/calendar.ts';

test('editorial week switches on Monday in the project timezone', () => {
  const instant = new Date('2026-11-22T22:00:00Z');
  assert.deepEqual(editorialWeek('UTC', instant), { from: '2026-11-16', until: '2026-11-23' });
  assert.deepEqual(editorialWeek('Europe/Moscow', instant), { from: '2026-11-23', until: '2026-11-30' });
  assert.deepEqual(editorialWeek('Europe/Moscow', instant, 4), { from: '2026-11-23', until: '2026-12-21' });
});
