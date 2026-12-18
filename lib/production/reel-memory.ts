// Session-only key and edit list. The persistent cache contains ciphertext with
// random names, no originals, filenames, captions, account IDs or approvals.
import type { Clip } from './reel-render.ts';
import { checkSources, type CaptionPosition, type Shot, timeline } from './reel.ts';

const cacheName = 'astra-cuts-v1';
const lifetime = 12 * 60 * 60 * 1000;
const keyFor = (scope:string)=>'astra.cut.'+scope;
type SavedShot = Shot & {url:string; iv:number[]};
type RecordData = {key:number[]; shots:SavedShot[]; revision:number; position:CaptionPosition; sound:boolean; expires:number};
const getKey=(bytes:number[])=>crypto.subtle.importKey('raw',new Uint8Array(bytes),'AES-GCM',false,['encrypt','decrypt']);

function read(scope:string) {
  const raw=sessionStorage.getItem(keyFor(scope));
  if(!raw) return;
  return JSON.parse(raw) as RecordData;
}

export async function forgetCut(scope:string) {
  const record=read(scope);
  sessionStorage.removeItem(keyFor(scope));
  if(!record) return;
  const store=await caches.open(cacheName);
  for (const cut of record.shots) await store.delete(cut.url);
}

export async function resumeCut(scope:string, revision:number) {
  const record=read(scope);
  if (!record) return null;
  if (record.expires<=Date.now() || record.revision!==revision) {
    await forgetCut(scope);return null;
  }
  const store=await caches.open(cacheName);
  const key=await getKey(record.key);
  const {inspectClip}=await import('./reel-render');
  const clips:Clip[]=[];
  for(const shot of record.shots) {
    const response=await store.match(shot.url);
    if(!response) throw new Error('Временная копия недоступна.');
    const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(shot.iv)},key,await response.arrayBuffer());
    const file=new File([data],'clip.mp4',{type:'video/mp4'});
    const clip=await inspectClip(file);
    clips.push({...clip,start:shot.start,frames:shot.frames,zoom:shot.zoom,focus:shot.focus,id:shot.url.split('/').pop()!});
  }
  checkSources(clips.map(c=>c.file));
  if(clips.length>1) timeline(clips);
  return {clips,position:record.position,sound:record.sound};
}

export async function rememberCut(scope:string, revision:number, clips:Clip[], position:CaptionPosition, sound:boolean, signal:AbortSignal) {
  const previous=read(scope);
  const key=previous?.key ?? Array.from(crypto.getRandomValues(new Uint8Array(32)));
  const aes=await getKey(key);
  const shots:SavedShot[]=[];
  const store=await caches.open(cacheName);
  // Expire abandoned ciphertext even if its tab was closed without cleanup.
  for(const entry of await store.keys()){
    const stamp=Number(new URL(entry.url).pathname.split('/').at(-2));
    if(stamp+lifetime<=Date.now()) await store.delete(entry);
  }
  const added:string[]=[];
  const created=Date.now();
  try {
    for(const {id,file,sourceFrames,start,frames,zoom,focus} of clips){
      signal.throwIfAborted();
      const old=previous?.shots.find(s=>s.url.endsWith('/'+id));
      let url=old?.url;
      let iv=old?.iv;
      if(!url || !iv || !await store.match(url)){
        iv=Array.from(crypto.getRandomValues(new Uint8Array(12)));
        url=new URL('/.astra-local/'+created+'/'+id,location.origin).href;
        const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:new Uint8Array(iv)},aes,await file.arrayBuffer());
        signal.throwIfAborted();
        await store.put(url,new Response(cipher));
        added.push(url);
      }
      shots.push({url,iv,sourceFrames,start,frames,zoom,focus});
    }
    signal.throwIfAborted();
    const record:RecordData={key,shots,position,sound,revision,expires:previous?.expires ?? created+lifetime};
    sessionStorage.setItem(keyFor(scope),JSON.stringify(record));
  } catch(e) {
    await Promise.all(added.map(url=>store.delete(url)));
    throw e;
  }
  for(const old of previous?.shots ?? []) if(!shots.some(s=>s.url===old.url)) await store.delete(old.url);
}
