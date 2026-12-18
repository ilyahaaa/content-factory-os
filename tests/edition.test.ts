import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { choiceKey, featureFor, initial, prepareStory, readChoices, savedCover, styles } from '../lib/production/edition.ts';
import { plannedFrames, readReelPack, storyBody } from '../lib/production/reel-pack.ts';
import { reelCaptions, replaceCaption } from '../lib/production/reel.ts';

const packet=readReelPack(readFileSync(new URL('../lib/production/everyday-reels.json',import.meta.url),'utf8'),'ru');

test('each of 8 scripts supports 3 distinct hooks and 3 independent layouts without disturbing the shoot',()=>{
  const keys=new Set();
  for(const s of packet.stories) {
    const meta=featureFor(s.title)!;
    keys.add(meta.id);
    const original=storyBody(s,'ru');
    const variants=[s.shots[0][1],...meta.alternatives];
    assert.equal(new Set(variants).size,3);
    variants.forEach((hook,i)=>styles.forEach((_,style)=>{
      const story=prepareStory(s,{hook:i,style});
      const result=readReelPack(JSON.stringify({...packet,stories:[story]}),'ru').stories[0];
      const body=storyBody(result,'ru');
      assert.deepEqual(plannedFrames(body),plannedFrames(original));
      assert.deepEqual(reelCaptions(body),[hook,...reelCaptions(original).slice(1)]);
      assert.deepEqual(savedCover({title:s.title,format:'Reels storyboard',body}),{title:s.title,style,hook});
      assert.equal(storyBody(s,'ru'),original);
    }));
  }
  assert.equal(keys.size,8);
});

test('preview is derived from the versioned caption and requires an explicit layout note',()=>{
  const s=packet.stories[0];
  const format='Reels storyboard';
  const base={title:s.title,format,body:storyBody(s,'ru')};
  assert.equal(savedCover(base),null);
  const body=storyBody(prepareStory(s,initial),'ru');
  const next=replaceCaption(body,0,'А я шёл за хлебом.','ru')!;
  assert.equal(savedCover({...base,body:next})?.hook,'А я шёл за хлебом.');
  assert.equal(savedCover({...base,body:next,format:'Carousel'}),null);
  assert.equal(savedCover({...base,body:next,title:'constructor'}),null);
  assert.equal(featureFor('__proto__'),undefined);
});

test('feedback is scoped to a reader and project and only allows bounded local decisions',()=>{
  assert.equal(new Set([choiceKey('a','b','c'),choiceKey('b','b','c'),choiceKey('a','d','c'),choiceKey('a','b','d')]).size,4);
  const saved=readChoices(JSON.stringify({bread:{hook:2,style:1,reason:'Уже было',raw:'private'},
    cafe:{hook:1,style:5},take:{hook:0,style:2,reason:'private'},other:{hook:0,style:0}}));
  assert.deepEqual(saved.bread,{hook:2,style:1,reason:'Уже было'});
  assert.equal(saved.cafe,undefined);
  assert.equal(saved.other,undefined);
  assert.doesNotMatch(JSON.stringify(saved),/private/);
  for(const value of [null,'null','{',' '.repeat(4100)]) assert.deepEqual(readChoices(value),{});
});
