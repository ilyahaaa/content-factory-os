import assert from 'node:assert/strict';
import test from 'node:test';
import { collect, exchangeItems, movement, newsItems, officialLink, ratesFeed, type News } from '../lib/production/press.ts';
import { issue, readIssue, shortlist, subject } from '../lib/production/dispatch.ts';

const digest=(a:string[])=>'<gesmes:Envelope>'+a.map((n,i)=>'<Cube time="2026-03-0'+(6-i)+'"><Cube currency="USD" rate="'+n+'"/></Cube>').join('')+'</gesmes:Envelope>';
const xml=digest(['1.00005','1.2','1.39','1.3','1.2','1.00000']);
const note:News={kind:'news',date:'2026-03-05',headline:'Ключевая ставка и ипотека',url:'https://www.cbr.ru/press/PR/?file=new.htm'};
const rss='<rss><item><title>'+note.headline+'</title><link>'+note.url+'</link><pubDate>Thu, 05 Mar 2026 12:00:00 +0300</pubDate></item></rss>';
test('reference rates require six complete, unique dates and exact decimal rounding',()=>{
  const [story]=exchangeItems(xml);
  assert.equal(movement(story),1);
  assert.equal(movement(exchangeItems(xml.replace('1.00005','0.99995'))[0]),-1);
  for(const data of [xml.slice(0,-5),xml.replace('03-05','03-06'),xml.replace('1.2','0'),xml.replace('USD','GBP')])
    assert.deepEqual(exchangeItems(data),[]);
});
test('news accepts dated official links only, with bounded feeds and no entity resolution',()=>{
  assert.deepEqual(newsItems(rss,'ru'),[note]);
  for(const value of [rss.replace('https','http'),rss.replace('cbr.ru','cbr.ru.example.org'),
    rss.replace('<title>','<title><img>'),'<!DOCTYPE bogus>'+rss,rss+' '.repeat(350001)])
    assert.deepEqual(newsItems(value,'ru'),[]);
  assert.equal(officialLink('https://abc@www.cbr.ru/press/a','ru'),false);
  assert.equal(officialLink('https://www.cbr.ru/press/a','en'),false);
});
test('fixed outbound requests, deduplication, partial outages and stale feeds',async()=>{
  const calls:string[]=[];
  const request:typeof fetch=async (url,options)=>{
    calls.push(String(url));
    assert.equal(options?.redirect,'error');
    assert.equal(options?.credentials,'omit');
    if(String(url).endsWith('News'))throw Error('offline');
    return new Response(url===ratesFeed?xml:rss+rss);
  };
  const batch=await collect('ru','2026-03-06',request);
  assert.deepEqual(batch.missing,['news']);
  assert.deepEqual(calls,['https://www.cbr.ru/rss/RssPress','https://www.cbr.ru/rss/RssNews',ratesFeed]);
  assert.equal(batch.items.length,2);
  assert.equal((await collect('ru','2026-05-01',request)).items.length,0);
  assert.equal((await collect('ru','2026-03-04',request)).items.length,0);
  assert.equal((await collect('en','2026-03-06',async()=>new Response('x'.repeat(350001)))).items.length,0);
});
test('project interests influence selection, editions retain the exact fixings and sources',()=>{
  const items=[...exchangeItems(xml),note];
  assert.equal(subject({...note,headline:'Платежный баланс страны'},'ru'),'Финансовые новости');
  assert.equal(shortlist(items,'ru',[],'Обмен валют')[0].source.kind,'rate');
  assert.equal(shortlist(items,'ru',['ипотека'])[0].source.kind,'news');
  for(const source of items){
    for(const opening of ['question','statement'] as const){
      const result=issue(source,'ru',opening);
      assert.equal(result.board.scenes.length,6);
      assert.deepEqual(readIssue(result.title,result.body,'ru'),{source,opening});
      assert.equal(readIssue(result.title,result.body.replace('https','http'),'ru'),null);
      assert.equal(readIssue(result.title,result.body.replace('2026','2025'),'ru'),null);
      assert.equal(readIssue(result.title,result.body+'!','ru'),null);
    }
  }
  assert.match(issue(items[0],'en','question').body,/What can a euro buy/);
});
