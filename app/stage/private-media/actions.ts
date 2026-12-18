'use server';

import type { Scope } from '../../../lib/stage/database';
import { stageConfig } from '../../../lib/stage/config';
import { stageSession } from '../../../lib/stage/session';
import { isUuid } from '../../../lib/stage/validation';
import { parseBoard } from '../../../lib/production/multimedia';
import { motionPlan } from '../../../lib/production/multimedia-render';
import { maxPrivateSource, privateBucket, sourceMime, tusEndpoint } from '../../../lib/production/private-media';
import type { UploadGrant } from '../../../lib/production/private-media-upload';

const unavailable={error:'Приватный Storage недоступен для этой сессии.'};
const valid=(scope:Scope)=>scope && isUuid(scope.tenant) && isUuid(scope.project);
const args=(scope:Scope)=>({p_tenant:scope.tenant,p_project:scope.project});
const friendly=(code?:string)=>code==='23514'?'Проверьте квоту, состояние файла и ссылки в раскадровках.'
  :code==='40001'?'Откройте актуальную версию.':'Операция недоступна. Проверьте роль и соединение.';

export async function mediaGrant(scope:Scope, item:{id:string;name:string;rights:string;tags:string;type:string;size:number}):
  Promise<UploadGrant|{error:string}> {
  if (process.env.CFOS_PRIVATE_MEDIA!=='1'||!valid(scope)||!item||!isUuid(item.id)||typeof item.name!=='string'||typeof item.type!=='string'||
      typeof item.tags!=='string'||typeof item.rights!=='string') return unavailable;
  const config=stageConfig();
  const session=await stageSession(true);
  if (!config||session.status!=='ready') return unavailable;
  const mime=sourceMime(item.name,item.type);
  if (!mime||item.name.length>120||item.rights.length>500||item.tags.length>240||!Number.isInteger(item.size)||item.size<16||item.size>maxPrivateSource) {
    return {error:'Выберите JPEG, PNG, HEIC, MP4 или MOV до 48 МБ.'};
  }
  const reserved=await session.client.rpc('cfos_media_reserve',{...args(scope),p_asset:item.id,p_name:item.name,
    p_tags:item.tags,p_rights:item.rights,p_mime:mime,p_bytes:item.size});
  if (!reserved.data||reserved.error) return {error:friendly(reserved.error?.code)};
  const grant=await session.client.storage.from(privateBucket).createSignedUploadUrl(reserved.data,{upsert:false});
  if (!grant.data||grant.error) return unavailable;
  return {endpoint:tusEndpoint(config.url),key:config.key,token:grant.data.token,bucket:privateBucket,path:reserved.data,mime};
}

export async function mediaUploaded(scope:Scope,id:string) {
  if (process.env.CFOS_PRIVATE_MEDIA!=='1'||!valid(scope)||!isUuid(id)) return unavailable;
  const session=await stageSession(true);
  if (session.status!=='ready') return unavailable;
  const result=await session.client.rpc('cfos_media_uploaded',{...args(scope),p_asset:id});
  return result.data?{ok:true}:{error:friendly(result.error?.code)};
}

export async function mediaRemove(scope:Scope,id:string) {
  if (process.env.CFOS_PRIVATE_MEDIA!=='1'||!valid(scope)||!isUuid(id)) return unavailable;
  const session=await stageSession(true);
  if (session.status!=='ready') return unavailable;
  const result=await session.client.rpc('cfos_media_delete',{...args(scope),p_asset:id});
  return result.data?{ok:true}:{error:friendly(result.error?.code)};
}

export async function requestMediaRender(scope:Scope,publication:string,version:number,index:number,form:FormData) {
  if (process.env.CFOS_PRIVATE_MEDIA!=='1'||!valid(scope)||!isUuid(publication)||
      !Number.isSafeInteger(version)||version<1||!Number.isSafeInteger(index)||index<0||index>9) return unavailable;
  const layer=form.get('overlay');
  if (!(layer instanceof File)||layer.type!=='image/png'||layer.size<16||layer.size>450000) return {error:'Слой PNG превышает лимит 450 КБ.'};
  const session=await stageSession(true);
  if (session.status!=='ready') return unavailable;
  const stored=await session.client.from('multimedia_boards').select('version,board').eq('tenant_id',scope.tenant)
    .eq('project_id',scope.project).eq('publication_id',publication).order('version',{ascending:false}).limit(1).maybeSingle();
  if (!stored.data||stored.data.version!==version) return {error:'Сохраните актуальную версию раскадровки.'};
  try {
    const board=parseBoard(JSON.stringify(stored.data.board));
    if (!board.scenes[index]) return {error:'Сцена недоступна.'};
    const result=await session.client.rpc('cfos_media_render',{...args(scope),p_publication:publication,p_version:version,p_scene:index,
      p_plan:motionPlan(board,index),p_overlay:Buffer.from(await layer.arrayBuffer()).toString('base64')});
    return result.data?{ok:true}:{error:friendly(result.error?.code)};
  } catch {return {error:'Раскадровка недоступна.'};}
}
