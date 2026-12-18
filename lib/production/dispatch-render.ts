import { BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, MP4, Mp4OutputFormat, Output, QTFF, canEncodeVideo } from 'mediabunny';
import { strToU8, zipSync } from 'fflate';
import { fps, checkSources, shotDefaults } from './reel';
import { frame, motionPlan } from './multimedia-render';
import { paintIssue } from './dispatch-art';
import { issue, type Opening } from './dispatch';
import type { Language, Source } from './press';

const bitrate=3_800_000;
async function still(canvas:HTMLCanvasElement){
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw Error('Не удалось создать PNG. Проверьте свободную память.');
  return new Uint8Array(await blob.arrayBuffer());
}

async function clip(file:File,w:number,h:number,count:number,signal:AbortSignal,
  draw:(image:HTMLCanvasElement,k:number)=>Promise<void>){
  const input=new Input({formats:[MP4,QTFF],source:new BlobSource(file)});
  try{
    const track=await input.getPrimaryVideoTrack();
    if(!track||!await track.canDecode())throw Error('Браузер не читает этот клип. Попробуйте H.264.');
    const first=await track.getFirstTimestamp();
    const available=shotDefaults((await track.computeDuration())-first,await track.getDisplayWidth(),await track.getDisplayHeight());
    if(available.sourceFrames<count)throw Error('Нужны клипы длиной от четырёх секунд.');
    const video=new CanvasSink(track,{width:w,height:h,fit:'cover',poolSize:1});
    const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h});
    const ctx=canvas.getContext('2d',{alpha:false})!;
    let k=0;
    for await(const image of video.canvasesAtTimestamps(Array.from({length:count},(_,n)=>first+n/fps))){
      signal.throwIfAborted();
      if(!image)throw Error('Не удалось прочитать кадр.');
      ctx.drawImage(image.canvas,0,0);
      await draw(canvas,k++);
    }
    if(k!==count)throw Error('Запись короче выбранного фрагмента.');
  }finally{input.dispose();}
}

// Process just one 4:5 scene at a time. No upload or server-side encoder is needed.
export async function renderIssue(source:Source,lang:Language,opening:Opening,clips:File[],signal:AbortSignal,
  progress:(value:number)=>void,pngOnly=false){
  checkSources(clips);
  const {board,title,body}=issue(source,lang,opening);
  if(clips.length>board.scenes.length)throw Error('Выберите до шести видео.');
  const canvas=Object.assign(document.createElement('canvas'),frame),art=document.createElement('canvas');
  const files:Record<string,Uint8Array>={'draft.txt':strToU8(title+'\n\n'+body)};
  const slides:Blob[]=[];
  const encode=!pngOnly && !!window.VideoEncoder && await canEncodeVideo('avc',{...frame,bitrate});
  if(!encode&&clips.length)throw Error('Видео недоступно. Уберите клипы для сборки PNG.');
  try{
    for(const [i,scene] of board.scenes.entries()){
      signal.throwIfAborted();
      const name='draft-'+String(i+1).padStart(2,'0');
      if(!encode){
        paintIssue(canvas,art,board,source,lang,i,1);
        const png=await still(canvas);
        files[name+'.png']=png;
        slides.push(new Blob([png],{type:'image/png'}));
        progress(Math.floor((i+1)*99/board.scenes.length));
        continue;
      }
      const output=new Output({format:new Mp4OutputFormat({fastStart:'in-memory'}),target:new BufferTarget()});
      const video=new CanvasSource(canvas,{codec:'avc',bitrate,keyFrameInterval:2});
      output.addVideoTrack(video,{frameRate:fps});
      try{
        await output.start();
        const count=scene.duration*fps;
        const add=async(media:HTMLCanvasElement|undefined,k:number)=>{
          signal.throwIfAborted();
          paintIssue(canvas,art,board,source,lang,i,k/(count-1),media);
          await video.add(k/fps,1/fps,{keyFrame:!k});
          if(k%6===0)progress(Math.floor((i+k/count)*99/board.scenes.length));
        };
        if(clips[i]){
          const [, ,w,h]=motionPlan(board,i).rectangle;
          await clip(clips[i],w,h,count,signal,add);
        }else for(let k=0;k<count;k++)await add(undefined,k);
        await output.finalize();
        if(!output.target.buffer?.byteLength)throw Error('Видеокодек не вернул MP4.');
        const bytes=new Uint8Array(output.target.buffer);
        files[name+'.mp4']=bytes;
        files[name+'.png']=await still(canvas);
        slides.push(new Blob([bytes],{type:'video/mp4'}));
      }catch(error){await output.cancel().catch(()=>undefined);throw error;}
    }
    signal.throwIfAborted();
    const archive=zipSync(files,{level:0});
    return {slides,zip:new Blob([Uint8Array.from(archive)],{type:'application/zip'}),encode};
  }finally{canvas.width=art.width=0;}
}
