import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plannedFrames, readReelPack, reelDates, storyBody } from '../lib/production/reel-pack.ts';
import { distributeCaption, reelCaptions } from '../lib/production/reel.ts';
import { parseManualImport } from '../lib/production/manual.ts';
import { proposeMonth } from '../lib/stage/month.ts';

const raw=readFileSync(new URL('../lib/production/everyday-reels.json',import.meta.url),'utf8');

test('pack carries only editorial copy, eight complete timelines and bounded cut lengths',()=>{
  const pack=readReelPack(raw,'ru');
  assert.equal(pack.stories.length,8);
  for(const story of pack.stories) {
    const body=storyBody(story,'ru');
    assert.deepEqual(reelCaptions(body),story.shots.map(s=>s[1]));
    assert.deepEqual(plannedFrames(body),story.shots.map(s=>s[2]*24));
  }
  assert.deepEqual(plannedFrames('0–4s\nCaption: Hello\n\nWorld'),[]);
  assert.throws(()=>readReelPack(raw,'en'));
  const two=['Top view','Coffee',3];
  const story={title:'Coffee',shots:[two,two]};
  const good={schema:pack.schema,language:'en',stories:[story]};
  assert.equal(readReelPack(JSON.stringify(good),'en').stories.length,1);
  for(const patch of [{tenant:'A'},{mode:'publish'},{stories:[story,story]},{stories:[{...story,id:'extra'}]},
    ...[[two],[two,...Array(4).fill(['Close','Look',8])],[two,['x','y',0]],[two,['x','z'.repeat(43),3]],[two,['x\nCaption:','ok',3]]]
      .map(shots=>({stories:[{...story,shots}]}))]) {
    assert.throws(()=>readReelPack(JSON.stringify({...good,...patch}),'en'));
  }
  assert.throws(()=>readReelPack(' '.repeat(65000)+raw,'ru'));
});

test('plan dates avoid existing work and span four weeks',()=>{
  const days=reelDates('2026-03-01',8,['2026-03-01','2026-03-04']);
  assert.deepEqual(days.slice(0,3),['2026-03-02','2026-03-05','2026-03-08']);
  assert.equal(days.at(-1),'2026-03-25');
  assert.equal(new Set(days).size,8);
});

test('a calendar hook can be fitted without losing words, moving shot notes or hiding unverified claims',()=>{
  const draft='«Сколько стоит сходить за хлебом» — что можно проверить за день?';
  const lines=reelCaptions(distributeCaption(draft,2)!);
  assert.equal(lines.length,2);
  assert.equal(lines.join(' '),draft);
  assert.ok(lines.every(s=>s.length<=42));
  for (const body of ['one','Shot\nCaption: Bakery','One\n\nTwo','[Unverified claim] One two','a'.repeat(47)+' b']) {
    assert.equal(distributeCaption(body,2),null);
  }
  assert.equal(distributeCaption(draft,11),null);
});

test('placement cues change the proposed opening without copying private notes',()=>{
  const rows=(note:string)=>proposeMonth('2026-02-01','ru',[{format:'Reels storyboard',posts:0,views:0,rate:null}],
    [{topic:'Хлеб',interest:1,approach:'test',note}],2,[]);
  const a=rows('В первом кадре показываем чек 123456'),b=rows('Оставить сумму на финал 123456');
  assert.notDeepEqual(a,b);
  assert.ok(!JSON.stringify([a,b]).includes('123456'));
});

test('ChatGPT cannot import a one-shot or malformed Reel into a multi-shot editor',()=>{
  const binding={tenant:'org',project:'p',id:'r',revision:2,format:'Reels storyboard' as const};
  const section={heading:'0–3s',text:'Pour coffee\nCaption: Morning'};
  const parse=(sections:unknown[])=>parseManualImport(binding,JSON.stringify({tenant:'org',project:'p',publication:'r',
    format:binding.format,revision:2,version:2,mode:'manual',title:'Coffee',unverifiedClaims:[],candidateSources:[],sections}));
  assert.throws(()=>parse([section]));
  assert.throws(()=>parse([section,{...section,text:'No caption'}]));
  assert.throws(()=>parse([section,{...section,text:'Caption: abc\nCaption: def'}]));
  assert.equal(reelCaptions(parse([section,section]).body).length,2);
});
