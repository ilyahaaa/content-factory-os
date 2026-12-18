import type { Board, Scene } from './multimedia';
import { minorText, type PublicReport } from '../stage/storytelling';

export const frame = { width:1080,height:1350 };
type Box = readonly [number,number,number,number];
const full:Box=[0,0,1080,1350];
type Composition = { media:Box; x:number; y:number; w:number; bottom:number; dark:boolean; overlay?:boolean; serif?:boolean; size:number };
const geometry: Record<Scene['layout'], Composition> = {
  'portrait-hook':{media:full,x:82,y:752,w:900,bottom:1215,dark:true,overlay:true,serif:true,size:112},
  fullscreen:{media:full,x:80,y:300,w:790,bottom:833,dark:true,overlay:true,size:90},
  'editorial-light':{media:[68,630,944,600],x:72,y:155,w:920,bottom:594,dark:false,serif:true,size:89},
  'editorial-dark':{media:[72,620,936,610],x:72,y:159,w:900,bottom:584,dark:true,size:89},
  'video-first':{media:[0,0,1080,740],x:76,y:835,w:922,bottom:1258,dark:false,size:87},
  'data-story':{media:[613,133,400,1082],x:68,y:225,w:492,bottom:1155,dark:true,size:73},
  reflection:{media:[70,124,940,684],x:72,y:885,w:914,bottom:1258,dark:false,serif:true,size:84},
  closing:{media:[522,0,558,1350],x:64,y:340,w:410,bottom:1208,dark:true,serif:true,size:75},
};
const fieldNotes: Record<Scene['layout'], Composition> = {
  ...geometry,
  fullscreen:{media:full,x:78,y:935,w:860,bottom:1258,dark:true,overlay:true,serif:true,size:86},
  'editorial-light':{media:[165,518,845,662],x:78,y:132,w:884,bottom:490,dark:false,serif:true,size:90},
  'editorial-dark':{media:[0,110,1080,708],x:80,y:916,w:875,bottom:1266,dark:true,serif:true,size:86},
  'video-first':{media:[0,0,1080,821],x:78,y:912,w:912,bottom:1280,dark:false,serif:true,size:91},
  'data-story':{media:[630,0,450,1350],x:70,y:220,w:505,bottom:1258,dark:false,serif:true,size:86},
  reflection:{media:[80,84,880,740],x:120,y:916,w:820,bottom:1266,dark:false,serif:true,size:78},
  closing:{media:[524,0,556,1350],x:68,y:713,w:397,bottom:1295,dark:true,serif:true,size:66},
};

function composition(board:Board,scene:Scene) {
  return (board.edition==='field-notes'?fieldNotes:geometry)[scene.layout];
}

export function motionPlan(board:Board,index:number) {
  const scene=board.scenes[index];
  return {
    version:1, rectangle:composition(board,scene).media,
    x:scene.x,y:scene.y,zoom:scene.zoom,start:scene.start,duration:scene.duration,sound:scene.sound,
  };
}

type Media = HTMLVideoElement|HTMLImageElement|HTMLCanvasElement;
export type Metric = PublicReport['metrics'][number];

function wrap(ctx:CanvasRenderingContext2D, take:string, width:number) {
  const lines:string[]=[];
  for (const word of take.trim().split(/\s+/u)) {
    if (!word) continue;
    const previous=lines.at(-1);
    if (previous && ctx.measureText(previous+' '+word).width<=width) lines[lines.length-1]=previous+' '+word;
    else lines.push(word);
  }
  return {lines,over:lines.some(line=>ctx.measureText(line).width>width)};
}

function drawMedia(ctx:CanvasRenderingContext2D, media:Media, scene:Scene, box:Box) {
  const [x,y,w,h]=box;
  const sw=media instanceof HTMLVideoElement?media.videoWidth:media instanceof HTMLImageElement?media.naturalWidth:media.width;
  const sh=media instanceof HTMLVideoElement?media.videoHeight:media instanceof HTMLImageElement?media.naturalHeight:media.height;
  if (!sw||!sh) return;
  const scale=Math.max(w/sw,h/sh)*scene.zoom;
  ctx.save();
  ctx.beginPath(); ctx.rect(x,y,w,h); ctx.clip();
  ctx.drawImage(media,x-(sw*scale-w)*scene.x,y-(sh*scale-h)*scene.y,sw*scale,sh*scale);
  ctx.restore();
}

export function drawFrame(canvas:HTMLCanvasElement, board:Board, index:number, media?:Media, metric?:Metric, layer=false) {
  const scene=board.scenes[index], ctx=canvas.getContext('2d',{alpha:layer});
  if (!ctx || !scene) return false;
  const g=composition(board,scene), {ink,paper,accent,midnight,graphite}=board.palette;
  const editorial=board.edition==='field-notes'&&scene.layout!=='portrait-hook';
  const bg=g.dark?(scene.layout==='closing'?graphite:midnight):paper;
  const fg=g.dark?paper:ink;
  ctx.fillStyle=bg; ctx.fillRect(0,0,1080,1350);
  if (layer) ctx.clearRect(...g.media);
  else if (media) drawMedia(ctx,media,scene,g.media);
  if (g.overlay) {
    const portrait=scene.layout==='portrait-hook'||editorial;
    const shade=ctx.createLinearGradient(0,portrait?130:1080,0,portrait?1060:260);
    shade.addColorStop(0,'rgba(0,0,0,0.07)'); shade.addColorStop(.48,'rgba(0,0,0,.40)');
    shade.addColorStop(1,'rgba(0,0,0,'+scene.shade+')');
    ctx.fillStyle=shade; ctx.fillRect(0,0,1080,1350);
  }
  const family=g.serif?'Georgia, serif':'Arial, sans-serif';
  let size=g.size;
  ctx.font='bold '+size+'px '+family;
  let title=wrap(ctx,scene.title,g.w);
  while ((title.over || title.lines.length>(g.w<500?4:3)) && size>55) {
    size-=3; ctx.font='bold '+size+'px '+family; title=wrap(ctx,scene.title,g.w);
  }
  const titleLeading=Math.round(size*1.03);
  const bodyTop=g.y+title.lines.length*titleLeading+24;
  ctx.font='40px Arial, sans-serif';
  const body=wrap(ctx,scene.body,g.w);
  const statHeight=metric?(editorial?155:135):0;
  const footer=bodyTop+body.lines.length*53+statHeight;
  const accepted=(layer||!!media) && !!title.lines.length && !title.over && !body.over && footer<=g.bottom;

  if (!editorial) {
    ctx.fillStyle=accent; ctx.fillRect(g.x,g.y-42,56,7);
  }
  ctx.textBaseline='top'; ctx.fillStyle=fg; ctx.font='bold '+size+'px '+family;
  title.lines.forEach((line,i)=>{
    const y=g.y+i*titleLeading;
    ctx.fillText(line,g.x,y);
    const start=scene.emphasis?line.indexOf(scene.emphasis):-1;
    if (!editorial && start>=0) {
      const left=ctx.measureText(line.slice(0,start)).width;
      ctx.fillStyle=accent; ctx.fillRect(g.x+left,y+size*.96,ctx.measureText(scene.emphasis).width,6); ctx.fillStyle=fg;
    }
  });
  ctx.font='40px Arial, sans-serif';
  body.lines.forEach((line,i)=>ctx.fillText(line,g.x,bodyTop+i*53));
  if (metric) {
    const y=bodyTop+body.lines.length*53+12;
    const units=metric.currency==='%'||metric.currency==='JPY'?metric.amount:minorText(metric.amount);
    ctx.font=editorial?'bold 88px Georgia, serif':'bold 67px Arial, sans-serif';
    const value=units+' '+metric.currency;
    if (ctx.measureText(value).width>g.w) return false;
    ctx.fillText(value,g.x,y);
    if (metric.currency==='%') {
      const extent=Math.min(Math.abs(Number(metric.amount)),100);
      const axisY=y+(editorial?111:91);
      ctx.fillStyle=fg; ctx.fillRect(g.x,axisY,g.w,2);
      ctx.fillStyle=accent; ctx.fillRect(g.x+g.w/2+(Number(metric.amount)<0?-g.w*extent/200:0),axisY-7,g.w*extent/200,15);
      if (editorial) {ctx.fillStyle=fg; ctx.fillRect(g.x+g.w/2,axisY-10,2,21);}
    }
  }
  if (scene.caption && (layer||media)) {
    const [x,y,w,h]=g.media;
    ctx.font='26px Arial, sans-serif';
    const caption=wrap(ctx,scene.caption,w-52);
    const height=caption.lines.length*34+23;
    ctx.fillStyle='rgba(0,0,0,.82)'; ctx.fillRect(x+12,y+h-height-12,w-24,height);
    ctx.fillStyle='#fff'; caption.lines.forEach((line,i)=>ctx.fillText(line,x+26,y+h-height+i*34));
    if (caption.over || (g.overlay && footer>y+h-height-12)) return false;
  }
  return accepted;
}

export async function loadMedia(url:string, video:boolean, start:number) {
  if (!video) {
    const image=new Image();
    image.crossOrigin='anonymous'; image.src=url; await image.decode(); return image;
  }
  const element=document.createElement('video');
  element.crossOrigin='anonymous'; element.playsInline=true; element.muted=true; element.preload='auto';
  const ready=new Promise<void>((resolve,reject)=>{
    element.addEventListener('loadeddata',()=>resolve(),{once:true});
    element.addEventListener('error',()=>reject(new Error('Видео не открылось.')),{once:true});
  });
  element.src=url; await ready;
  await seek(element,start);
  return element;
}
export async function seek(media:HTMLVideoElement, time:number) {
  if (Math.abs(media.currentTime-time)<.015) return;
  await new Promise<void>((resolve,reject)=>{
    const cleanup=()=>{media.removeEventListener('seeked',done); clearTimeout(timer);};
    const done=()=>{cleanup(); resolve();};
    const timer=window.setTimeout(()=>{cleanup(); reject(new Error('Не удалось выбрать кадр.'));},5000);
    media.addEventListener('seeked',done,{once:true}); media.currentTime=time;
  });
}

export async function recordFrame(canvas:HTMLCanvasElement, media:HTMLVideoElement, scene:Scene, redraw:()=>void) {
  if (typeof MediaRecorder==='undefined') throw new Error('Этот браузер не поддерживает запись видео.');
  const mime=['video/mp4','video/webm;codecs=vp9,opus','video/webm'].find(type=>MediaRecorder.isTypeSupported(type));
  if (!mime) throw new Error('Браузер не предоставил кодек для записи.');
  await seek(media,scene.start);
  const stream=canvas.captureStream(24);
  let audio:AudioContext|undefined;
  try {
    if (scene.sound) {
      audio=new AudioContext();
      const destination=audio.createMediaStreamDestination();
      audio.createMediaElementSource(media).connect(destination);
      destination.stream.getAudioTracks().forEach(track=>stream.addTrack(track));
      media.muted=false;
      await audio.resume();
    }
    const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:2_500_000});
    const chunks:Blob[]=[];
    const stopped=new Promise<Blob>((resolve,reject)=>{
      recorder.ondataavailable=event=>{if(event.data.size) chunks.push(event.data);};
      recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType}));
      recorder.onerror=()=>reject(new Error('Браузер не завершил запись.'));
    });
    redraw();
    await media.play();
    recorder.start();
    const end=performance.now()+scene.duration*1000;
    await new Promise<void>(resolve=>{
      const tick=()=>{redraw(); if(performance.now()>=end) resolve(); else requestAnimationFrame(tick);};
      tick();
    });
    recorder.stop(); return await stopped;
  } finally {
    media.pause(); stream.getTracks().forEach(track=>track.stop()); if(audio) await audio.close();
  }
}
