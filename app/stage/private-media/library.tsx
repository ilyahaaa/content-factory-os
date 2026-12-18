'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { MediaJob, MediaUpload, Role, Scope } from '../../../lib/stage/database';
import { maxPrivateSource, sourceMime } from '../../../lib/production/private-media';
import { uploadPrivateMedia, UploadGrantExpired, type UploadGrant } from '../../../lib/production/private-media-upload';
import { mediaGrant, mediaRemove, mediaUploaded } from './actions';

const statuses:Record<MediaUpload['state'],string>={reserved:'Загрузка не завершена',queued:'Подготовка копии',
  ready:'Копия готова',failed:'Формат или обработка не прошли проверку',deleting:'Удаление запланировано'};
export const fileLink=(scope:Scope,id:string,kind:'source'|'render.mp4')=>'/stage/private-media/file?'+new URLSearchParams({...scope,id,kind});

export function StorageLibrary({scope,uploads,jobs,role}:{scope:Scope;uploads:MediaUpload[];jobs:MediaJob[];role:Role}) {
  const router=useRouter();
  const [file,setFile]=useState<File>();
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState(0);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const draft=useRef<{id:string;location?:string;transferred?:boolean;grant?:UploadGrant}|null>(null);
  const pending=uploads.some(item=>item.state==='queued') ||
    jobs.some(job=>job.state==='queued'||job.state==='running');
  useEffect(()=>{
    if (!pending) return;
    const timer=setInterval(()=>{if(document.visibilityState==='visible') router.refresh();},4500);
    return ()=>clearInterval(timer);
  },[pending,router]);
  const reserved=uploads.reduce((total,item)=>total+(['reserved','deleting'].includes(item.state)?48000000:item.bytes)+8000000,0);
  return <details className="audit"><summary>Загрузка с iPhone и облачные файлы</summary>
    <p>JPEG, PNG, HEIC, MP4 и MOV до 48 МБ. Файл загружается напрямую в приватный Storage. Для редактора готовится облегченная копия первых 40 секунд.</p>
    <p>В этой библиотеке зарезервировано {Math.ceil(reserved/1000000)} МБ для медиа. Общий лимит проекта с экспортами — 256 МБ. Лимит организации — 512 МБ.</p>
    {role!=='reviewer'&&<form onSubmit={async event=>{
      event.preventDefault();
      if (!file||!draft.current||busy) return;
      const form=new FormData(event.currentTarget);
      setBusy(true);setError('');setNotice('');
      const state=draft.current;
      try {
        if (state.location || state.transferred) {
          const confirmed=await mediaUploaded(scope,state.id);
          if (!('error' in confirmed)) state.transferred=true;
        }
        if (!state.transferred) {
          if (!state.grant) {
            const grant=await mediaGrant(scope,{id:state.id,name:file.name,size:file.size,type:file.type,
              rights:String(form.get('rights')??''),tags:String(form.get('tags')??'')});
            if ('error' in grant) throw new Error(grant.error);
            state.grant=grant;
          }
          await uploadPrivateMedia(file,state.grant,state,setProgress);
          state.transferred=true;
        }
        const result=await mediaUploaded(scope,state.id);
        if ('error' in result) throw new Error(result.error);
        setProgress(file.size);setNotice('Файл принят. Воркер готовит копию.');
        draft.current=null;setFile(undefined);router.refresh();
      } catch(cause) {
        if (cause instanceof UploadGrantExpired) delete state.grant;
        setError(cause instanceof Error?cause.message:'Загрузка прервана.');
        router.refresh();
      } finally {setBusy(false);}
    }}>
      <label className="field">Выбрать фото или видео с телефона<input type="file"
        accept="image/jpeg,image/png,image/heic,image/heif,video/mp4,video/quicktime,.heic,.heif,.mov,.m4v"
        disabled={busy} onChange={event=>{
          const next=event.target.files?.[0];
          setFile(undefined);setProgress(0);setError('');setNotice('');draft.current=null;
          if (!next) return;
          if (!sourceMime(next.name,next.type)||next.size<16||next.size>maxPrivateSource) {
            setError('Формат не поддерживается или файл больше 48 МБ.');return;
          }
          setFile(next);draft.current={id:crypto.randomUUID()};
        }}/></label>
      <label className="field">Права и источник<input name="rights" maxLength={500} required disabled={busy}/></label>
      <label className="field">Теги<input name="tags" maxLength={240} disabled={busy}/></label>
      {file&&<><progress aria-label="Прогресс загрузки" value={progress} max={file.size}/>
        <p>{Math.min(100,Math.floor(progress/file.size*100))}%</p></>}
      <button type="submit" className="button primary" disabled={busy||!file}>{error&&file?'Повторить загрузку':'Загрузить исходник'}</button>
    </form>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    {uploads.length>0&&<ul>{uploads.map(item=><li key={item.id}><strong>{item.name}</strong> · {statuses[item.state]}
      {role!=='reviewer'&&['ready','failed'].includes(item.state)&&<>{' '}<a href={fileLink(scope,item.id,'source')}>Исходник</a></>}
      {role==='owner'&&!['queued','deleting'].includes(item.state)&&<details><summary>Удаление</summary><button type="button"
        className="button secondary" onClick={async()=>{
          const result=await mediaRemove(scope,item.id);
          if ('error' in result) setError(result.error);
          else {setNotice('Удаление запланировано после истечения ссылки на запись.');setError('');}
          router.refresh();
        }}>Удалить неиспользуемый файл</button></details>}
    </li>)}</ul>}
  </details>;
}
