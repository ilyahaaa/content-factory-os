import { dispatchTopics } from '../production/dispatch.ts';
import { featureFor } from '../production/edition.ts';
import { shootingList } from '../production/reel.ts';
import type { Format, ServerPublication } from './database.ts';
import { comparableReadings, type Measure, type RecordDay } from './month.ts';
import { perThousand } from './editorial.ts';

type Post=Pick<ServerPublication,'id'|'title'|'body'|'format'|'status'|'scheduled_on'|'deleted_at'>;
type Sample={views:number; count:number};
export type Comparison={
  dimension:'topic'|'opening'; value:string; format:Format;
  group:ReturnType<typeof summary>; rest:ReturnType<typeof summary>;
};
export type Trials=Record<Measure,Comparison[]>;
export const measures:Record<Measure,string>={shares:'Пересылки',saves:'Сохранения',follows:'Подписки'};

function summary(rows:Sample[]) {
  const count=rows.reduce((v,r)=>v+r.count,0);
  const views=rows.reduce((v,r)=>v+r.views,0);
  return {posts:rows.length,count,views,rate:perThousand(count,views)??0};
}

// Require the direction to survive removal of any single observation on either side.
// A retest prioritises exploration. It is not a statistical significance test.
function robust(group:Sample[],rest:Sample[]){
  if(group.length<2||rest.length<2)return false;
  const a=summary(group),b=summary(rest);
  if(a.rate<=b.rate||a.count<3)return false;
  return group.every(r=>(a.count-r.count)*b.views>b.count*(a.views-r.views)) &&
    rest.every(r=>a.count*(b.views-r.views)>(b.count-r.count)*a.views);
}

export function studyLabels(post:Pick<Post,'title'|'body'|'format'>,seeds:string[]) {
  const line=post.format==='Reels storyboard'?shootingList(post.body)[0]?.caption:
    post.format==='Carousel'?post.title:post.body.trim().split('\n')[0];
  const opening=!line?.trim()?'':/^[^.!?]*\?/u.test(line)?'question':'statement';
  // Never send historical bodies to the browser or turn an arbitrary title into a prompt.
  const part=post.title.split(' · ').at(-1)?.trim().toLowerCase();
  const topic=featureFor(post.title)?.series ??
    [...seeds,...dispatchTopics].find(s=>s && s.trim().toLowerCase()===part) ?? '';
  return {topic,opening};
}

export function trialsForMonth(day:string,formats:Format[],posts:Post[],metrics:RecordDay[],seeds:string[]):Trials {
  const labels=new Map(posts.map(p=>[p.id,studyLabels(p,seeds)]));
  function rank(metric:Measure) {
    const samples=comparableReadings(day,posts,metrics,metric);
    const trials:Comparison[]=[];
    for(const format of formats){
      for(const dimension of ['topic','opening'] as const) {
        const rows=samples.filter(s=>s.post.format===format&&labels.get(s.post.id)?.[dimension]);
        const values=new Set(rows.map(s=>labels.get(s.post.id)![dimension]));
        for(const value of values) {
          const group=rows.filter(s=>labels.get(s.post.id)![dimension]===value);
          const rest=rows.filter(s=>labels.get(s.post.id)![dimension]!==value);
          if(robust(group,rest))trials.push({dimension,format,value,group:summary(group),rest:summary(rest)});
        }
      }
    }
    return trials.sort((a,b)=>(b.group.rate-b.rest.rate)-(a.group.rate-a.rest.rate)).slice(0,6);
  }
  return {shares:rank('shares'),saves:rank('saves'),follows:rank('follows')};
}

export function retestOpening(topic:string,lang:'ru'|'en',kind:string) {
  const short=topic.trim().slice(0,85);
  if(lang==='ru')return kind==='statement'?'Проверю на практике. Тема — «'+short+'».':'«'+short+'» — что изменится, если поменять одно условие?';
  return kind==='statement'?'I’m putting “'+short+'” to the test.':'“'+short+'” — what changes if we vary one thing?';
}
