'use server';

import { redirect } from 'next/navigation';
import type { Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { stageSession } from '../../lib/stage/session';
import { isUuid } from '../../lib/stage/validation';
import { issues, parseBoard } from '../../lib/production/multimedia';
import type { FormState } from './forms';

export async function visualAction(scope:Scope, publication:string, version:number, _state:FormState, form:FormData):Promise<FormState> {
  if (!scope || ![scope.tenant,scope.project,publication].every(isUuid) || !Number.isSafeInteger(version) || version<0) {
    return {error:'Некорректный материал или версия.'};
  }
  const session=await stageSession(true);
  if (session.status!=='ready') return {error:'Войдите в редакцию.'};
  const args={p_tenant:scope.tenant,p_project:scope.project};
  const operation=form.get('operation');
  let error;
  if (operation==='upload') {
    const file=form.get('media');
    if (!(file instanceof File) || file.size<16 || file.size>780000 || !['video/mp4','image/jpeg','image/png'].includes(file.type)) {
      return {error:'Выберите JPEG, PNG или MP4 до 780 КБ.'};
    }
    const value=(name:string)=>String(form.get(name)??'').trim();
    const width=Number(value('width')), height=Number(value('height')), seconds=Number(value('seconds'));
    if (!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>4096||height>4096||
        !Number.isFinite(seconds)||seconds<0||seconds>40) return {error:'Проверьте размеры и длительность медиа.'};
    ({error}=await session.client.rpc('cfos_media_upload',{...args,p_name:value('name'),p_tags:value('tags'),p_rights:value('rights'),
      p_mime:file.type,p_width:width,p_height:height,p_seconds:seconds,p_payload:Buffer.from(await file.arrayBuffer()).toString('base64')}));
  } else if (operation==='clear') {
    const asset=form.get('asset');
    if (!isUuid(asset) || form.get('checked')!=='on') return {error:'Подтвердите права и проверку приватности.'};
    const result=await session.client.rpc('cfos_media_clear',{...args,p_asset:asset});
    if (!result.error && !result.data) return {error:'Медиа недоступно.'};
    error=result.error;
  } else if (operation==='save'||operation==='submit'||operation==='approve') {
    const parameters={...args,p_publication:publication,p_version:version,p_action:operation};
    if (operation==='save') {
      const raw=form.get('board');
      try {
        const board=parseBoard(typeof raw==='string'?raw:'');
        ({error}=await session.client.rpc('cfos_multimedia_write',{...parameters,p_board:board}));
      } catch { return {error:'Проверьте структуру, длину полей и данные раскадровки.'}; }
    } else {
      const [record,assets]=await Promise.all([
        session.client.from('multimedia_boards').select('board').eq('tenant_id',scope.tenant).eq('project_id',scope.project)
          .eq('publication_id',publication).eq('version',version).maybeSingle(),
        session.client.from('multimedia_assets').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project),
      ]);
      if (!record.data || !assets.data) return {error:'Версия или библиотека недоступна.'};
      try {
        const errors=issues(parseBoard(JSON.stringify(record.data.board)),assets.data);
        if (errors.length) return {error:errors[0]};
      } catch { return {error:'Версия раскадровки повреждена.'}; }
      if (form.get('checked')!=='on') return {error:'Подтвердите ручной просмотр фактических файлов.'};
      ({error}=await session.client.rpc('cfos_multimedia_write',parameters));
    }
  } else return {error:'Неизвестная операция.'};
  if (error) return {error:error.code==='40001'?'Откройте актуальную версию.':error.code==='42501'?'Недостаточно прав.'
    :operation==='save'?'Для сохранения нужна утверждённая стратегия и черновик или идея карусели.'
      :'Проверьте данные, права, объём библиотеки и состояние согласования.'};
  redirect(stagePath(scope.tenant,scope.project,publication,'visual'));
}
