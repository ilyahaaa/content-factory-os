const chunkSize=6*1024*1024;
const version='1.0.0';

export class UploadGrantExpired extends Error {}

function assertGrant(status:number) {
  if (status===401||status===403) throw new UploadGrantExpired('Ссылка на запись истекла. Нажмите «Повторить».');
}

export type UploadGrant={endpoint:string;key:string;token:string;bucket:string;path:string;mime:string};

function metadata(value:string) {
  return btoa(Array.from(new TextEncoder().encode(value),code=>String.fromCharCode(code)).join(''));
}

function offset(response:string|null, size:number) {
  if (!response || !/^\d+$/.test(response)) throw new Error('Не удалось подтвердить смещение загрузки.');
  const value=Number(response);
  if (!Number.isSafeInteger(value) || value<0 || value>size) throw new Error('Storage вернул неверное смещение.');
  return value;
}

export async function uploadPrivateMedia(file:File, grant:UploadGrant, state:{location?:string},
  progress:(bytes:number)=>void) {
  const headers={'Tus-Resumable':version,'x-signature':grant.token,apikey:grant.key};
  const base=new URL(grant.endpoint);
  if (!state.location) {
    const tags={bucketName:grant.bucket,objectName:grant.path,contentType:grant.mime,cacheControl:'0'};
    const response=await fetch(base,{method:'POST',headers:{...headers,'Upload-Length':String(file.size),
      'Upload-Metadata':Object.entries(tags).map(([key,value])=>key+' '+metadata(value)).join(',')},
      signal:AbortSignal.timeout(30000)});
    assertGrant(response.status);
    const location=response.headers.get('Location');
    if (!response.ok || !location) throw new Error('Storage не открыл загрузку. Попробуйте ещё раз.');
    const target=new URL(location,base);
    if (target.origin!==base.origin || !target.pathname.startsWith(base.pathname+'/')) throw new Error('Storage вернул неверный адрес.');
    state.location=target.href;
  }

  const target=state.location;
  const check=await fetch(target,{method:'HEAD',headers,cache:'no-store',signal:AbortSignal.timeout(30000)});
  assertGrant(check.status);
  if (check.status===404||check.status===410) {
    delete state.location;
    throw new Error('Ссылка на загрузку истекла. Нажмите «Повторить».');
  }
  if (!check.ok) throw new Error('Не удалось продолжить загрузку.');
  let sent=offset(check.headers.get('Upload-Offset'),file.size);
  progress(sent);
  while (sent<file.size) {
    const start=sent;
    const body=file.slice(start,start+chunkSize);
    sent=await new Promise<number>((resolve,reject)=>{
      const xhr=new XMLHttpRequest();
      xhr.open('PATCH',target);
      xhr.timeout=90000;
      for (const [key,value] of Object.entries(headers)) xhr.setRequestHeader(key,value);
      xhr.setRequestHeader('Content-Type','application/offset+octet-stream');
      xhr.setRequestHeader('Upload-Offset',String(start));
      xhr.upload.onprogress=event=>progress(Math.min(file.size,start+event.loaded));
      xhr.onerror=xhr.ontimeout=()=>reject(new Error('Соединение прервано. Нажмите «Повторить».'));
      xhr.onload=()=>{
        try {
          assertGrant(xhr.status);
          if (xhr.status!==204) throw new Error('Storage не принял часть файла.');
          const end=offset(xhr.getResponseHeader('Upload-Offset'),file.size);
          if (end!==start+body.size) throw new Error('Storage подтвердил другой объём. Нажмите «Повторить».');
          resolve(end);
        } catch (error) {reject(error);}
      };
      xhr.send(body);
    }).catch(error=>{progress(start);throw error;});
    progress(sent);
  }
}
