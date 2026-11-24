import assert from 'node:assert/strict';
import test from 'node:test';
import { editorialIdeas } from '../lib/production/ideas.ts';

test('suggests source-led ideas in the project language and on enabled platforms', () => {
  const profile = { language: 'en', theme: 'paper', topic: 'transport', pillars: 'groceries\ntransport',
    monetization: '', platforms: ['threads'] } as const;
  const result = editorialIdeas({ ...profile, platforms: ['threads'] });
  assert.equal(result.length, 2);
  assert.equal(result[0].format, 'Threads');
  assert.match(result[0].title, /verify the figures/);
  assert.match(editorialIdeas({ ...profile, language: 'ru', platforms: ['instagram'] })[0].title, /проверить цифры/);
});
