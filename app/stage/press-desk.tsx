'use client';

import { useState, useRef, useEffect } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Pause, Play, ArrowUpRight } from 'lucide-react';
import { issue, byline, sourceDate, sourceTitle, sourceUrl, subject, type Opening } from '../../lib/production/dispatch';
import type { Language, Source } from '../../lib/production/press';
import type { Scope } from '../../lib/stage/database';
import type { Measure } from '../../lib/stage/month';
import { measures } from '../../lib/stage/insights';
import { stagePath } from '../../lib/stage/paths';
import { discoverStories, planIssue } from './actions';

type Batch=Extract<Awaited<ReturnType<typeof discoverStories>>,{picks:unknown}>;
type Pick={source:Source;opening:Opening};
type Options={scope:Scope;revision:number;viewer:string;today:string};
type Result={slides:string[];archive:string;video:boolean};
const names={news:'статистика ЦБ',press:'пресс-релизы ЦБ',euro:'новости ЕЦБ',rates:'курсы ЕЦБ'};
const date=(day:string)=>new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(day));

export function PressDesk({lang,options,saved}:{lang:Language;options?:Options;saved?:Pick}){
  const [batch,setBatch]=useState<Batch>();
  const [measure,setMeasure]=useState<Measure>('shares');
  const [pick,select]=useState(saved);
  const [at,step]=useState(0);
  const player=useRef<HTMLVideoElement>(null);
  const [playing,setPlaying]=useState(false);
  const [result,display]=useState<Result>();
  const [progress,setProgress]=useState(0);
  const [busy,work]=useState('');
  const [error,warn]=useState('');
  const [files,attach]=useState<File[]>([]);
  const [rights,allow]=useState(false);
  const [checked,check]=useState(false);
  const [day,plan]=useState('');
  const [link,setLink]=useState('');
  const [daily,enable]=useState(false);
  const house=useRef<HTMLDetailsElement>(null);
  const active=useRef<AbortController|null>(null);
  const urls=useRef<string[]>([]);
  const file=useRef<HTMLInputElement>(null);
  const pref=options?'cfos/press/'+[options.viewer,options.scope.tenant,options.scope.project].join('/'):'';
  const edition=pick&&issue(pick.source,lang,pick.opening);
  const choice=batch?.picks.find(item=>item.source===pick?.source);
  const makeUrl=(blob:Blob)=>{const url=URL.createObjectURL(blob);urls.current.push(url);return url;};
  function clear(){
    urls.current.forEach(u=>URL.revokeObjectURL(u));urls.current=[];
    display(undefined);step(0);setProgress(0);warn('');setLink('');check(false);
  }
  async function assemble(chosen?:Pick,png=false,goal=measure){
    if(active.current)return;
    const run=new AbortController();
    active.current=run;
    clear();
    try{
      if(!chosen&&options){
        work('Читаю ленты и сравниваю отклик');
        setBatch(undefined);select(undefined);
        const data=await discoverStories(options.scope,options.revision,goal);
        run.signal.throwIfAborted();
        if('error' in data)throw Error(data.error);
        setBatch(data);plan(data.days[0]??'');
        chosen={source:data.picks[0].source,opening:data.opening?.value==='statement'?'statement':'question'};
      }
      if(!chosen)return;
      select(chosen);
      work('Собираю шесть слайдов');
      const {renderIssue}=await import('../../lib/production/dispatch-render');
      run.signal.throwIfAborted();
      const rendered=await renderIssue(chosen.source,lang,chosen.opening,files,run.signal,setProgress,png);
      run.signal.throwIfAborted();
      display({slides:rendered.slides.map(makeUrl),archive:makeUrl(rendered.zip),video:rendered.encode});
      if(pref&&options){
        try{if(localStorage.getItem(pref))localStorage.setItem(pref+'/done',options.today);}catch{/* Best effort, never persist the edition. */}
      }
    }catch(cause){
      if(!run.signal.aborted)warn(cause instanceof Error?cause.message:'Не удалось собрать выпуск.');
    }finally{
      if(active.current===run){active.current=null;work('');}
    }
  }

  useEffect(()=>{
    const timer=setTimeout(()=>{
      if(!pref||!options)return;
      try{
        const goal=localStorage.getItem(pref);
        if(goal!=='shares'&&goal!=='saves'&&goal!=='follows')return;
        setMeasure(goal);enable(true);
        if(localStorage.getItem(pref+'/done')!==options.today&&house.current){
          house.current.open=true;
          void assemble(undefined,false,goal);
        }
      }catch{warn('Запускайте сборку вручную. Браузер ограничил память сайта.');}
    },0);
    return ()=>{
      clearTimeout(timer);
      active.current?.abort();active.current=null;
      urls.current.forEach(u=>URL.revokeObjectURL(u));urls.current=[];
    };
    // Parent keys this desk by viewer, project, day, language and revision. Initialise once, never on a scene edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  function remember(value:boolean,goal:Measure){
    try{
      if(value)localStorage.setItem(pref,goal);
      else localStorage.removeItem(pref);
      enable(value);
    }catch{warn('Браузер не разрешил запомнить настройку.');}
  }
  async function save(){
    if(!options||!batch||!edition||!checked||busy||!day)return;
    const {scope,revision}=options;
    work('Сверяю источник и дату');warn('');
    try{
      const answer=await planIssue(scope,revision,batch.today,day,edition.title,edition.body);
      if(!('id' in answer)||!answer.id){
        warn(answer.error??'Проверьте календарь.');
        if('recover' in answer&&answer.recover)setLink(answer.recover);
      }else setLink(stagePath(scope.tenant,scope.project,answer.id));
    }catch{warn('Связь прервалась. Перед повтором проверьте календарь.');}
    finally{work('');}
  }
  const lock=!!busy||!!files.length&&!rights;
  function reset(){
    clear();setBatch(undefined);select(saved);
  }
  return <details className="press-desk" ref={house}>
    <summary><BookOpen size={22} aria-hidden/>{saved?'Посмотреть выпуск по источнику':'Собрать видеокарусель'}</summary>
    <div className="press-inner">
      {options&&<>
        <p>Финансы · {lang==='ru'?'Банк России и ЕЦБ':'ЕЦБ'}</p>
        <p>Подберём историю по отклику читателей и соберём 6 клипов с графикой. Если статистики мало, предложим тему на пробу.</p>
        <details className="audit"><summary>Цель и автосборка</summary>
          <label className="field">Какой отклик важнее<select value={measure} disabled={!!busy} onChange={e=>{
            const goal=e.target.value as Measure;
            reset();setMeasure(goal);if(daily)remember(true,goal);
          }}>{Object.entries(measures).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
          <label className="press-check"><input type="checkbox" checked={daily} disabled={!!busy}
            onChange={e=>remember(e.target.checked,measure)}/>Готовить выпуск при первом открытии «Сегодня» за день на этом устройстве</label>
          <p>Оставьте вкладку открытой. Предпросмотр временный, в календарь попадёт только выбранный вами текст.</p>
        </details>
      </>}
      <details className="audit"><summary>Добавить свои видео {files.length>0&&'· '+files.length}</summary>
        <p>До шести MP4 или MOV от 4 секунд. По порядку заменят графику. Берём первые 4 секунды по центру без звука. Файлы остаются во вкладке.</p>
        <input type="file" ref={file} multiple accept="video/mp4,video/quicktime,.mov,.mp4" disabled={!!busy}
          aria-label="Свои видео" onChange={e=>{clear();attach(Array.from(e.target.files??[]));allow(false);}}/>
        {!!files.length&&<>
          <label className="press-check"><input type="checkbox" disabled={!!busy} checked={rights} onChange={e=>{allow(e.target.checked);if(!e.target.checked)clear();}}/>
            У меня есть права, в кадре нет личных данных</label>
          <button disabled={!!busy} className="button secondary" onClick={()=>{clear();attach([]);allow(false);if(file.current)file.current.value='';}}>Убрать видео</button>
        </>}
      </details>
      {!busy&&<button className="button primary press-go" disabled={lock} onClick={()=>void assemble(pick)}>
        {pick?'Собрать заново':'Найти историю и собрать'}</button>}
      {busy&&<div role="status"><p>{busy} {progress>0&&'· '+progress+'%'}</p>
        {busy!=='Сверяю источник и дату'&&<><progress max="100" value={progress}/><button className="button secondary" onClick={()=>{
          active.current?.abort();warn('Сборка остановлена.');
        }}>Остановить</button></>}
      </div>}
      {error&&<p role="alert" className="stage-error">{error}</p>}
      {error&&pick&&!files.length&&!busy&&!result&&<button className="button secondary" onClick={()=>void assemble(pick,true)}>Собрать только PNG</button>}
      {pick&&edition&&<>
        {result&&<div className="press-player">
          {result.video?<video key={result.slides[at]} ref={player} src={result.slides[at]} muted playsInline autoPlay aria-label={edition.board.scenes[at].title}
            onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)}
            onEnded={()=>{if(at<5)step(at+1);else setPlaying(false);}} onError={()=>warn('Не удалось воспроизвести видео в браузере.')}/>:
            <picture><img src={result.slides[at]} alt={edition.board.scenes[at].title}/></picture>}
          <div className="press-turn">
            <button type="button" className="button secondary" onClick={()=>step((at+5)%6)} aria-label="Предыдущий слайд"><ChevronLeft/></button>
            {result.video?<button type="button" className="button secondary press-pause" onClick={()=>{
              const video=player.current;
              if(!video)return;
              if(video.paused)void video.play().catch(()=>warn('Не удалось запустить воспроизведение.'));
              else video.pause();
            }} aria-label={playing?'Пауза':'Воспроизвести'}>
              {playing?<Pause size={18}/>:<Play size={18}/>} {at+1} / 6
            </button>:<b>{at+1} / 6 · PNG</b>}
            <button type="button" className="button secondary" onClick={()=>step((at+1)%6)} aria-label="Следующий слайд"><ChevronRight/></button>
          </div>
          <a className="button secondary" download="astra-draft.zip" href={result.archive}>Скачать пробный ZIP</a>
          <small>{result.video?'6 MP4 без звука · ':''}6 PNG · текст и источник</small>
        </div>}
        <div className="press-source">
          <small>{byline(pick.source,lang)} · {sourceDate(pick.source)}</small>
          <a href={sourceUrl(pick.source)} target="_blank" rel="noreferrer">{sourceTitle(pick.source)} <ArrowUpRight size={17} aria-hidden/></a>
          <p>{pick.source.kind==='rate'?'Сравниваем крайние значения за шесть дат. Это справочный курс.':'Использован заголовок из ленты. Остальной текст подготовлен по редакционным правилам. Сверьте смысл с оригиналом.'}</p>
          {pick.source.kind==='rate'&&<details><summary>Числа из источника</summary>{pick.source.points.map(p=><p key={p.date}>{p.date} · {p.quote} {pick.source.kind==='rate'&&pick.source.unit} / EUR</p>)}</details>}
        </div>
        <details className="audit"><summary>Раскадровка и текст</summary>
          {edition.board.scenes.map(s=><p key={s.id}><strong>{s.title}</strong><br/>{s.body}</p>)}
        </details>
        {batch&&<>
          <details className="audit"><summary>Почему эта история</summary>
            <p>{choice?.related?'Тема совпала с рекомендацией по рубрике «'+batch.topic?.value+'».':
              choice?.matches?'В заголовке или рубрике есть слова из тем проекта.':
                pick.source.kind==='rate'?'Курсы в подборке упорядочены по величине изменения.':'Редакционная проба по свежему заголовку.'}</p>
            {!batch.available&&<p>Метрики недоступны.</p>}
            {[batch.topic,batch.opening].map(t=>t&&<p key={t.dimension}>{t.dimension==='topic'?t.value:t.value==='question'?'Вопрос':'Утверждение'} · {measures[measure]} на тысячу просмотров — {t.group.rate} против {t.rest.rate} ({t.group.posts} и {t.rest.posts} каруселей). Гипотеза для повторной проверки.</p>)}
            {!batch.opening&&<p>Устойчивого преимущества первых фраз пока нет. Для пробы берём вопрос.</p>}
          </details>
          {!!batch.missing.length&&<p>Нет свежих данных · {batch.missing.map(k=>names[k]).join(', ')}</p>}
          <label className="field">Другая история<select disabled={lock} value={batch.picks.indexOf(choice!)} onChange={e=>{
            void assemble({source:batch.picks[Number(e.target.value)].source,opening:pick.opening});
          }}>{batch.picks.map(({source},i)=><option key={i} value={i}>
            {subject(source,lang)} · {sourceTitle(source).slice(0,49)}</option>)}</select></label>
          <label className="field">Первая фраза<select disabled={lock} value={pick.opening} onChange={e=>{
            void assemble({...pick,opening:e.target.value as Opening});
          }}><option value="question">Вопрос</option><option value="statement">Утверждение</option></select></label>
          {!!batch.days.length&&!link&&<>
            <label className="field">Дата черновика<select disabled={!!busy} value={day} onChange={e=>plan(e.target.value)}>
              {batch.days.map(d=><option key={d} value={d}>{date(d)}</option>)}</select></label>
            <label className="press-check"><input type="checkbox" checked={checked} disabled={!!busy}
              onChange={e=>check(e.target.checked)}/>Сверил текст и цифры с источником</label>
            <button className="button primary press-plan" disabled={!!busy||!checked} onClick={save}>Сохранить текст в календарь</button>
            <small>Только черновик. Сохраните видео из ZIP до перехода. Для выпуска нужны отдельные согласования.</small>
          </>}
          {!batch.days.length&&<p>Нет свободных дат на ближайшие 28 дней.</p>}
          {link&&<a href={link} className="button primary press-open">Открыть черновик</a>}
          <button className="button secondary" disabled={lock} onClick={()=>void assemble()}>Обновить подборку</button>
        </>}
      </>}
    </div>
  </details>;
}
