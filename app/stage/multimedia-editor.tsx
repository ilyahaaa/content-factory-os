'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { MediaJob, MediaUpload, Role, Scope, VisualRecord } from '../../lib/stage/database';
import { emptyBoard, emptyScene, issues, layouts, parseBoard, roles, storyPrompt, type Asset, type Board, type Scene } from '../../lib/production/multimedia';
import { drawFrame, frame, loadMedia, motionPlan, recordFrame, seek, type Metric } from '../../lib/production/multimedia-render';
import { visualAction } from './multimedia-actions';
import { StageForm, Submit } from './forms';

import { requestMediaRender } from './private-media/actions';
import { fileLink } from './private-media/library';

const names: Record<Scene['layout'],string> = {
  'portrait-hook':'Портретный хук',fullscreen:'Медиа на весь слайд','editorial-light':'Светлая редакционная',
  'editorial-dark':'Тёмная редакционная','video-first':'Видео сверху','data-story':'История в цифрах',
  reflection:'Личное размышление',closing:'Заключительный кадр',
};
const assetUrl=(scope:Scope,asset:string)=>'/stage/media?'+new URLSearchParams({...scope,asset});
const labels:Record<'title'|'body'|'emphasis'|'caption'|'source',string> = {
  title:'Заголовок',body:'Текст',emphasis:'Выделенная фраза',caption:'Подпись или субтитры',source:'Источник факта (HTTPS)',
};
const numbers = { x:['Смещение по горизонтали',0,1,.01], y:['Смещение по вертикали',0,1,.01],
  zoom:['Масштаб',1,2.5,.01], start:['Начало фрагмента, сек.',0,30,.1],
  duration:['Длительность, сек.',1,8,.1], shade:['Затемнение',.67,.9,.01] } as const;

function download(blob:Blob,name:string) {
  const href=URL.createObjectURL(blob);
  const link=document.createElement('a'); link.href=href; link.download=name; link.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
}

export function MultimediaEditor({scope,publication,record,initialBoard,assets,metrics,role,language,editable,storage,jobs}: {
  scope:Scope;publication:string;record?:VisualRecord;initialBoard?:Board;assets:Asset[];metrics:Metric[];
  role:Role;language:'en'|'ru';editable:boolean;storage:boolean;jobs:MediaJob[];
}) {
  const router=useRouter();
  const [board,setBoard]=useState(record?.board??initialBoard??emptyBoard);
  const [index,setIndex]=useState(0);
  const [imported,setImported]=useState('');
  const [error,setError]=useState('');
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [checked,setChecked]=useState(false);
  const [playing,setPlaying]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const media=useRef<HTMLImageElement|HTMLVideoElement|undefined>(undefined);
  const scene=board.scenes[index];
  const asset=assets.find(item=>item.id===scene.asset);
  const metric=scene.metric?metrics[scene.metric-1]:undefined;
  const url=asset?assetUrl(scope,asset.id):'';
  const video=asset?.mime==='video/mp4';
  const action=visualAction.bind(null,scope,publication,record?.version??0);
  const dirty=JSON.stringify(board)!==JSON.stringify(record?.board??initialBoard??emptyBoard());
  const canEdit=editable&&role!=='reviewer';
  const warnings=issues(board,assets);

  useEffect(()=>{
    let current=true;
    let loaded:HTMLImageElement|HTMLVideoElement|undefined;
    const update=(value?:HTMLImageElement|HTMLVideoElement)=>{
      loaded=value;
      if (current) {media.current=value;setReady(!!value);}
      else if (value instanceof HTMLVideoElement) value.pause();
    };
    if (url) loadMedia(url,video,scene.start).then(update).catch(()=>{
      if (current) setError('Медиа недоступно или не читается браузером.');
    });
    return ()=>{
      current=false;
      if(loaded instanceof HTMLVideoElement) loaded.pause();
      media.current=undefined; setReady(false); setPlaying(false);
    };
  },[url,video,scene.start]);

  useEffect(()=>{
    if (!canvas.current) return;
    let task=0;
    const tick=()=>{
      if (!canvas.current) return;
      drawFrame(canvas.current,board,index,media.current,metric);
      if (playing && media.current instanceof HTMLVideoElement) {
        if (media.current.currentTime>=scene.start+scene.duration || media.current.ended) {
          media.current.pause(); setPlaying(false);
        } else task=requestAnimationFrame(tick);
      }
    };
    tick();
    return ()=>cancelAnimationFrame(task);
  },[board,index,metric,playing,ready,scene.start,scene.duration]);

  function update(patch:Partial<Scene>) {
    setBoard({...board,scenes:board.scenes.map((item,i)=>i===index?{...item,...patch}:item)}); setChecked(false);
  }
  function move(offset:number) {
    const scenes=[...board.scenes], destination=index+offset;
    [scenes[index],scenes[destination]]=[scenes[destination],scenes[index]];
    setBoard({...board,scenes});setIndex(destination);setChecked(false);
  }
  async function verifyAll() {
    setBusy(true); setChecked(false); setError('');
    const checking=document.createElement('canvas');
    checking.width=frame.width;checking.height=frame.height;
    try {
      for (const [i,item] of board.scenes.entries()) {
        const input=assets.find(a=>a.id===item.asset);
        if (!input?.cleared) throw new Error('Сцена '+(i+1)+' требует проверенное медиа.');
        const loaded=await loadMedia(assetUrl(scope,input.id),input.mime==='video/mp4',item.start);
        if (!drawFrame(checking,board,i,loaded,item.metric?metrics[item.metric-1]:undefined)) {
          throw new Error('Сцена '+(i+1)+' — текст не помещается или кадр недоступен.');
        }
      }
      setChecked(true);
    } catch(e) {setError(e instanceof Error?e.message:'Не удалось проверить кадры.');}
    finally {setBusy(false);}
  }
  async function exportFrame(clip:boolean) {
    setError('');setBusy(true);setPlaying(false);
    const target=canvas.current;
    try {
      if (!target||!asset?.cleared) throw new Error('Для скачивания выберите проверенное медиа.');
      if (media.current instanceof HTMLVideoElement) media.current.pause();
      const source=await loadMedia(assetUrl(scope,asset.id),video,scene.start);
      if (!drawFrame(target,board,index,source,metric)) throw new Error('Текст не помещается или кадр недоступен.');
      const filename='scene-'+String(index+1).padStart(2,'0');
      if (clip&&source instanceof HTMLVideoElement) {
        if (scene.start+scene.duration>source.duration+.01) throw new Error('Фрагмент выходит за пределы видео.');
        const blob=await recordFrame(target,source,scene,()=>drawFrame(target,board,index,source,metric));
        download(blob,filename+(blob.type.startsWith('video/mp4')?'.mp4':'.webm'));
      } else {
        target.toBlob(blob=>{if(blob) download(blob,filename+'.png');},'image/png');
      }
    } catch(e) {setError(e instanceof Error?e.message:'Не удалось выгрузить файл.');}
    finally {setBusy(false);}
  }

  const renderJob=jobs.find(job=>job.board_version===record?.version&&job.scene_index===index);
  const videoIndices=board.scenes.flatMap((piece,i)=>assets.some(input=>input.id===piece.asset&&input.cleared&&input.mime==='video/mp4')?[i]:[]);
  const currentJobs=jobs.filter(job=>job.board_version===record?.version);
  const matches=(i:number)=>currentJobs.find(job=>job.scene_index===i);
  const missing=videoIndices.filter(i=>!matches(i)||matches(i)?.state==='failed');
  const bundleReady=!!record&&!dirty&&!warnings.length;
  const allReady=bundleReady&&videoIndices.every(i=>matches(i)?.state==='ready');

  function sceneCanvas(i:number, source?:Awaited<ReturnType<typeof loadMedia>>, layer=false) {
    const output=document.createElement('canvas');
    output.width=frame.width;output.height=frame.height;
    const piece=board.scenes[i];
    if (!drawFrame(output,board,i,source,piece.metric?metrics[piece.metric-1]:undefined,layer)) {
      throw new Error('Проверьте текст и медиа на сцене '+(i+1)+'.');
    }
    return new Promise<Blob>((resolve,reject)=>output.toBlob(blob=>blob?resolve(blob):reject(new Error('Слой не создан.')),'image/png'));
  }
  async function queueRender(indices:number[]) {
    if (!record||dirty) return;
    setError('');setBusy(true);
    try {
      for (const i of indices) {
        const form=new FormData();
        form.set('overlay',await sceneCanvas(i,undefined,true),'overlay.png');
        const result=await requestMediaRender(scope,publication,record.version,i,form);
        if ('error' in result) throw new Error(result.error);
      }
    } catch (cause) {setError(cause instanceof Error?cause.message:'Не удалось поставить задачу.');}
    finally {router.refresh();setBusy(false);}
  }

  async function downloadBundle(includeVideo:boolean) {
    if (!bundleReady || !record || (includeVideo&&!allReady)) return;
    setError('');setBusy(true);
    try {
      const files:Record<string,Uint8Array>={};
      let bytes=0;
      const append=async(name:string,blob:Blob)=>{
        bytes+=blob.size;
        if (bytes>64*1024*1024) throw new Error('Комплект превышает 64 МБ. Скачайте сцены по отдельности.');
        files[name]=new Uint8Array(await blob.arrayBuffer());
      };
      for (const [i,piece] of board.scenes.entries()) {
        const input=assets.find(entry=>entry.id===piece.asset);
        if (!input?.cleared) throw new Error('Исходник недоступен.');
        const name='scene-'+String(i+1).padStart(2,'0');
        const source=await loadMedia(assetUrl(scope,input.id),input.mime==='video/mp4',piece.start);
        await append(name+'.png',await sceneCanvas(i,source));
        const job=matches(i);
        if (includeVideo && job?.state==='ready') {
          const response=await fetch(fileLink(scope,job.id,'render.mp4'),{cache:'no-store',signal:AbortSignal.timeout(30000)});
          if (!response.ok) throw new Error('Скачивание MP4 прервано. Попробуйте ещё раз.');
          await append(name+'.mp4',await response.blob());
        }
      }
      const {zipSync}=await import('fflate');
      const archive=zipSync(files,{level:0});
      download(new Blob([Uint8Array.from(archive)],{type:'application/zip'}),'carousel-v'+record.version+(includeVideo?'':'-png')+'.zip');
    } catch (cause) {setError(cause instanceof Error?cause.message:'Комплект недоступен.');}
    finally {setBusy(false);}
  }
  function exportMotionLayer() {
    const overlay=document.createElement('canvas');
    overlay.width=frame.width;overlay.height=frame.height;
    if (!drawFrame(overlay,board,index,undefined,metric,true)) {
      setError('Текст не помещается в кадр.');return;
    }
    const name='scene-'+String(index+1).padStart(2,'0');
    overlay.toBlob(blob=>{if(blob) download(blob,name+'-overlay.png');},'image/png');
  }
  function exportMotionPlan() {
    const name='scene-'+String(index+1).padStart(2,'0');
    download(new Blob([JSON.stringify(motionPlan(board,index),null,2)],{type:'application/json'}),name+'-motion.json');
  }

  return <div className="visual-grid">
    <section aria-label="Предпросмотр карусели">
      <canvas ref={canvas} width={1080} height={1350} className="visual-canvas" aria-label={scene.title||'Предпросмотр сцены'}/>
      {!asset&&<p role="status">Добавьте фото или видео для этой сцены.</p>}
      <nav className="action-row" aria-label="Слайды">{board.scenes.map((item,i)=><button type="button" key={item.id}
        className="button secondary" aria-current={i===index?'step':undefined} onClick={()=>setIndex(i)} disabled={busy}>{i+1}</button>)}</nav>
      <div className="action-row">
        {video&&<button type="button" className="button secondary" disabled={!ready||busy} onClick={async()=>{
          const item=media.current;
          if (!(item instanceof HTMLVideoElement)) return;
          try {
            if (playing) {item.pause();setPlaying(false);return;}
            item.muted=!scene.sound; await seek(item,scene.start); await item.play();setPlaying(true);
          } catch {setError('Не удалось воспроизвести видео.');}
        }}>{playing?'Пауза':'Воспроизвести видео'}</button>}
        <button type="button" className="button secondary" disabled={!ready||busy||!asset?.cleared} onClick={()=>exportFrame(false)}>Скачать PNG</button>
        {video&&<button type="button" className="button secondary" disabled={!ready||busy||!asset?.cleared} onClick={()=>exportFrame(true)}>Запись для предпросмотра</button>}
      </div>
      {storage&&video&&asset?.cleared&&<div className="action-row">
        {renderJob?.state==='ready'&&!dirty ? <a className="button primary" href={fileLink(scope,renderJob.id,'render.mp4')}>Скачать готовый MP4</a>
          : renderJob?.state==='queued'||renderJob?.state==='running' ? <p role="status">
              {renderJob.state==='queued'?'MP4 в очереди':'Облако рендерит MP4'}</p>
          : role!=='reviewer'&&<button type="button" className="button primary" disabled={!ready||busy||dirty||!record} onClick={()=>queueRender([index])}>
            {renderJob?.state==='failed'?'Повторить облачный рендер':'Рендерить MP4 в облаке'}</button>}
      </div>}
      {storage&&record&&!dirty&&!warnings.length&&<div className="action-row">
        {missing.length>0&&role!=='reviewer'&&<button type="button" className="button secondary" disabled={busy}
          onClick={()=>queueRender(missing)}>Подготовить все видео ({missing.length})</button>}
        {allReady&&videoIndices.length>0&&<button type="button" className="button primary" disabled={busy} onClick={()=>downloadBundle(true)}>Скачать комплект ZIP</button>}
      </div>}
      {bundleReady&&<button type="button" className="button secondary" disabled={busy} onClick={()=>downloadBundle(false)}>Скачать ZIP с PNG</button>}
      {renderJob?.state==='failed'&&<p role="alert">{renderJob.detail==='timeout'?'Истёк срок обработки.'
        :renderJob.detail==='transport'?'Воркер не получил файл.':'Воркер не принял параметры файла.'}</p>}
      {video&&asset?.cleared&&<details className="audit"><summary>Материалы для плавного MP4</summary>
        <p>Облачный FFmpeg использует исходник, графический слой и параметры кадра.</p>
        <a href={url} download className="button secondary">Скачать исходник</a>
        <button type="button" className="button secondary" disabled={busy} onClick={exportMotionLayer}>Скачать графический слой</button>
        <button type="button" className="button secondary" disabled={busy} onClick={exportMotionPlan}>Скачать параметры кадра</button>
      </details>}
      {error&&<p role="alert">{error}</p>}
    </section>
    <section aria-label="Монтаж">
      {record&&<p>Версия {record.version} · стратегия {record.strategy_version} · {
        {draft:'Черновик',awaiting:'Awaiting Visual Approval · ожидает визуального согласования',approved:'Визуально утверждено'}[record.status]}</p>}
      {canEdit&&<>
        <fieldset disabled={busy}>
          <legend>Сцена {index+1}</legend>
          <label className="field">Роль<select value={scene.role} onChange={e=>update({role:e.target.value as Scene['role']})}>
            {roles.map(role=><option key={role}>{role}</option>)}</select></label>
          <label className="field">Шаблон<select value={scene.layout} onChange={e=>update({layout:e.target.value as Scene['layout']})}>
            {layouts.map(layout=><option key={layout} value={layout}>{names[layout]}</option>)}</select></label>
          {(Object.keys(labels) as (keyof typeof labels)[]).map(key=><label className="field" key={key}>{labels[key]}
            <input value={scene[key]} onChange={e=>update({[key]:e.target.value})}/></label>)}
          <label className="field">Медиа<select value={scene.asset} onChange={e=>update({asset:e.target.value})}>
            <option value="">Выбрать проверенное медиа</option>
            {assets.filter(item=>item.cleared).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {metrics.length>0&&<label className="field">Показатель утверждённого отчёта<select value={scene.metric??''}
            onChange={e=>update({metric:e.target.value?Number(e.target.value):null})}><option value="">Без показателя</option>
            {metrics.map((item,i)=><option key={i} value={i+1}>{item.code} · {item.currency}</option>)}</select></label>}
          <details className="audit"><summary>Кадрирование и звук</summary>
            {(Object.keys(numbers) as (keyof typeof numbers)[]).map(key=><label className="field" key={key}>{numbers[key][0]}
              <input type="number" min={numbers[key][1]} max={numbers[key][2]} step={numbers[key][3]} value={scene[key]}
                onChange={e=>{if(e.target.value!=='') update({[key]:Number(e.target.value)});}}/></label>)}
            <label><input type="checkbox" checked={scene.sound} onChange={e=>update({sound:e.target.checked})}/> Оставить звук</label>
          </details>
          <div className="action-row">
            <button type="button" className="button secondary" disabled={!index} onClick={()=>move(-1)}>Раньше</button>
            <button type="button" className="button secondary" disabled={index===board.scenes.length-1} onClick={()=>move(1)}>Позже</button>
            <button type="button" className="button secondary" disabled={board.scenes.length>=10} onClick={()=>{
              setBoard({...board,scenes:[...board.scenes,emptyScene(crypto.randomUUID())]});setIndex(board.scenes.length);setChecked(false);
            }}>Добавить сцену</button>
            <button type="button" className="button secondary" disabled={board.scenes.length<2} onClick={()=>{
              setBoard({...board,scenes:board.scenes.filter((_,i)=>i!==index)});setIndex(Math.max(0,index-1));setChecked(false);
            }}>Удалить сцену</button>
          </div>
        </fieldset>
        <details className="audit"><summary>Брендбук и сериал</summary>
          <label className="field">Редакционный стиль<select value={board.edition??''} onChange={e=>{
            setBoard({...board,edition:e.target.value==='field-notes'?'field-notes':undefined});setChecked(false);
          }}><option value="field-notes">Полевые заметки</option><option value="">Первый выпуск</option></select></label>
          <label className="field">Версия брендбука<input type="number" min={1} value={board.brandVersion}
            onChange={e=>{setBoard({...board,brandVersion:Number(e.target.value)});setChecked(false);}}/></label>
          {Object.entries(board.palette).map(([name,value])=><label key={name} className="field">{name}
            <input type="color" value={value} onChange={e=>{
              setBoard({...board,palette:{...board.palette,[name]:e.target.value}});setChecked(false);
            }}/></label>)}
          <label className="field">Идентификатор сериала<input value={board.series} onChange={e=>setBoard({...board,series:e.target.value})}/></label>
          <label className="field">Эпизод<input value={board.episode} onChange={e=>setBoard({...board,episode:e.target.value})}/></label>
        </details>
        <details className="audit"><summary>Ручной импорт ChatGPT</summary>
          <label className="field">Промпт для копирования<textarea rows={5} readOnly value={storyPrompt(language,board)}/></label>
          <label className="field">Раскадровка JSON<textarea name="storyboard-import" rows={5} maxLength={32000} value={imported} onChange={e=>setImported(e.target.value)}/></label>
          <button type="button" className="button secondary" onClick={()=>{
            try {
              const parsed=parseBoard(imported);
              setBoard({...parsed,edition:board.edition,brandVersion:board.brandVersion,palette:board.palette});
              setIndex(0);setChecked(false);setError('');
            }
            catch {setError('Не удалось импортировать раскадровку. Проверьте схему JSON.');}
          }}>Импортировать раскадровку</button>
        </details>
        <StageForm action={action}>{()=><><input type="hidden" name="board" value={JSON.stringify(board)}/>
          <Submit operation="save">Сохранить визуальную версию</Submit></>}</StageForm>
      </>}
      {dirty&&<p role="status">Есть несохранённые изменения.</p>}
      {warnings.length>0&&<ul>{warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul>}
      {record&&!dirty&&!warnings.length&&record.status!=='approved'&&role!=='reviewer'&&<>
        <button type="button" className="button secondary" disabled={busy} onClick={verifyAll}>Проверить размеры и переполнение</button>
        {checked&&<p role="status">Кадры помещаются в 1080 × 1350. Посмотрите каждый кадр и ролик на смартфоне.</p>}
        {checked&&(record.status==='draft'||role==='owner')&&<StageForm action={action}>{()=><>
          <label><input type="checkbox" name="checked" required/> Я просмотрел кадры и проверил кадрирование, цифры, контраст и приватность.</label>
          <Submit operation={record.status==='draft'?'submit':'approve'}>{record.status==='draft'?'Отправить на визуальное согласование':'Утвердить визуальную версию '+record.version}</Submit>
        </>}</StageForm>}
      </>}
    </section>
  </div>;
}

export function MediaLibrary({scope,publication,version,assets,role,storageUploads}:{
  scope:Scope;publication:string;version:number;assets:Asset[];role:Role;storageUploads:MediaUpload[];
}) {
  const action=visualAction.bind(null,scope,publication,version);
  const [metadata,setMetadata]=useState<{width:number;height:number;seconds:number}>();
  const [error,setError]=useState('');
  const fileGeneration=useRef(0);
  return <details className="audit"><summary>Библиотека медиа ({assets.length})</summary>
    <ul>{assets.map(asset=><li key={asset.id}>
      <strong>{asset.name}</strong> · {asset.width}×{asset.height}{asset.seconds>0&&' · '+asset.seconds+' сек.'}
      {' · '}{asset.rights}{asset.tags&&' · '+asset.tags}{' · '}{asset.cleared?'Проверено':'Ожидает проверки приватности'}
      {!asset.cleared&&role==='owner'&&<StageForm action={action}>{()=><>
        <input type="hidden" name="asset" value={asset.id}/>
        <a href={storageUploads.some(item=>item.id===asset.id)?fileLink(scope,asset.id,'source'):assetUrl(scope,asset.id)} target="_blank" rel="noreferrer">Открыть исходник</a>
        <label><input type="checkbox" name="checked" required/> Проверены права и приватность</label>
        <Submit operation="clear" secondary>Разрешить использование</Submit>
      </>}</StageForm>}
    </li>)}</ul>
    {role!=='reviewer'&&<StageForm action={action}>{()=><>
      <label className="field">Название файла<input name="name" maxLength={120} required/></label>
      <label className="field">Теги<input name="tags" maxLength={240}/></label>
      <label className="field">Права и источник<input name="rights" maxLength={500} required/></label>
      <label className="field">Фото или видео<input name="media" type="file" accept="image/jpeg,image/png,video/mp4" required onChange={async e=>{
        const file=e.target.files?.[0];
        const generation=++fileGeneration.current;
        setMetadata(undefined);setError('');
        if (!file) return;
        if (file.size>780000) {setError('Лимит одного файла — 780 КБ.');return;}
        const object=URL.createObjectURL(file);
        try {
          const source=await loadMedia(object,file.type==='video/mp4',0);
          if (generation!==fileGeneration.current) return;
          setMetadata(source instanceof HTMLVideoElement?{width:source.videoWidth,height:source.videoHeight,seconds:source.duration}
            :{width:source.naturalWidth,height:source.naturalHeight,seconds:0});
        } catch {if(generation===fileGeneration.current) setError('Файл не открывается.');}
        finally {URL.revokeObjectURL(object);}
      }}/></label>
      {error&&<p role="alert">{error}</p>}
      {metadata&&<><input type="hidden" name="width" value={metadata.width}/><input type="hidden" name="height" value={metadata.height}/>
        <input type="hidden" name="seconds" value={metadata.seconds}/><Submit operation="upload">Загрузить приватно</Submit></>}
    </>}</StageForm>}
  </details>;
}
