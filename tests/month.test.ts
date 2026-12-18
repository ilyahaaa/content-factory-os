import {test} from 'node:test';
import assert from 'node:assert/strict';
import { enabledFormats, evidenceForMonth, formatToRetest, importMonth, offsetDate, proposeMonth, validateMonth,
  type Observation, type Insight } from '../lib/stage/month.ts';
const today = '2026-12-13';
const formats = enabledFormats(['threads','instagram']);
const topics: Observation[] = [
  {topic:'Bread',note:'sensitive note',interest:2,approach:'test'},
  {topic:'Travel',note:'',interest:5,approach:'contrast'},
];
const stats: Insight[] = [
  {format:'Reels storyboard',posts:3,rate:12,views:800},
  {format:'Carousel',posts:2,rate:20,views:450},
  {format:'Threads text',posts:10,rate:500,views:20000},
];

test('Planner compares equal calendar ages and ignores missing, duplicate, unpublished and future readings',()=>{
  const publications = ['a','b','c','d','e'].map(id=>({id,format:'Carousel' as const,status:'published' as const,
    scheduled_on: id==='e' ? '2026-12-12':'2026-12-09', deleted_at: id==='d' ? today:null}));
  const records = ['a','a','b','c','d','e','other'].map(publication_id=>({publication_id,
    measured_on:publication_id==='e'?today:'2026-12-10', views:publication_id==='a'?400:publication_id==='c'?99:100,
    shares:publication_id==='a'?5:0, saves:publication_id==='a'?null:0}));
  const e=evidenceForMonth(today,['Carousel'],publications,[
    {publication_id:'a',measured_on:'2026-12-11',views:600,shares:500,saves:300},...records,
  ]);
  assert.deepEqual(e.shares[0],{format:'Carousel',posts:2,views:500,rate:10});
  assert.deepEqual(e.saves[0],{format:'Carousel',posts:1,views:100,rate:0});
  assert.equal(formatToRetest(e.shares),null);
  assert.equal(formatToRetest(stats),'Carousel');
  assert.equal(formatToRetest([{...stats[0],rate:20},stats[1]]),null);
  assert.equal(formatToRetest([{...stats[0],posts:1},stats[1]]),null);
});

test('Four-week trial respects platform settings, preferences, occupied dates and year boundaries',()=>{
  assert.deepEqual(enabledFormats(['threads']),['Threads text']);
  const rows=proposeMonth(today,'en',stats,topics,2,[today]);
  assert.equal(rows.length,8);
  assert.equal(new Set(rows.map(r=>r.day)).size,8);
  assert.equal(rows[0].day,'2026-12-14');
  assert.equal(rows[0].format,'Carousel');
  assert.match(rows[0].title,/Travel/);
  assert.equal(rows.filter(r=>r.format==='Carousel').length,4);
  assert.equal(new Set(rows.filter(r=>r.format==='Carousel').map(r=>r.title.split(' · ')[1])).size,2);
  const sameStyle = proposeMonth(today,'en',stats,topics.map(t=>({...t,approach:'story'})),3,[]);
  assert.notEqual(sameStyle[0].hook.split(' — ')[1],sameStyle[1].hook.split(' — ')[1]);
  assert.equal(new Set(sameStyle.map(r=>r.title)).size,12);
  assert.ok(!JSON.stringify(rows).includes('sensitive note'));
  assert.equal(offsetDate(today,27),'2027-01-09');
  assert.equal(topics[0].topic,'Bread');
  const missing=Array.from({length:7},(_,i)=>offsetDate(today,i));
  const single=proposeMonth(today,'ru',[stats[2]],[topics[0]],3,missing);
  assert.equal(single.length,9);
  assert.equal(new Set(single.map(r=>r.hook)).size,9);
  assert.equal(new Set(single.map(r=>r.title)).size,9);
  assert.ok(single.every(r=>r.format==='Threads text' && /[а-я]/u.test(r.hook)));
  assert.throws(()=>proposeMonth(today,'ru',stats,[],2,[]));
});

test('Manual monthly responses bind to the current request and can only refine copy',()=>{
  const items=proposeMonth(today,'en',stats,topics,1,[]);
  const output={schema:'cfos.month.v1',request:'test',items};
  const read=(answer:unknown)=>importMonth(JSON.stringify(answer),'test',today,formats,items);
  assert.deepEqual(read(output),items);
  for(const overrides of [{day:today.slice(0,8)+'14'},{format:'Threads text'},{title:''},{hook:'x'.repeat(301)},
    {source:'foreign data'},{hook:'\u0000'}]) {
    assert.throws(()=>read({...output,items:[{...items[0],...overrides},...items.slice(1)]}));
  }
  assert.throws(()=>read({...output,request:'previous'}));
  assert.throws(()=>read({...output,items:items.slice(1)}));
  assert.throws(()=>read({...output,tenant:'fake'}));
  assert.throws(()=>validateMonth([items[0],items[0]],today,formats));
  assert.throws(()=>validateMonth([{...items[0],day:offsetDate(today,28)}],today,formats));
  assert.throws(()=>validateMonth(items,today,['Threads text']));
});
