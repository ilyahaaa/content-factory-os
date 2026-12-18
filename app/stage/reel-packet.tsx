'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus, ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { packetLimit, readReelPack, reelDates, type ReelPack, type Story } from '../../lib/production/reel-pack';
import { choiceKey, decisions, featureFor, initial, prepareStory, readChoices, styles, type Choices, type Picked } from '../../lib/production/edition';
import examples from '../../lib/production/everyday-reels.json';
import type { Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { planStory } from './actions';
import { Jacket } from './reel-cover';

type Props = {scope:Scope; viewer:string; revision:number; today:string; language:'en'|'ru'; occupied:string[]; titles:string[]};
const shortDate = new Intl.DateTimeFormat('ru',{day:'numeric',month:'short',timeZone:'UTC'});
const starter=readReelPack(JSON.stringify(examples),'ru');

function useChoices(key:string) {
  const [values,set]=useState<Choices>();
  const [temporary,warn]=useState(false);
  useEffect(()=>{
    function read(){
      try {set(readChoices(localStorage.getItem(key)));}
      catch {warn(true);set({});}
    }
    function sync(event:StorageEvent){ if(!event.key || event.key===key) read(); }
    read();
    window.addEventListener('storage',sync);
    return ()=>window.removeEventListener('storage',sync);
  },[key]);
  function update(id:string,patch:Partial<Picked>) {
    const next={...values,[id]:{...(values?.[id]??initial),...patch}};
    set(next);
    try {localStorage.setItem(key,JSON.stringify(next));}
    catch {warn(true);}
  }
  return {values,update,temporary};
}

export function ReelPacket({scope,viewer,revision,today,language,occupied,titles}:Props) {
  const router=useRouter();
  const [file,setFile]=useState<ReelPack|null>(null);
  const [problem,setProblem]=useState<{error:string; recover?:string}>();
  const [saving,setSaving]=useState(false);
  const [count,updateCount]=useState(0);
  const [finished,setFinished]=useState(false);
  const [cursor,go]=useState(0);
  const preview=useRef<HTMLDialogElement>(null);
  const {values,update,temporary}=useChoices(choiceKey(viewer,scope.tenant,scope.project));
  const pack=file ?? (language==='ru' ? starter : null);
  const local=pack===starter;
  const waiting=local && !values;
  const candidates=pack?.stories.filter(s=>!titles.includes(s.title)) ?? [];
  const choice=(s:Story)=>values?.[featureFor(s.title)?.id??'']??initial;
  const available=local ? candidates.filter(s=>!choice(s).reason) : candidates;
  const hidden=local ? candidates.filter(s=>choice(s).reason) : [];
  const stories=local ? available.map(s=>prepareStory(s,choice(s))) : available;
  const index=cursor%Math.max(1,available.length);
  const current=available[index];
  const info=local && current && featureFor(current.title);
  const selected=current?choice(current):initial;
  const dates=reelDates(today,stories.length,occupied);
  const blocked=saving || finished || waiting;
  const [fileError,fileWarning]=useState('');

  async function load(input:HTMLInputElement) {
    const selected=input.files?.[0];
    if(!selected) return;
    input.value='';
    setSaving(true);fileWarning('');setFile(null);updateCount(0);
    try {
      if(selected.size>packetLimit) throw new Error('Выберите файл до 64 КБ.');
      setFile(readReelPack(await selected.text(),language));
    } catch (e) {fileWarning(e instanceof Error ? e.message : 'Не удалось прочитать файл.');}
    finally {setSaving(false);}
  }
  async function save(batch:Story[]) {
    if(blocked || !pack || !batch.length) return;
    setSaving(true);setProblem(undefined);updateCount(0);
    let first='';
    try {
      for(const [i,story] of batch.entries()) {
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

  return <>
    {local && !waiting && !!candidates.length && <section className="edition" aria-label="Выбор темы">
      {info && <fieldset key={current.title} disabled={blocked}>
        <div className="edition-head">
          <strong>Идеи для Reels</strong>
          <button type="button" aria-label="Предыдущая тема" disabled={available.length===1}
            onClick={()=>go((index+available.length-1)%available.length)}><ChevronLeft size={18}/></button>
          <span aria-live="polite">{index+1} из {available.length}</span>
          <button type="button" aria-label="Следующая тема" disabled={available.length===1}
            onClick={()=>go((index+1)%available.length)}><ChevronRight size={18}/></button>
        </div>
        <div className="edition-story">
          <button type="button" className="edition-zoom" aria-label="Сравнить три обложки" onClick={()=>preview.current?.showModal()}>
            <Jacket cover={{title:current.title,style:selected.style,hook:stories[index].shots[0][1]}}/>
            <Maximize2 size={21} aria-hidden/>
          </button>
          <dialog ref={preview} aria-label="Выбор обложки" className="edition-dialog">
            <h3>Выберите обложку</h3>
            <div className="edition-grid">
              {styles.map((name,style)=><button type="button" key={name} aria-pressed={style===selected.style}
                onClick={()=>update(info.id,{style})}>
                <Jacket cover={{title:current.title,style,hook:stories[index].shots[0][1]}}/>{name}
              </button>)}
            </div>
            <button type="button" className="button primary" onClick={()=>preview.current?.close()}>Готово</button>
          </dialog>
          <div><small>{info.series} · {current.shots.reduce((t,s)=>t+s[2],0)} с</small>
            <h3>{current.title}</h3>
            <p>{info.idea}</p></div>
        </div>
        <div className="edition-hooks" role="group" aria-label="Первый титр">
          {[current.shots[0][1],...info.alternatives].map((line,hook)=>
            <button type="button" key={line} aria-pressed={hook===selected.hook}
              onClick={()=>update(info.id,{hook})}>{line}</button>)}
        </div>
        <div className="edition-styles" role="group" aria-label="Оформление обложки">
          {styles.map((name,style)=><button type="button" key={name} aria-pressed={style===selected.style}
            onClick={()=>update(info.id,{style})}>{name}</button>)}
        </div>
        <details className="edition-notes">
          <summary>Сценарий и проверка · {current.shots.length} {current.shots.length<5?'кадра':'кадров'}</summary>
          <p><b>Перед съёмкой. </b>{info.verify}</p>
          <ol>{stories[index].shots.map(([act,caption,seconds],i)=><li key={i}>
            <strong>{caption}</strong><br/>{seconds} с · {act}</li>)}</ol>
        </details>
        <button type="button" className="button primary" disabled={!dates[0] || !!problem}
          onClick={()=>void save([stories[index]])}>
          {finished?'Открываем монтаж…':saving?'Сохраняем…':dates[0]?'Создать черновик · '+shortDate.format(new Date(dates[0])):'Нет свободных дат'}
        </button>
        <div className="edition-tools">
          <button type="button" onClick={()=>update(info.id,{reason:'На потом'})}>На потом</button>
          <label>Не беру
            <select aria-label="Причина отказа" defaultValue="" onChange={e=>{
              const reason=decisions.find(d=>d===e.target.value);
              if(reason) update(info.id,{reason});
            }}>
              <option value="" disabled>Укажите причину</option>
              {decisions.slice(1).map(d=><option key={d}>{d}</option>)}
            </select>
          </label>
        </div>
      </fieldset>}
      {hidden.length>0 && <details className="edition-hidden">
        <summary>Отложены и отклонены · {hidden.length}</summary>
        {hidden.map(s=><div key={s.title}><span>{s.title}<small>{choice(s).reason}</small></span>
          <button type="button" disabled={blocked} onClick={()=>{
            update(featureFor(s.title)!.id,{reason:undefined});
            go(available.filter(t=>candidates.indexOf(t)<candidates.indexOf(s)).length);
          }}>Вернуть</button></div>)}
      </details>}
      <p className="stage-hint">{temporary?'Память браузера недоступна. Выбор действует до обновления страницы.':
        'Варианты и отказы сохраняются в этом браузере. Публикация вручную.'}</p>
    </section>}
    {problem && <p role="alert">{problem.error} {count>0 && 'Сохранено в этом сеансе: '+count+'.'}
      {problem.recover && <a className="button secondary" href={problem.recover}>Проверить материал</a>}
      {!problem.recover && <button className="button secondary" onClick={()=>window.location.reload()}>Обновить</button>}</p>}
    <details className="story-packet new-draft">
      <summary><CalendarPlus size={18} aria-hidden/>Сценарии на месяц</summary>
      <div className="packet-content">
        <strong>{file ? 'Сценарии из файла' : language==='ru' ? 'Деньги в обычной жизни' : 'Загрузите сценарии'}</strong>
        <p className="stage-hint">{local && 'Подборка от ChatGPT. Отложенные и отклонённые темы исключены. '}
          Проверьте тексты и даты. Ранее созданные ролики с теми же названиями пропускаются.</p>
        <label className="button secondary">Выбрать файл из ChatGPT
          <input type="file" accept=".json,application/json" disabled={blocked || !!problem} onChange={e=>void load(e.currentTarget)} />
        </label>
        {fileError && <p role="alert">{fileError} <button className="button secondary" onClick={()=>fileWarning('')}>Закрыть</button></p>}
        {file && <button className="button secondary" disabled={blocked || !!problem} onClick={()=>setFile(null)}>Убрать файл</button>}
        {pack && !candidates.length && <p>Все названия уже есть в проекте. Откройте «Календарь».</p>}
        {local && !!hidden.length && !stories.length && <p>Верните тему из списка выше, чтобы поставить её в план.</p>}
        {stories.map((s,i)=><details className="audit" key={s.title}>
          <summary>{dates[i] && shortDate.format(new Date(dates[i]))} · {s.title}</summary>
          <ol>{s.shots.map(([act,caption,seconds],k)=><li key={k}><strong>{caption}</strong><br/>{seconds} с · {act}</li>)}</ol>
        </details>)}
        {stories.length>0 && <>
          <p className="stage-hint">Черновики сохраняются по очереди. Не закрывайте страницу. Публикация вручную.</p>
          <button type="button" className="button primary" disabled={blocked || !!problem || !!fileError || dates.includes('')} onClick={()=>void save(stories)}>
            {finished ? 'Открываем монтаж…' : saving ? 'Подготовка · '+count+' из '+stories.length : dates.includes('') ? 'Мало свободных дат' : 'Добавить в план и открыть первый · '+stories.length}
          </button>
        </>}
      </div>
    </details>
  </>;
}
