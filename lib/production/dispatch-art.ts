import type { Board } from './multimedia';
import { drawFrame, frame, motionPlan } from './multimedia-render';
import { byline, sourceDate, subject } from './dispatch';
import type { Language, Source } from './press';

const ink='#15282c',paper='#fff5df',rust='#c84728',gold='#ffd07c',mint='#a5d6bd';
type Ctx=CanvasRenderingContext2D;

function print(c:Ctx,text:string,x:number,y:number,size:number,width:number,color=ink){
  c.font='bold '+size+'px Arial, sans-serif';
  c.textAlign='center';c.textBaseline='middle';c.fillStyle=color;
  c.fillText(text,x,y,width);
}
function dot(c:Ctx,x:number,y:number,r:number,color:string){
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill();
}
function sheet(c:Ctx,x:number,y:number,w:number,h:number,color:string){
  c.fillStyle=color;c.fillRect(x,y,w,h);
}
function path(c:Ctx,shape:string,color:string,stroke=0){
  if(stroke){c.lineWidth=stroke;c.strokeStyle=color;c.stroke(new Path2D(shape));}
  else {c.fillStyle=color;c.fill(new Path2D(shape));}
}

function illustration(c:Ctx,s:Source,i:number,t:number,lang:Language){
  const {width:w,height:h}=c.canvas;
  const drift=Math.sin(t*Math.PI*2),entry=Math.pow(1-Math.min(1,t*1.6),3);
  const bg=[rust,gold,mint,ink,'#edc0aa','#145348'][i];
  sheet(c,0,0,w,h,bg);
  c.save();
  c.translate(w/2,h*(i===0||i===5?.39:.5));
  const scale=Math.min(w/810,h/(i===0||i===5?1030:590));
  c.scale(scale,scale);
  const chart=s.kind==='rate'&&i===2;
  if(!chart)c.rotate((drift*.025)+[-.09,-.08,.04,.08,-.08,.06][i]);
  c.translate(0,entry*40);
  if(s.kind==='rate'&&i===1){
    sheet(c,-242,-151,520,357,ink);sheet(c,-259,-177,520,357,paper);
    sheet(c,-259,-177,520,83,rust);
    for(let n=0;n<6;n++)sheet(c,-209+76*n,-215,24,80,ink);
    print(c,s.points[0].date,0,52,77,470);
    path(c,'M-218 115 L'+(-217+(1-entry)*430)+' 115',rust,8);
  }else if(s.kind==='rate'&&i===3){
    dot(c,0,-12,251,gold);
    const x=180*entry;
    sheet(c,-301-x,-158,555,133,paper);
    sheet(c,-256+x,18,555,133,mint);
    for(const n of [0,5]){
      const row=s.points[n];
      print(c,row.date+'   /   '+row.quote+' '+s.unit,n===0?-25-x:21+x,n===0?-91:84,39,501);
    }
    print(c,'1 EUR',0,-209,38,190);
  }else if(s.kind==='rate'&&i===2){
    const values=s.points.map(p=>Number(p.quote)),min=Math.min(...values),max=Math.max(...values);
    const fg=ink,spot=rust,mark=5;
    print(c,'EUR  /  '+s.unit,0,-214,38,580,fg);
    for(let n=0;n<4;n++)sheet(c,-324,-92+68*n,648,1,fg);
    const x=(k:number)=>-305+122*k;
    const y=(k:number)=>max===min?0:103-180*(values[k]-min)/(max-min);
    c.lineWidth=12;c.lineJoin='round';c.strokeStyle=fg;c.beginPath();c.moveTo(x(0),y(0));
    const at=Math.min(5,1+6*t);
    for(let k=1;k<=5;k++){
      const d=Math.min(1,Math.max(0,at-k+1));
      c.lineTo(x(k-1)+122*d,y(k-1)+(y(k)-y(k-1))*d);
    }
    c.stroke();
    for(let k=0;k<=at;k++)dot(c,x(k),y(k),12,fg);
    if(mark<=at)dot(c,x(mark),y(mark),23+drift*4,spot);
    print(c,s.points[0].date,-206,212,33,240,fg);
    print(c,s.points[5].date,206,212,33,240,fg);
  }else if(i===0){
    dot(c,0,-24,286+12*drift,gold);
    if(s.kind==='rate'){
      dot(c,-92,26,183,ink);dot(c,-99,12,183,paper);print(c,'€',-99,18,240,285);
      c.translate(126+entry*80,92);dot(c,7,18,150,ink);dot(c,0,0,150,mint);print(c,s.unit,0,5,92,240);
    }else{
      // Folded paper house with a receipt tucked behind the roof.
      sheet(c,5,-225,160,262,ink);sheet(c,-10,-240,160,262,paper);
      for(let j=0;j<4;j++)sheet(c,16,-216+31*j,103-j%2*34,9,ink);
      path(c,'M-235 -5 L0 -154 L230 -5 V229 H-235 Z',ink);
      path(c,'M-255 -29 L-20 -178 L210 -29 V205 H-255 Z',paper);
      path(c,'M-298 -4 L-20 -205 L253 -4',ink,40);
      sheet(c,-180,16,92,90,rust);sheet(c,24,16,98,195,ink);
      dot(c,48,116,7,gold);
      c.translate(192+entry*86,131);dot(c,10,14,106,ink);dot(c,0,0,106,mint);
      print(c,'?',0,4,162,165);
    }
  }else if(i===1){
    sheet(c,-205+entry*70,-180,482,438,ink);sheet(c,-241,-216,482,438,paper);
    print(c,byline(s,lang),0,-138,58,420);
    sheet(c,-197,-86,394,7,ink);sheet(c,-197,-45,147,123,rust);
    for(let n=0;n<5;n++)sheet(c,-20,-45+27*n,217-25*(n%2),10,ink);
    print(c,sourceDate(s),0,146,50,391);
  }else if(i===2){
    sheet(c,-227,-212,378,454,ink);sheet(c,-244,-230,378,454,paper);
    for(let n=0;n<8;n++)sheet(c,-201,-176+48*n,293-62*(n%3),15,n===3?rust:ink);
    c.translate(44+drift*50+entry*135,-29+56*drift);
    path(c,'M84 72 L228 223',ink,56);dot(c,0,0,150,ink);dot(c,0,0,125,gold);
    print(c,'?',0,9,174,157);
  }else if(i===3){
    path(c,'M-115 231 L0 -29 L115 231 Z',mint);
    c.translate(0,-83);c.rotate(.12*drift-.07);
    sheet(c,-282,-9,564,18,paper);dot(c,0,0,34,rust);
    for(const side of [-1,1]){
      c.save();c.translate(side*218,0);c.rotate(-.12*drift+.07);
      path(c,'M-110 126 L0 0 L110 126',paper,6);
      path(c,'M-135 123 A137 116 0 0 0 135 123 Z',side===1?gold:paper);
      c.restore();
    }
  }else if(i===4){
    dot(c,0,0,245,paper);
    c.translate(0,15*drift);sheet(c,-260,-111,535,256,ink);sheet(c,-275,-126,535,256,rust);
    sheet(c,-244,-96,474,196,gold);
    dot(c,-172,0,55,paper);dot(c,155,0,55,paper);
    print(c,s.kind==='rate'?s.unit:'?',-5,6,94,189);
    c.translate(108+45*drift,97);dot(c,5,12,96,ink);dot(c,0,0,96,mint);
    path(c,'M-44 0 L-8 39 L55 -36',ink,22);
  }else{
    dot(c,0,-12,251+drift*17,rust);
    c.translate(-entry*147+drift*22,entry*110-18*drift);
    path(c,'M-329 -43 L292 -207 L20 246 L-52 76 Z',paper);
    path(c,'M-52 76 L292 -207 L-122 5 L-96 171 Z',gold);
    path(c,'M-52 76 L-96 171 L-26 136 Z',ink);
  }
  c.restore();
}

export function paintIssue(canvas:HTMLCanvasElement,art:HTMLCanvasElement,board:Board,source:Source,lang:Language,
  index:number,t:number,media?:HTMLCanvasElement) {
  const [, ,w,h]=motionPlan(board,index).rectangle;
  if(canvas.width!==frame.width||canvas.height!==frame.height)Object.assign(canvas,frame);
  if(art.width!==w||art.height!==h){art.width=w;art.height=h;}
  if(!media)illustration(art.getContext('2d',{alpha:false})!,source,index,t,lang);
  if(!drawFrame(canvas,board,index,media??art))throw Error('Слайд '+(index+1)+' не помещается. Выберите другую историю.');
  const c=canvas.getContext('2d')!;
  c.save();
  sheet(c,54,46,325,58,ink);
  print(c,(lang==='ru'?'ЧЕРНОВИК':'DRAFT')+'   /   0'+(index+1),216,77,29,292,paper);
  if(index===0||index===5){
    const tag=subject(source,lang).toUpperCase();
    const length=Math.min(585,tag.length*25+50);
    sheet(c,1026-length,46,length,58,ink);
    print(c,tag,1026-length/2,77,29,length-24,paper);
  }
  if(index===1)print(c,byline(source,lang)+'   /   '+sourceDate(source),544,1250,34,812);
  c.restore();
}
