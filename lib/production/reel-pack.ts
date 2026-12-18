import { offsetDate } from '../stage/month.ts';
import { quickReel, maxShot, maxFrames, fps, shootingList } from './reel.ts';

export const packetLimit = 64000;
type ShotPlan = [direction:string, caption:string, seconds:number];
export type Story = {title:string; shots:ShotPlan[]};
export type ReelPack = {schema:'astra.reels.v1'; language:'en'|'ru'; stories:Story[]};

// Portable editorial copy only. Project, approval, role, dates and IDs never come from the file.
export function readReelPack(raw: string, language:'en'|'ru'): ReelPack {
  const invalid = new Error('Проверьте файл сценариев Astra. Для каждого ролика нужны 2–10 кадров общей длиной до 30 секунд.');
  if (typeof raw !== 'string' || raw.length > packetLimit || new TextEncoder().encode(raw).length > packetLimit) throw invalid;
  let pack;
  try { pack = JSON.parse(raw); } catch { throw invalid; }
  if (!pack || pack.schema!=='astra.reels.v1' || Object.keys(pack).length!==3 ||
    !Array.isArray(pack.stories) || !pack.stories.length || pack.stories.length>12) throw invalid;
  if (pack.language!==language) throw new Error('Язык файла и язык публикаций в настройках проекта должны совпадать.');
  const field = (value:unknown,max:number) => {
    if (typeof value !== 'string' || !value.trim() || value.length>max || /[\p{Cc}\u2028\u2029]/u.test(value) ||
      /^(?:Caption|Титр):|^\[Unverified |^Manual import ·/iu.test(value.trim())) throw invalid;
    return value.trim();
  };
  const names = new Set<string>();
  const stories = pack.stories.map((story:Story)=>{
    if (!story || Object.keys(story).length!==2 || !Array.isArray(story.shots) || story.shots.length>10) throw invalid;
    const title = field(story.title,160);
    if (names.has(title.toLowerCase())) throw invalid;
    names.add(title.toLowerCase());
    let seconds=0;
    const shots = story.shots.map((shot):ShotPlan=>{
      if (!Array.isArray(shot) || shot.length!==3 || !Number.isInteger(shot[2]) || shot[2]<1 || shot[2]*fps>maxShot) throw invalid;
      seconds+=shot[2];
      return [field(shot[0],250),field(shot[1],84),shot[2]];
    });
    if (seconds*fps>maxFrames) throw invalid;
    quickReel(title,shots.map(s=>s[1]).join('\n'));
    return {title,shots};
  });
  return {schema:'astra.reels.v1',language,stories};
}

export function storyBody(story:Story,language:ReelPack['language']) {
  return story.shots.map(([direction,caption,seconds])=>language==='ru' ?
    seconds+' с · '+direction+'\nТитр: '+caption : seconds+' s · '+direction+'\nCaption: '+caption).join('\n\n');
}

// Use the cut lengths only for explicitly timed directions, and never extend a short clip.
export function plannedFrames(body:string) {
  const frames = shootingList(body).map(({direction})=>{
    const time=direction.match(/^([1-8]) [сs] · /u);
    return time ? Number(time[1])*fps : 0;
  });
  return frames.every(n=>n>0) && frames.reduce((sum,n)=>sum+n,0)<=maxFrames ? frames : [];
}

export function reelDates(start:string, count:number, occupied:string[]) {
  const days = new Set(occupied);
  const cadence = Math.max(1,Math.ceil(count/4));
  const dates = Array.from({length:count},(_,i)=>{
    const target = Math.floor(i*7/cadence);
    for(let delta=0;delta<28;delta++) {
      const day=offsetDate(start,(target+delta)%28);
      if(!days.has(day)){ days.add(day);return day; }
    }
    return '';
  });
  return dates.sort();
}
