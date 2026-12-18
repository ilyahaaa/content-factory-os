'use client';

import { useEffect, useRef, useState } from 'react';
import { featureFor, styles, type Cover } from '../../lib/production/edition';
import { verifyReelRelease } from '../../lib/production/reel';

const palettes=[
  ['#f5eedb','#132d2a','#e77945','#fbd473'],
  ['#122d36','#fffae8','#5d9bb2','#ffd47d'],
  ['#e86d4c','#221b1d','#872c37','#fff0cf'],
];

// Draw at a fixed size in design coordinates. Calendar previews use fewer pixels.
function paint(c:HTMLCanvasElement,cover:Cover,draft:boolean) {
  const ctx=c.getContext('2d');
  const meta=featureFor(cover.title);
  if(!ctx || !meta) throw new Error('Предпросмотр недоступен.');
  const {style,hook}=cover;
  const [paper,ink,accent,light]=palettes[style];
  ctx.setTransform(c.width/360,0,0,c.height/640,0,0);
  ctx.lineWidth=1;
  ctx.fillStyle=paper;ctx.fillRect(0,0,360,640);
  const dark='#172527';
  function draw(d:string,fill:string,stroke=true){
    if (!ctx) return;
    const path=new Path2D(d);
    ctx.fillStyle=fill;ctx.fill(path);
    if(stroke){ctx.strokeStyle=dark;ctx.lineWidth=3;ctx.stroke(path);}
  }
  ctx.lineJoin='round';
  ctx.textAlign=style===1?'center':'left';
  const x=style===1?180:30;
  ctx.fillStyle=ink;
  ctx.font='bold 12px Arial,sans-serif';
  ctx.fillText(meta.series.toLocaleUpperCase('ru'),x,84);
  ctx.fillRect(30,99,300,1);
  let fitted=false;
  for(let size=50;size>=24;size--){
    ctx.font=style===0 ? 'bold '+size+'px Georgia,serif' :
      (style===1?'italic bold '+size+'px Georgia,serif':'bold '+size+'px Arial,sans-serif');
    let line=''; const lines:string[]=[];
    for(const word of hook.split(' ')){
      const next=line?line+' '+word:word;
      if (line && ctx.measureText(next).width>298){lines.push(line);line=word;}
      else line=next;
    }
    lines.push(line);
    if(lines.length*size*1.05>173 || lines.some(l=>ctx.measureText(l).width>298)) continue;
    const y=style===1?437:210;
    lines.forEach((s,i)=>ctx.fillText(s,x,y+(i-(lines.length-1)/2)*size*1.05+size*.31));
    fitted=true;break;
  }
  if(!fitted) {
    throw new Error('Сократите первый титр для обложки.');
  }

  ctx.save();
  ctx.translate(180,style===1?229:405);
  ctx.rotate(style===2 ? .18 : -.14);
  ctx.fillStyle=accent;
  ctx.beginPath();ctx.arc(4,0,104,0,Math.PI*2);ctx.fill();
  ctx.fillStyle=paper;
  for(let y=-72;y<=75;y+=8) for(let x=45;x<=145;x+=8) {
    if((x-78)**2+y*y<64**2){ctx.beginPath();ctx.arc(x,y,1.3,0,Math.PI*2);ctx.fill();}
  }
  ctx.fillStyle=dark;
  ctx.beginPath();ctx.ellipse(-4,64,111,12,0,0,Math.PI*2);ctx.fill();
  if(meta.motif==='bread'){
    draw('M-122 17 C-117 -30 -19 -67 65 -52 Q129 -46 118 -6 C106 56 -42 74 -106 49 Q-128 41 -122 17Z',light);
    draw('M-120 23 Q-21 56 118 -5 C98 50 -30 67 -102 48 Q-122 42 -120 23Z','#b55b32');
    for(let i=0;i<4;i++){
      ctx.save();ctx.translate(-84+i*42,-15-Math.sin(i*.65)*32);
      draw('M0 0 Q29 -9 36 36 Q13 12 0 0Z','#fff2c9');ctx.restore();
    }
  }else if(meta.motif==='coffee'){
    draw('M-111 40 Q-12 55 105 40 Q77 77 -74 61Z',light);
    draw('M55 -30 C134 -58 120 37 52 21 L54 8 C96 16 112 -34 55 -14Z',light);
    draw('M-82 -39 C-79 84 54 74 68 -39Z','#ffffea');
    draw('M-82 -39 C-82 -68 68 -68 68 -39 C68 -11 -82 -11 -82 -39Z',dark);
    draw('M-38 -43 Q-5 -54 23 -43 Q-10 -40 -29 -35Z',light,false);
  }else if(meta.motif==='bag'){
    draw('M-71 -40 L69 -40 L96 64 L-91 64Z',light);
    draw('M69 -40 L96 64 L52 64Z','#c57c3b');
    draw('M-43 -27 C-37 -115 39 -111 32 -27 L19 -27 C24 -88 -29 -88 -30 -27Z',light);
    draw('M-43 0 H26 V33 H-43Z','#fff9ec');
    ctx.fillStyle=dark;
    for(let i=-38;i<23;i+=4)ctx.fillRect(i,6,i%3===0?3:1,20);
  }else if(meta.motif==='film'){
    draw('M-85 -41 L55 -41 L55 58 L-85 58Z',light);
    draw('M55 -13 L106 -37 L106 45 L55 20Z',light);
    draw('M-32 -19 L7 6 L-32 31Z',dark);
    for(const i of [-52,18]) {
      ctx.fillStyle=dark;ctx.beginPath();ctx.arc(i,-66,32,0,Math.PI*2);ctx.fill();
      ctx.fillStyle=light;ctx.beginPath();ctx.arc(i,-66,14,0,Math.PI*2);ctx.fill();
    }
  }else if(meta.motif==='ticket'){
    draw('M-111 -41 L62 -41 L112 5 L62 55 H-111Z',light);
    ctx.fillStyle=dark;ctx.font='bold 92px Georgia,serif';ctx.textAlign='center';ctx.fillText('%',-28,36);
    ctx.beginPath();ctx.arc(73,5,9,0,Math.PI*2);ctx.fill();
  }else{
    draw('M-97 -56 L97 -56 V63 H-97Z',light);
    draw('M-97 63 L0 -10 L97 63Z',light);
    draw('M-97 -56 L0 21 L97 -56Z','#fffaee');
    draw('M-15 12 Q0 -10 15 12 Q21 34 0 34 Q-21 34 -15 12Z',accent);
  }
  ctx.restore();
  ctx.fillStyle=ink;ctx.fillRect(30,542,300,1);
  ctx.font='bold 12px Arial,sans-serif';
  ctx.fillText(draft?'ЧЕРНОВИК':'ДЕНЬГИ В ОБЫЧНОЙ ЖИЗНИ',x,569);
}

export function Jacket({cover,small=false}:{cover:Cover;small?:boolean}){
  const ref=useRef<HTMLCanvasElement>(null);
  const {title,hook,style}=cover;
  useEffect(()=>{
    const canvas=ref.current!;
    try{paint(canvas,{title,hook,style},true);canvas.hidden=false;}
    catch{canvas.hidden=true;}
  },[title,hook,style,small]);
  return <><canvas ref={ref} className="story-art" width={small?180:540} height={small?320:960}
    role="img" aria-label={styles[style]+' · '+hook}/><small className="art-error">Проверьте длину титра.</small></>;
}

export function CoverDownload({cover,release,body,revision}:{cover:Cover;release:string|null;body:string;revision:number}){
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function download(){
    setBusy(true);setError('');
    try {
      if(release) await verifyReelRelease(release,body);
      const canvas=document.createElement('canvas');
      canvas.width=1080;canvas.height=1920;
      paint(canvas,cover,!release);
      const link=document.createElement('a');
      link.href=canvas.toDataURL('image/png');
      if(!link.href.startsWith('data:image/png'))throw new Error('Не удалось собрать PNG.');
      link.download='cover-'+(release?'':'draft-')+'v'+revision+'.png';
      document.body.appendChild(link);
      link.click();link.remove();
    }catch{setError('Проверьте длину первого титра, текущую версию и готовность к выпуску.');}
    finally{setBusy(false);}
  }
  return <details className="audit cover-download">
    <summary>Обложка ролика · {styles[cover.style]}</summary>
    <Jacket cover={cover}/>
    <button className="button secondary" type="button" onClick={()=>void download()} disabled={busy}>
      {release?'Скачать обложку PNG':'Скачать пробную обложку PNG'}</button>
    {error && <p role="alert">{error}</p>}
  </details>;
}
