import { validDate } from '../../app/workflow.ts';

export const ratesFeed='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml';
const feeds={
  press:'https://www.cbr.ru/rss/RssPress',
  news:'https://www.cbr.ru/rss/RssNews',
  euro:'https://www.ecb.europa.eu/rss/press.html',
  rates:ratesFeed,
};
export type Feed=keyof typeof feeds;
export type News={kind:'news'; date:string; url:string; headline:string};
export type Rate={kind:'rate'; unit:string; points:{date:string; quote:string}[]};
export type Source=News|Rate;
export type Language='ru'|'en';
const units=['USD','GBP','CHF','JPY','CNY','TRY','PLN','CAD','AUD','INR'];
const maximum=350000;

export function officialLink(raw:string,language:Language) {
  try {
    const link=new URL(raw);
    const origin=language==='ru'?'https://www.cbr.ru':'https://www.ecb.europa.eu';
    return raw.length<=400 && !/[\s\\<>@!]/u.test(raw) && link.origin===origin &&
      !link.username && !link.password && (language==='ru'?/^\/(?:press|statistics|analytics|about_br|fintech|protection_rights|investor_protection|banking_sector)\//u:/^\/{1,2}press\//u).test(link.pathname);
  } catch {return false;}
}
const clean=(s:string)=>s.replace(/&(?:quot|apos|amp|nbsp|#39);/gu,x=>({
  '&quot;':'"','&apos;':"'",'&amp;':'&','&nbsp;':' ','&#39;':"'",
})[x]!).replace(/\s+/gu,' ').trim();
const safe=(xml:string)=>xml.length<=maximum && !/<!DOCTYPE|<!ENTITY/iu.test(xml);
export function newsItems(xml:string,language:Language):News[]{
  if(!safe(xml))return [];
  const rows:News[]=[];
  for(const [,item] of xml.split('</item>').slice(0,-1).map(s=>s.split('<item>'))){
    if(!item)continue;
    const url=clean(item.match(/<link>([^<>]+)<\/link>/u)?.[1]??'');
    const headline=clean(item.match(/<title>([^<>]+)<\/title>/u)?.[1]??'');
    const time=Date.parse(item.match(/<pubDate>([^<>]+)<\/pubDate>/u)?.[1]??'');
    if(!officialLink(url,language)||!Number.isFinite(time)||headline.length<12||headline.length>128||
      /[\p{C}<>]|&(?:#|\w+;)|\S{27}/u.test(headline))continue;
    rows.push({kind:'news',date:new Date(time).toISOString().slice(0,10),headline,url});
  }
  return rows;
}

// Preserve each decimal as supplied. Six observations cover five fixing intervals.
export function validRate(source:Rate){
  return units.includes(source.unit)&&source.points.length===6&&source.points.every(({date,quote},i)=>
    validDate(date)&&typeof quote==='string'&&/^\d{1,5}(?:\.\d{1,6})?$/u.test(quote)&&Number(quote)>0&&(!i||date>source.points[i-1].date));
}
const scale=(x:string)=>BigInt(x.split('.')[0]+(x.split('.')[1]??'').padEnd(6,'0'));
export function movement(source:Rate){
  const first=scale(source.points[0].quote),last=scale(source.points[5].quote);
  const delta=last-first,abs=delta<BigInt(0)?-delta:delta;
  // Signed basis points rounded half away from zero.
  return Math.sign(Number(delta))*Number((abs*BigInt(10000)+first/BigInt(2))/first);
}
export function exchangeItems(xml:string):Rate[]{
  if(!safe(xml)||!xml.includes('</gesmes:Envelope>'))return [];
  const rows=[...xml.matchAll(/<Cube\s+time=(["'])([\d-]+)\1\s*>([\s\S]*?)<\/Cube>/gu)].slice(0,6).reverse();
  return units.map((unit):Rate=>({
    kind:'rate',unit,points:rows.map(([, ,date,quotes])=>{
      const matches=[...quotes.matchAll(/<Cube\s+currency=["']([A-Z]+)["']\s+rate=["']([\d.]+)["']\s*\/>/gu)]
        .filter(m=>m[1]===unit);
      return {date,quote:matches.length===1?matches[0][2]:''};
    }),
  })).filter(validRate).sort((a,b)=>Math.abs(movement(b))-Math.abs(movement(a)));
}

async function download(feed:Feed,request:typeof fetch){
  const response=await request(feeds[feed],{redirect:'error',credentials:'omit',
    signal:AbortSignal.timeout(7000),cache:'no-store'});
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>maximum)throw Error();
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,xml='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>maximum)throw Error();
      xml+=decoder.decode(value,{stream:true});
    }
    return xml+decoder.decode();
  }finally{await reader.cancel().catch(()=>undefined);}
}

export async function collect(language:Language,today:string,request:typeof fetch=fetch){
  const keys:Feed[]=language==='ru'?['press','news','rates']:['euro','rates'];
  const results=await Promise.allSettled(keys.map(async key=>{
    const xml=await download(key,request);
    return key==='rates'?exchangeItems(xml):newsItems(xml,language);
  }));
  const items:Source[]=[],missing:Feed[]=[],seen=new Set<string>();
  results.forEach((result,i)=>{
    const rows=result.status==='fulfilled'?result.value:[];
    const current=rows.filter(s=>{
      const date=s.kind==='news'?s.date:s.points[5].date;
      return date<=today&&Date.parse(today)-Date.parse(date)<=(s.kind==='news'?30:7)*86400000;
    });
    if(!current.length)missing.push(keys[i]);
    for(const entry of current){
      if(entry.kind==='news'){
        if(seen.has(entry.url)||seen.has(entry.headline))continue;
        seen.add(entry.url);seen.add(entry.headline);
      }
      items.push(entry);
    }
  });
  return {items,missing};
}
