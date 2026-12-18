import { emptyBoard, emptyScene, type Scene } from './multimedia.ts';
import { movement, officialLink, ratesFeed, validRate, type Source, type Language } from './press.ts';
import { validDate } from '../../app/workflow.ts';

type Angle={name:string; pattern:RegExp; question:string; statement:string; steps:[string,string,string]; end:string};
const russian:Angle[]=[
  {name:'Безопасность',pattern:/мошен|хищен|злоумышлен|обман|кибер/iu,question:'Вам звонят из банка?',statement:'Я бы перезвонил сам.',
    steps:['Вы положили трубку. Кому перезвоните, чтобы проверить звонок?',
      'Я открою приложение сам. Ссылка от собеседника останется синей.',
      'Если просят код или перевод, прекращу разговор и сам свяжусь с банком.'],end:'Какую фразу вы слышали в таком звонке?'},
  {name:'Проценты',pattern:/ключев[а-я]* ставк|ставк[а-я]* по (?:ипотечн|жилищн)|ипотек/iu,question:'Платёж изменится?',statement:'Сначала открою договор.',
    steps:['Мозг уже пересчитал ипотеку. Осталось проверить, чью ставку я прочитал.',
      'Открою договор. Ставка по ипотеке фиксированная или переменная?',
      'Если переменная, от чего она зависит? И когда следующий пересмотр?'],end:'Вы помните свою ставку наизусть или тоже полезли за договором?'},
  {name:'Покупки',pattern:/инфляц|потребительск[а-я]* цен|рост цен/iu,question:'А моя корзина?',statement:'Мой чек живёт своей жизнью.',
    steps:['Вспомните свою последнюю покупку. Тот же товар в той же упаковке?',
      'Сверим цену за килограмм. Пачка могла стать легче, а ценник остаться прежним.',
      'Проверим скидку и дату. Даже точное сравнение двух чеков описывает только наш случай.'],end:'Цену какого товара вы помните наизусть?'},
  {name:'Переводы',pattern:/денежн[а-я]* перевод|перевод[а-я]* средств|банковск[а-я]* карт|плат[её]жн[а-я]* карт|плат[её]ж[ие] (?:по|за)/iu,question:'Кто платит за перевод?',statement:'До кнопки оплаты один шаг.',
    steps:['Представьте перевод другу. На каком экране вы увидите комиссию?',
      'Посмотрите, сколько спишется и сколько получит друг. До подтверждения.',
      'Повторите расчёт другим способом. Сравните лимиты и срок зачисления.'],end:'Как обычно делите счёт в кафе?'},
];
const generic:Record<Language,Angle>={
  ru:{name:'Финансовые новости',pattern:/./u,question:'Что изменится для меня?',statement:'Проверяю громкий заголовок.',
    steps:['На минуту представьте, что новость касается ваших денег. Какое решение вы бы изменили?',
      'Откройте первоисточник. На кого распространяется сообщение и за какой период?',
      'Сверьте дату сообщения с датой действия условий. Где это записано в вашем случае?'],end:'Какое условие вы бы проверили?'},
  en:{name:'Money news',pattern:/./u,question:'Does it affect my wallet?',statement:'Time for the fine print.',
    steps:['Think about one money decision you might change after seeing this headline.',
      'Open the original notice. Who is covered and which period does it describe?',
      'Check the date against the terms of your account before acting on the headline.'],end:'Which detail would you check first?'},
};
const category=(title:string,language:Language)=>(language==='ru'&&russian.find(a=>a.pattern.test(title)))||generic[language];
const exchange=(language:Language)=>language==='ru'?'Обмен валют':'Exchange rates';
export const byline=(s:Source,lang:Language)=>s.kind==='rate'?'ECB':lang==='ru'?'Банк России':'ECB';
export const sourceDate=(s:Source)=>s.kind==='rate'?s.points[5].date:s.date;
export const sourceUrl=(s:Source)=>s.kind==='rate'?ratesFeed:s.url;
export const subject=(s:Source,lang:Language)=>s.kind==='rate'?exchange(lang):category(s.headline,lang).name;
export const sourceTitle=(s:Source)=>s.kind==='news'?s.headline:'EUR / '+s.unit+'   '+(movement(s)/100).toFixed(2)+'%';
export const dispatchTopics=[...russian.map(r=>r.name),generic.ru.name,generic.en.name,exchange('en'),exchange('ru')];

export function shortlist(items:Source[],lang:Language,pillars:string[],topic?:string){
  const words=(s:string)=>s.toLowerCase().match(/[\p{L}]{4,}/gu)?.map(w=>w.slice(0,5))??[];
  const topics=new Set(pillars.flatMap(words));
  const ranked=items.map(source=>{
    const tag=subject(source,lang);
    const matches=words(tag+' '+sourceTitle(source)).filter(w=>topics.has(w)).length;
    const related=!!topic&&(tag===topic||words(topic).some(w=>words(sourceTitle(source)).includes(w)));
    const main=source.kind==='rate'?2:tag!==generic[lang].name?3:0;
    return {source,related,matches,score:(related?20:0)+Math.min(matches,3)*2+main};
  }).sort((a,b)=>b.score-a.score||sourceDate(b.source).localeCompare(sourceDate(a.source)));
  const seen=new Set<string>(),chosen:typeof ranked=[];
  for(const entry of ranked){
    const s=entry.source,tag=subject(s,lang);
    if(!seen.has(tag)){chosen.push(entry);seen.add(tag);}
  }
  const ids=new Set<string>();
  return chosen.concat(ranked.filter(r=>!chosen.includes(r))).filter(({source:s})=>{
    const id=s.kind==='news'?subject(s,lang)+s.date:s.unit;
    if(ids.has(id))return false;
    ids.add(id);return true;
  }).slice(0,10);
}

type Copy=[string,string][];
export type Opening='question'|'statement';
export function issue(s:Source,lang:Language,opening:Opening){
  const ru=lang==='ru',question=opening==='question';
  let copy:Copy;
  const stamp=byline(s,lang)+' · '+sourceDate(s);
  if(s.kind==='news'){
    const a=category(s.headline,lang);
    copy=ru?[
      [a[opening],a.steps[0]],['В ленте ЦБ',s.headline],
      ['Первая проверка',a.steps[1]],['Вторая проверка',a.steps[2]],
      a.name==='Проценты'?['Два разных числа','Ключевую ставку ищу у ЦБ. Свой платёж — в графике банка.']:['Мой фильтр','Что прямо сказано в новости, а что я успел додумать сам?'],
      [a.name==='Проценты'?'А у вас?':'Ваша очередь',a.end],
    ]:[
      [a[opening],a.steps[0]],['From the ECB',s.headline],
      ['First check',a.steps[1]],['Second check',a.steps[2]],
      ['My filter','Which part is in the notice and which part did I assume?'],['Your turn',a.end],
    ];
  }else{
    const first=s.points[0],last=s.points[5],unit=s.unit;
    const delta=movement(s),pct=(delta>0?'+':'')+(delta/100).toFixed(2)+'%';
    const rate=(value:string)=>'1 EUR = '+value+' '+unit;
    copy=ru?[
      [question?'Что купит евро?':'Евро под лупой','Сравним курс к '+unit+' за шесть дат. Без прогнозов и гадания на чеках.'],
      [rate(first.quote),'Начало отсчёта по данным ЕЦБ за '+first.date+'.'],
      [rate(last.quote),'Последняя точка в этой выборке — '+last.date+'.'],
      [pct,'Изменение количества '+unit+' за евро от первой даты до последней.'],
      ['А в обменнике?','Курс ЕЦБ справочный. Сравните сумму к выдаче с учётом комиссии.'],
      ['Мелкий шрифт','А вы смотрите на курс или сразу спрашиваете, сколько получите на руки?'],
    ]:[
      [question?'What can a euro buy?':'One euro, six dates','Checking the euro against '+unit+' over six ECB observations.'],
      [rate(first.quote),'Starting point on '+first.date+'.'],
      [rate(last.quote),'Last observation in this sample on '+last.date+'.'],
      [pct,'Change in '+unit+' per euro from the first fixing to the last.'],
      ['At the counter','The ECB rate is a reference. Compare what you would receive after fees.'],
      ['Small print','Do you check the rate or ask how much you will actually take home?'],
    ];
  }
  const title=copy[0][0]+' '+(s.kind==='rate'?s.unit+' ':'')+sourceDate(s)+' · '+subject(s,lang);
  const roles:Scene['role'][]=['Hook','Evidence','Context','Story','Reflection','CTA'];
  const layouts:Scene['layout'][]=['fullscreen','editorial-light','editorial-dark','video-first','reflection','fullscreen'];
  const board=emptyBoard();
  board.scenes=copy.map(([heading,body],i)=>({...emptyScene('press-'+i),role:roles[i],layout:layouts[i],
    title:heading,body,shade:.88,duration:4,source:sourceUrl(s)}));
  const credit=stamp+'\n'+sourceUrl(s)+(s.kind==='rate'?'\n'+s.unit+' / EUR · '+s.points.map(p=>p.date+' = '+p.quote).join(' · '):'');
  return {title,body:copy.map(row=>row.join('\n')).join('\n\n')+'\n\n'+credit,board,credit};
}

// Rebuild a preview only for an exact copy of our dated edition. A local match never grants approval.
export function readIssue(title:string,body:string,lang:Language) {
  const parts=body.split('\n\n');
  if(parts.length!==7)return null;
  const [stamp,url,series]=parts[6].split('\n');
  const date=stamp.split(' · ')[1];
  if(!date||!validDate(date))return null;
  let source:Source;
  if(series&&url===ratesFeed){
    const [pair,...entries]=series.split(' · ');
    source={kind:'rate',unit:pair.split(' / ')[0],points:entries.map(e=>{
      const [date,quote]=e.split(' = ');
      return {date,quote};
    })};
    if(!validRate(source))return null;
  }else{
    if(!url||!officialLink(url,lang))return null;
    const headline=parts[1].split('\n')[1];
    if(!headline||headline.length>128||/[\p{C}<>]/u.test(headline))return null;
    source={kind:'news',date,url,headline};
  }
  for(const opening of ['question','statement'] as const){
    const edition=issue(source,lang,opening);
    if(title===edition.title&&body===edition.body)return {source,opening};
  }
  return null;
}
