import test from 'node:test';
import assert from 'node:assert/strict';
import { studyLabels, trialsForMonth, retestOpening } from '../lib/stage/insights.ts';
import { evidenceForMonth, type RecordDay } from '../lib/stage/month.ts';

const today='2026-03-01';
const posts=[0,1,2,3].map(i=>({id:'id'+i,scheduled_on:'2026-02-24',deleted_at:null,status:'published' as const,
  format:'Reels storyboard' as const,title:'Пример · '+(i<2?'Кофе':'Книга'),
  body:'Секретные заметки.\nТитр: '+(i<2?'Почему так?':'Сравним.')} ));
const metrics:RecordDay[]=posts.map((p,i)=>({publication_id:p.id,measured_on:'2026-02-25',shares:i<2?5:1,views:200,
  follows:i<2?0:3,saves:i===0?null:i<2?6:1}));
const rank=(rows:RecordDay[])=>trialsForMonth(today,['Reels storyboard'],posts,rows,['Кофе','Книга']);

test('topics and openings use a within-format comparison and preserve missing metrics',()=>{
  const results=rank(metrics);
  assert.deepEqual(results.shares.map(r=>r.value),['Кофе','question']);
  assert.deepEqual(results.shares[0].group,{posts:2,views:400,count:10,rate:25});
  assert.equal(results.shares[0].rest.rate,5);
  assert.equal(results.saves.length,0);
  assert.equal(results.follows[0].value,'Книга');
  assert.equal(results.follows[0].rest.rate,0);
  assert.ok(!JSON.stringify(results).includes('Секрет'));
  assert.equal(evidenceForMonth(today,['Reels storyboard'],posts,metrics).follows[0].posts,4);
});

test('one viral clip, repeats, unknown subjects and noncomparable readings cannot win',()=>{
  assert.equal(rank([{...metrics[0],shares:0},{...metrics[1],shares:80},...metrics.slice(2)]).shares.length,0);
  for(const sample of [{...metrics[1],views:99},metrics[0],{...metrics[1],measured_on:today},{...metrics[1],publication_id:'other'}])
    assert.equal(rank([metrics[0],sample,...metrics.slice(2)]).shares.length,0);
  assert.equal(studyLabels(posts[0],[]).topic,'');
  assert.equal(studyLabels({...posts[0],title:'Я же только за хлебом'},[]).topic,'Деньги решают');
  assert.match(retestOpening('Bread','en','question'),/\?$/);
  assert.doesNotMatch(retestOpening('Хлеб','ru','statement'),/\?/);
});
