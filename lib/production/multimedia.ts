export const layouts = ['portrait-hook','fullscreen','editorial-light','editorial-dark','video-first','data-story','reflection','closing'] as const;
export const roles = ['Hook','Context','Story','Evidence','Data','Reflection','Conclusion','CTA'] as const;
export const palette = { ink:'#121212', paper:'#F4F1E8', midnight:'#142433', graphite:'#303234', accent:'#B85C48' };
export type Asset = { id:string; name:string; tags:string; rights:string; mime:string; width:number; height:number; seconds:number; cleared:boolean };
export type Scene = { id:string; role:typeof roles[number]; layout:typeof layouts[number]; title:string; body:string;
  emphasis:string; caption:string; source:string; asset:string; x:number; y:number; zoom:number;
  start:number; duration:number; shade:number; sound:boolean; metric:number|null };
export type Board = { version:1; edition?:'field-notes'; brandVersion:number; palette:typeof palette; scenes:Scene[]; series:string; episode:string };
export const emptyScene = (id:string):Scene => ({ id, role:'Story', layout:'editorial-light', title:'', body:'', emphasis:'', caption:'',
  source:'', asset:'', x:.5,y:.5,zoom:1,start:0,duration:3,shade:.72,sound:false,metric:null });
export const emptyBoard = ():Board => ({ version:1, edition:'field-notes', brandVersion:1, palette, scenes:[emptyScene('scene-1')], series:'', episode:'' });
export const assetId = (value:unknown):value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const text = (value:unknown, max:number):value is string => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
const bounded = (value:unknown,min:number,max:number) => typeof value === 'number' && Number.isFinite(value) && value>=min && value<=max;
export function parseBoard(raw:string):Board {
  if (raw.length > 32000) throw new Error('Раскадровка слишком большая.');
  const data = JSON.parse(raw);
  if (!data || data.version !== 1 || (data.edition !== undefined && data.edition !== 'field-notes') || !Number.isSafeInteger(data.brandVersion) || !bounded(data.brandVersion,1,2147483647) ||
    !data.palette || !Object.keys(palette).every(key => /^#[0-9a-f]{6}$/i.test(data.palette[key])) ||
    !Array.isArray(data.scenes) || data.scenes.length < 1 || data.scenes.length > 10 ||
    !text(data.series,36) || (data.series && !assetId(data.series)) || !text(data.episode,120)) {
    throw new Error('Проверьте версию схемы, палитру и количество сцен.');
  }
  const ids = new Set<string>();
  const scenes = data.scenes.map((s:Scene) => {
    if (!s || !text(s.id,40) || !/^[a-z0-9_-]+$/i.test(s.id) || ids.has(s.id) ||
      !roles.includes(s.role) || !layouts.includes(s.layout) || !text(s.title,84) || !text(s.body,200) ||
      !text(s.emphasis,40) || (s.emphasis && !s.title.includes(s.emphasis)) || !text(s.caption,90) ||
      !text(s.source,500) || (s.source && !/^https:\/\/[^/@\s#?]+(?:\/[^\s#?]*)?$/u.test(s.source)) ||
      !text(s.asset,36) || (s.asset && !assetId(s.asset)) || !bounded(s.x,0,1) || !bounded(s.y,0,1) ||
      !bounded(s.zoom,1,2.5) || !bounded(s.start,0,30) || !bounded(s.duration,1,8) || !bounded(s.shade,.67,.9) ||
      typeof s.sound !== 'boolean' || (s.metric !== null && (!Number.isSafeInteger(s.metric) || !bounded(s.metric,1,30)))) {
      throw new Error('Проверьте текст, источник, медиа и кадрирование сцены.');
    }
    ids.add(s.id);
    const {id,role,layout,title,body,emphasis,caption,source,asset,x,y,zoom,start,duration,shade,sound,metric} = s;
    return {id,role,layout,title,body,emphasis,caption,source,asset,x,y,zoom,start,duration,shade,sound,metric};
  });
  const {ink,paper,midnight,graphite,accent} = data.palette;
  return {version:1,...(data.edition ? {edition:'field-notes' as const} : {}),brandVersion:data.brandVersion,palette:{ink,paper,midnight,graphite,accent},scenes,series:data.series,episode:data.episode};
}

export function ratio(first:string,second:string) {
  const l = (color:string) => [1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4)
    .reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
  const a=l(first), b=l(second);
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
}
export function issues(board:Board, assets:Asset[]) {
  const errors:string[]=[];
  if (board.scenes.length<6) errors.push('Для приёмки нужно 6–10 сцен.');
  if ([board.palette.ink,board.palette.midnight,board.palette.graphite].some(color=>ratio(board.palette.paper,color)<4.5)) {
    errors.push('Контраст текста и фона ниже 4,5:1.');
  }
  board.scenes.forEach((s,i)=>{
    const asset=assets.find(a=>a.id===s.asset);
    if (!s.title.trim() || !asset?.cleared) errors.push('Сцена '+(i+1)+' — нужен заголовок и проверенное медиа.');
    if (asset?.mime==='video/mp4' && s.start+s.duration>asset.seconds+.01) errors.push('Сцена '+(i+1)+' — фрагмент выходит за пределы видео.');
    if ((s.role==='Evidence'||s.role==='Data')&&!s.source&&!s.metric) errors.push('Сцена '+(i+1)+' — нужен источник.');
  });
  return errors;
}
export function storyPrompt(language:'en'|'ru', brand:Pick<Board,'edition'|'brandVersion'|'palette'>=emptyBoard()) {
  const {edition,brandVersion,palette}=brand;
  return JSON.stringify({
    instructions:['Draft 6–10 documentary scenes about one person or concrete event. Use one idea per scene.',
      language==='en'?'Write the captions in English.':'Write the captions in Russian.',
      'Use only supplied facts. Leave asset and metric empty (empty string and null respectively). Do not invent sources or footage.',
      'Keep the selected edition, palette and brand version. Return only the storyboard JSON.'],
    roles,layouts,schema:{...emptyBoard(),edition,brandVersion,palette},
  },null,2);
}
