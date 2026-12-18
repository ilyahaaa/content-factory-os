import { validDate } from '../../app/workflow.ts';
import type { EditorialProfile, Format, ServerPublication } from './database.ts';
import { perThousand } from './editorial.ts';

export type Measure = 'shares' | 'saves' | 'follows';
export type Observation = { topic: string; note: string; interest: number; approach: 'story' | 'test' | 'contrast' };
export type PlanItem = { day: string; format: Format; title: string; hook: string };
export type Insight = { format: Format; posts: number; views: number; rate: number | null };
export type RecordDay = { publication_id: string; measured_on: string; views: number; shares: number; saves?: number | null; follows?:number|null };
export type Evidence = Record<Measure, Insight[]>;

export function offsetDate(day: string, days: number) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0,10);
}

export function enabledFormats(platforms: EditorialProfile['platforms']) {
  const choices: Format[] = [];
  if (platforms.includes('instagram')) choices.push('Reels storyboard','Carousel');
  if (platforms.includes('threads')) choices.push('Threads text');
  return choices;
}

// Compare one complete calendar day per publication, not lifetime totals of different ages.
type Publication = Pick<ServerPublication,'id'|'status'|'format'|'scheduled_on'|'deleted_at'>;
export function comparableReadings<T extends Publication>(today:string, publications:T[], metrics:RecordDay[], metric:Measure) {
  const posts=new Map(publications.filter(p=>p.status==='published'&&!p.deleted_at&&p.scheduled_on).map(p=>[p.id,p]));
  const from=offsetDate(today,-28);
  const seen=new Set<string>();
  const samples:{post:T; views:number; count:number}[]=[];
  for(const row of metrics) {
    const post=posts.get(row.publication_id);
    const count=row[metric];
    if (!post?.scheduled_on || seen.has(post.id) || row.measured_on<from || row.measured_on>=today ||
        offsetDate(post.scheduled_on,1)!==row.measured_on || count==null || !Number.isSafeInteger(count) ||
        count<0 || !Number.isSafeInteger(row.views) || row.views<100) continue;
    seen.add(post.id);
    samples.push({post,views:row.views,count});
  }
  return samples;
}

export function evidenceForMonth(today:string, formats:Format[], publications:Publication[], metrics:RecordDay[]):Evidence {
  function summary(measure:Measure) {
    const sample=comparableReadings(today,publications,metrics,measure);
    return formats.map(format=>{
      const rows=sample.filter(s=>s.post.format===format);
      const views=rows.reduce((n,r)=>n+r.views,0);
      const count=rows.reduce((n,r)=>n+r.count,0);
      return {format,posts:rows.length,views,rate:perThousand(count,views)};
    });
  }
  return {shares:summary('shares'),saves:summary('saves'),follows:summary('follows')};
}

export function formatToRetest(stats: Insight[]) {
  const instagram = stats.filter(row => row.format !== 'Threads text' && row.rate !== null && row.posts >= 2);
  if (instagram.length !== 2 || instagram[0].rate === instagram[1].rate) return null;
  return instagram.sort((a,b) => b.rate! - a.rate!)[0].format;
}

// Extract only the placement cue. Never copy free-form private notes into an idea.
function revealCue(note:string, language:'ru'|'en') {
  const end=/в финал|на финал|в конце|в последнем кадре|at the end|last (?:frame|shot)|reveal last/iu.test(note);
  const start=/в первом кадре|с первого кадра|в начале|first (?:frame|shot)|up front/iu.test(note);
  if (end===start) return '';
  if (language==='ru') return end?'Разгадка в конце. ':'Сначала результат. ';
  return end?'Reveal at the end. ':'Result first. ';
}

const angles = {
  ru: {
    story: ['С чего всё началось?', 'Как выглядит обычный день?', 'Какая мелочь меняет всё?', 'Что стоит повторить?'],
    test: ['Что можно проверить за день?', 'Как повторить проверку?', 'Где можно ошибиться?', 'Как проверить результат через неделю?'],
    contrast: ['Чем отличаются два подхода?', 'Что меняется, если поменять одно условие?', 'Какая разница заметна сразу?', 'Когда стоит выбрать другой путь?'],
  },
  en: {
    story: ['How did it start?', 'What does an ordinary day look like?', 'Which small detail matters most?', 'What would you do again?'],
    test: ['What can we check in a day?', 'How could you repeat the test?', 'What could skew the result?', 'How can we check again in a week?'],
    contrast: ['How do the two options differ?', 'What changes if we switch one thing?', 'Which difference can you see right away?', 'When would you choose the other option?'],
  },
};

export function proposeMonth(today: string, language: EditorialProfile['language'], stats: Insight[],
  observations: Observation[], cadence: number, occupied: string[]) {
  const topics = observations.filter(item => item.topic.trim()).sort((a,b) => b.interest - a.interest);
  if (!topics.length) throw new Error('Укажите хотя бы одну тему.');
  if (!stats.length || ![1,2,3].includes(cadence)) throw new Error('Проверьте площадки и частоту.');
  const priority = formatToRetest(stats);
  const formats = stats.map(item => item.format);
  // Reserve a repeat for the stronger Instagram signal. Keep the other formats in rotation.
  if (priority) {
    formats.splice(formats.indexOf(priority),1);
    formats.unshift(priority);
    formats.splice(2,0,priority);
  }
  const rows: PlanItem[] = [];
  const taken = new Set(occupied);
  for (let week = 0; week < 4; week++) {
    for (let slot = 0; slot < cadence; slot++) {
      const offset = Math.floor(slot * 7 / cadence);
      const options = Array.from({length:7}, (_,j) => offsetDate(today, week * 7 + (j + offset) % 7));
      const day = options.find(d => !taken.has(d));
      if (!day) continue;
      taken.add(day);
      const i = rows.length;
      const topicIndex = i % topics.length;
      const topic = topics[topicIndex];
      const turn = Math.floor(i / topics.length);
      // Vary adjacent openings and test repeat topics in more than one format.
      const variant = (turn + topicIndex) % 4;
      const cycle = Math.floor(i / formats.length);
      const format = formats[(i + cycle) % formats.length];
      const approach = [topic.approach, ...(['story','test','contrast'] as const).filter(a => a !== topic.approach)][Math.floor(turn / 4)];
      const question = angles[language][approach][variant];
      const subject = topic.topic.trim().slice(0,85);
      const angle = (language === 'ru' ? {
        story:['Начало','Обычный день','Деталь','Личный вывод'],
        test:['Проба на день','Повтор опыта','Возможная ошибка','Через неделю'],
        contrast:['Два подхода','Одно изменение','Первое отличие','Альтернатива'],
      } : {
        story:['The beginning','A day in the life','A small detail','Looking back'],
        test:['A one-day trial','A second test','What could go wrong','One week later'],
        contrast:['Two approaches','One change','The first difference','Another way'],
      })[approach][variant];
      const cue = format==='Reels storyboard' ? revealCue(topic.note,language) : '';
      const hook = (language === 'ru' ? '«' + subject + '»' : '“' + subject + '”') + ' — ' + (cue ? cue+question : question.charAt(0).toLowerCase()+question.slice(1));
      rows.push({day, format, title:angle + ' · ' + subject, hook});
    }
  }
  return rows.sort((a,b) => a.day.localeCompare(b.day));
}

export function validateMonth(rows: unknown, today: string, formats: Format[]): PlanItem[] {
  if (!Array.isArray(rows) || !rows.length || rows.length > 12) throw new Error('Выберите от 1 до 12 материалов.');
  const dates = new Set<string>();
  return rows.map(item => {
    const badText = (s: unknown, max: number) => typeof s !== 'string' || !s.trim() || s.length > max || /[\u0000-\u001f]/u.test(s);
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
      Object.keys(item).sort().join(',') !== 'day,format,hook,title' ||
      typeof item.day !== 'string' || !validDate(item.day) || item.day < today || item.day > offsetDate(today,27) ||
      dates.has(item.day) || !formats.includes(item.format) || badText(item.title,160) || badText(item.hook,300)) {
      throw new Error('Проверьте текст, формат и даты. Для каждого выбранного материала нужен свой день в ближайшие четыре недели.');
    }
    dates.add(item.day);
    return { day:item.day, format:item.format, title:item.title.trim(), hook:item.hook.trim() };
  });
}

export function importMonth(raw: string, request: string, today: string, formats: Format[], current: PlanItem[]) {
  const invalid = 'Вставьте ответ JSON на текущий запрос. Даты и форматы должны совпадать.';
  if (raw.length > 30000) throw new Error(invalid);
  let obj;
  try { obj = JSON.parse(raw); } catch { throw new Error(invalid); }
  if (!obj || !request || obj.schema !== 'cfos.month.v1' || obj.request !== request ||
    Object.keys(obj).sort().join(',') !== 'items,request,schema') throw new Error(invalid);
  const next = validateMonth(obj.items, today, formats);
  if (current.length !== next.length || next.some((n,i) => n.day !== current[i].day || n.format !== current[i].format)) {
    throw new Error(invalid);
  }
  return next;
}
