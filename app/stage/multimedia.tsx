import { StorageLibrary } from './private-media/library';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, ProjectStrategy, Role, Scope, ServerPublication } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { emptyBoard, parseBoard } from '../../lib/production/multimedia';
import { issue, readIssue } from '../../lib/production/dispatch';
import { MediaLibrary, MultimediaEditor } from './multimedia-editor';

export async function Multimedia({scope,item,client,role,brand,report}:{
  scope:Scope;item:ServerPublication;client:SupabaseClient<Database>;role:Role;brand:ProjectStrategy;
  report?:{stream:string;report_revision:number}|null;
}) {
  const args={p_tenant:scope.tenant,p_project:scope.project};
  const [assets,latest,projection,active]=await Promise.all([
    client.from('multimedia_assets').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project).order('created_at'),
    client.from('multimedia_boards').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project)
      .eq('publication_id',item.id).order('version',{ascending:false}).limit(1).maybeSingle(),
    report?client.rpc('cfos_story_public_report',{...args,p_stream:report.stream,p_revision:report.report_revision}):null,
    client.from('strategy_center_versions').select('version,content').eq('tenant_id',scope.tenant)
      .eq('project_id',scope.project).eq('kind','strategy').eq('status','approved').maybeSingle(),
  ]);
  const storage=process.env.CFOS_PRIVATE_MEDIA==='1';
  const [uploads,jobs]=storage?await Promise.all([
    client.from('private_media_uploads').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project).order('created_at',{ascending:false}),
    client.from('private_media_jobs').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project)
      .eq('publication',item.id).eq('kind','render').order('board_version',{ascending:false}).limit(30),
  ]):[null,null];
  const back=stagePath(scope.tenant,scope.project,item.id);
  if (assets.error||latest.error) return <section className="panel detail-panel"><p role="alert">Мультимедийная библиотека недоступна.</p>
    <Link href={back}>Назад к материалу</Link></section>;
  let record=latest.data??undefined;
  try {if(record) record={...record,board:parseBoard(JSON.stringify(record.board))};}
  catch {return <p role="alert">Раскадровка повреждена.</p>;}
  let initialBoard;
  const blueprintBrand=active.data?.content?.blueprint_brand;
  if (!record && Array.isArray(blueprintBrand) && active.data) {
    const defaults=emptyBoard();
    const colors=Object.fromEntries(Object.keys(defaults.palette).map(key=>[key,blueprintBrand[0]?.[key]]));
    try {initialBoard=parseBoard(JSON.stringify({...defaults,brandVersion:active.data.version,palette:colors}));}
    catch {initialBoard=defaults;}
  }
  const lang=brand.editorial_profile.language;
  const press=!record&&!report&&item.format==='Carousel'&&readIssue(item.title,item.body,lang);
  if(press){
    const scenes=issue(press.source,lang,press.opening).board.scenes;
    // The full deep link remains in the publication. The board only permits URLs without queries or fragments.
    initialBoard={...(initialBoard??emptyBoard()),scenes:scenes.map(scene=>({...scene,source:scene.source.split(/[?#]/u)[0]}))};
  }
  return <section className="panel detail-panel">
    <Link href={back}>Назад к материалу</Link>
    <h2>Мультимедийная карусель</h2><p>{item.title}</p>
    {press&&<p>Шесть сцен из черновика. Для редактируемой версии выберите материалы из библиотеки. Полная ссылка сохранена в тексте публикации.</p>}
    {report&&<p>Источник показателей — публичная проекция утверждённого отчёта v{report.report_revision}.</p>}
    {storage&&<StorageLibrary scope={scope} role={role} uploads={uploads?.data??[]} jobs={jobs?.data??[]}/>}
    <MediaLibrary key={assets.data.length} scope={scope} publication={item.id} version={record?.version??0} assets={assets.data} role={role} storageUploads={uploads?.data??[]}/>
    <MultimediaEditor key={record?.version??0} scope={scope} publication={item.id} record={record} initialBoard={initialBoard} assets={assets.data}
      metrics={projection?.data?.metrics??[]} role={role} language={brand.editorial_profile.language}
      editable={item.status==='draft'||item.status==='idea'} storage={storage&&!!jobs?.data} jobs={jobs?.data??[]}/>
  </section>;
}
