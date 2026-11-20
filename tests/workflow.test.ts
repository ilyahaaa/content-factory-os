import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCommand, type Action, type DemoState } from '../app/workflow.ts';
import { copy, withPublication } from './fixtures.ts';

const at = '2026-11-22T12:00:00.000Z';
function transition(state: DemoState, action: Action, fields: { note?: string; date?: string } = {}) {
  return applyCommand(state, { type: 'transition', id: copy.id, action, ...fields }, at);
}

test('idea progresses through separate review, approval, schedule and publish actions', () => {
  let state = transition(withPublication('idea'), 'start');
  state = transition(state, 'submit');
  assert.throws(() => transition(state, 'schedule', { date: '2026-11-28' }));
  assert.throws(() => transition(state, 'publish'));
  state = transition(state, 'approve');
  assert.throws(() => transition(state, 'publish'));
  assert.throws(() => transition(state, 'schedule', { date: '2026-02-30' }), /valid publication date/);
  state = transition(state, 'schedule', { date: '2026-11-28' });
  state = transition(state, 'publish');
  assert.equal(state.items[0].status, 'published');
  assert.equal(state.items[0].date, '2026-11-28');
  assert.deepEqual(state.audit.map(event => event.action), ['start', 'submit', 'approve', 'schedule', 'publish']);
  assert.ok(state.audit.every(event => event.at === at));
});

test('status alone never authorizes scheduling or publishing', () => {
  assert.throws(() => transition(withPublication('approved'), 'schedule', { date: '2026-11-28' }), /approval/);
  assert.throws(() => transition(withPublication('scheduled'), 'publish'), /approval/);
});

test('rejecting requires a note and returning to draft requires a new approval', () => {
  let state = transition(withPublication(), 'submit');
  assert.throws(() => transition(state, 'reject', { note: '   ' }), /rejection note/);
  state = transition(state, 'reject', { note: '  Cite the source. ' });
  assert.equal(state.items[0].status, 'draft');
  assert.equal(state.audit.at(-1)?.note, 'Cite the source.');
  state = transition(transition(state, 'submit'), 'approve');
  assert.throws(() => applyCommand(state, { type: 'edit', id: copy.id, copy }), /Return/);
  state = transition(state, 'schedule', { date: '2026-11-28' });
  state = transition(state, 'revise');
  assert.equal(state.items[0].date, '');
  state = transition(state, 'submit');
  assert.throws(() => transition(state, 'schedule', { date: '2026-11-28' }));
});

test('create, edit and delete draft and retain audit records', () => {
  let state = applyCommand({ items: [], completed: [], audit: [] }, { type: 'create', id: copy.id, title: copy.title, status: 'draft', format: 'Threads text' }, at);
  assert.throws(() => transition(state, 'submit'), /draft copy/);
  state = applyCommand(state, { type: 'edit', id: copy.id, copy: { ...copy, format: 'Carousel' } }, at);
  assert.equal(state.items[0].channel, 'Instagram');
  state = applyCommand(state, { type: 'delete', id: copy.id }, at);
  assert.deepEqual(state.items, []);
  assert.deepEqual(state.audit.map(event => event.action), ['create', 'edit', 'delete']);
});
