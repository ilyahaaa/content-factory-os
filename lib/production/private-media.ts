export const privateBucket = 'cfos-private-media';
export const maxPrivateSource = 48_000_000;
export const mediaKey = (tenant:string,project:string,id:string,leaf:'source'|'preview'|'render.mp4') => [tenant,project,id,leaf].join('/');
const sourceTypes = new Set(['image/jpeg','image/png','image/heic','image/heif','video/mp4','video/quicktime']);
const extensionTypes:Record<string,string> = {jpeg:'image/jpeg',jpg:'image/jpeg',png:'image/png',heic:'image/heic',heif:'image/heif',
  mov:'video/quicktime',mp4:'video/mp4',m4v:'video/mp4'};

export function sourceMime(name:string,type:string) {
  const normalized=type.toLowerCase();
  if (sourceTypes.has(normalized)) return normalized;
  if (normalized==='image/heic-sequence') return 'image/heic';
  if (normalized==='image/heif-sequence') return 'image/heif';
  if (normalized && normalized!=='application/octet-stream') return null;
  return extensionTypes[name.split('.').at(-1)?.toLowerCase()??'']??null;
}
export function tusEndpoint(origin:string) {
  const url=new URL(origin);
  const hosted=url.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/u);
  if (hosted) url.hostname=hosted[1]+'.storage.supabase.co';
  return new URL('/storage/v1/upload/resumable/sign',url).href;
}
