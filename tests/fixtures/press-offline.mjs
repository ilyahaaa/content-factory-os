// Local Next test process only. Keep the synthetic journey independent of the public network.
const original=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const url=typeof input==='string'?input:input.url??String(input);
  const now=new Date(Date.now()-86400000).toUTCString();
  if(url==='https://www.cbr.ru/rss/RssPress'){
    return new Response('<rss><item><title>Ключевая ставка и ипотека в учебном примере</title>'+
      '<link>https://www.cbr.ru/press/synthetic-example</link><pubDate>'+now+'</pubDate></item></rss>');
  }
  if(url==='https://www.cbr.ru/rss/RssNews'||url==='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml'){
    return new Response('',{status:503});
  }
  return original(input,init);
};
