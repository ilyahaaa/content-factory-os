'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus } from 'lucide-react';
import { packetLimit, readReelPack, reelDates, type ReelPack } from '../../lib/production/reel-pack';
import examples from '../../lib/production/everyday-reels.json';
import type { Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { planStory } from './actions';

type Props = {scope:Scope; revision:number; today:string; language:'en'|'ru'; occupied:string[]; titles:string[]};
const shortDate = new Intl.DateTimeFormat('ru',{day:'numeric',month:'short',timeZone:'UTC'});

export function ReelPacket({scope,revision,today,language,occupied,titles}:Props) {
  const router=useRouter();
  const [file,setFile]=useState<ReelPack|null>(null);
  const [problem,setProblem]=useState<{error:string; recover?:string}>();
  const [saving,setSaving]=useState(false);
  const [count,updateCount]=useState(0);
  const [finished,setFinished]=useState(false);
  const pack=file ?? (language==='ru' ? readReelPack(JSON.stringify(examples),language) : null);
  const stories=pack?.stories.filter(s=>!titles.includes(s.title)) ?? [];
  const dates=reelDates(today,stories.length,occupied);

  async function load(input:HTMLInputElement) {
    const selected=input.files?.[0];
    if(!selected) return;
    input.value='';
    setSaving(true);setProblem(undefined);setFile(null);updateCount(0);
    try {
      if(selected.size>packetLimit) throw new Error('Выберите файл до 64 КБ.');
      setFile(readReelPack(await selected.text(),language));
    } catch (e) {setProblem({error:e instanceof Error ? e.message : 'Не удалось прочитать файл.'});}
    finally {setSaving(false);}
  }
  async function save() {
    if(saving || !pack || finished) return;
    setSaving(true);setProblem(undefined);updateCount(0);
    let first='';
    try {
      for(const [i,story] of stories.entries()) {
        const raw=JSON.stringify({...pack,stories:[story]});
        const result=await planStory(scope,revision,today,dates[i],raw);
        if ('error' in result) { setProblem(result);return; }
        first ||= result.id;
        updateCount(i+1);
      }
      setFinished(true);
      if(first) router.push(stagePath(scope.tenant,scope.project,first)+'&step=mount');
    } catch {
      setProblem({error:'Связь прервалась. Перед повтором обновите проект и проверьте календарь.'});
    } finally {setSaving(false);}
  }

  return <details className="story-packet new-draft">
    <summary><CalendarPlus size={18} aria-hidden/>Сценарии на месяц</summary>
    <div className="packet-content">
      <strong>{file ? 'Сценарии из файла' : language==='ru' ? 'Деньги в обычной жизни' : 'Загрузите сценарии'}</strong>
      <p className="stage-hint">{!file && language==='ru' && 'Подборка от ChatGPT. '}
        Заголовки, кадры и титры уже написаны. Проверьте их перед добавлением. Ранее созданные ролики с теми же названиями пропускаются.</p>
      <label className="button secondary">Выбрать файл из ChatGPT
        <input type="file" accept=".json,application/json" disabled={saving} onChange={e=>void load(e.currentTarget)} />
      </label>
      {file && <button className="button secondary" disabled={saving} onClick={()=>{setFile(null);setProblem(undefined);}}>Убрать файл</button>}
      {pack && !stories.length && <p>Все названия уже есть в проекте. Откройте «Календарь».</p>}
      {stories.map((s,i)=><details className="audit" key={s.title}>
        <summary>{dates[i] && shortDate.format(new Date(dates[i]))} · {s.title}</summary>
        <ol>{s.shots.map(([act,caption,seconds],k)=><li key={k}><strong>{caption}</strong><br/>{seconds} с · {act}</li>)}</ol>
      </details>)}
      {problem && <p role="alert">{problem.error} {count>0 && 'Сохранено в этом сеансе: '+count+'.'}
        {problem.recover && <a className="button secondary" href={problem.recover}>Проверить материал</a>}</p>}
      {stories.length>0 && <>
        <p className="stage-hint">Черновики сохраняются по очереди. Не закрывайте страницу. Публикация вручную.</p>
        <button type="button" className="button primary" disabled={finished || saving || !!problem || dates.includes('')} onClick={()=>void save()}>
          {finished ? 'Открываем монтаж…' : saving ? 'Подготовка · '+count+' из '+stories.length : dates.includes('') ? 'Мало свободных дат' : 'Добавить в план и открыть первый · '+stories.length}
        </button>
      </>}
    </div>
  </details>;
}
