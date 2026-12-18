import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Role, Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { storyLabels, storyTemplates, type StoryKind } from '../../lib/stage/storytelling';
import { isUuid } from '../../lib/stage/validation';
import { StoryEditor } from './storytelling-view';

export async function Storytelling({ client, scope, role, tab, selected, template }: {
  client: SupabaseClient<Database>; scope: Scope; role: Role; tab: unknown; selected: unknown; template:unknown;
}) {
  if (role === 'reviewer') return <p>Внутренние документы доступны владельцу и редактору.</p>;
  const kind: StoryKind = tab === 'goal' || tab === 'report' ? tab : 'series';
  const path = stagePath(scope.tenant, scope.project, undefined, 'storytelling');
  const [{data:versions,error}, rates, strategy]=await Promise.all([
    client.from('storytelling_versions').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project).eq('kind',kind)
      .order('created_at',{ascending:false}).order('revision',{ascending:false}).limit(100),
    kind==='report'?client.from('project_currency_versions').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project)
      .order('version',{ascending:false}).limit(100):null,
    kind==='series'?client.from('strategy_center_versions').select('content').eq('tenant_id',scope.tenant).eq('project_id',scope.project)
      .eq('kind','strategy').eq('status','approved').maybeSingle():null,
  ]);
  if (error) return <p role="alert">Документы недоступны.</p>;
  const seen = new Set<string>();
  const items = versions.filter(row => !seen.has(row.stream) && seen.add(row.stream));
  const item = isUuid(selected) ? items.find(row => row.stream === selected) : undefined;
  const currencies=rates?.data??[];
  if (item?.currency_version && !currencies.some(rate=>rate.version===item.currency_version)) {
    const archived=await client.from('project_currency_versions').select('*').eq('tenant_id',scope.tenant).eq('project_id',scope.project)
      .eq('version',item.currency_version).maybeSingle();
    if (archived.data) currencies.push(archived.data);
  }
  const series=strategy?.data?.content?.blueprint_series;
  const templates=Array.isArray(series)?series:[];
  const match=!item && typeof template==='string'?templates.find(row=>row.id===template):undefined;
  const initial=match?{...storyTemplates.series,title:match.title,description:match.description,
    audience:match.audience,objective:match.objective,cadence:match.cadence,blueprintId:match.id}:undefined;
  const label = (row: (typeof items)[number]) => kind === 'report' ? String(row.content.start) + ' — ' + String(row.content.end)
    : String(row.content.title);
  const projection = item?.approved_at ? (await client.rpc('cfos_story_public_report', {
    p_tenant: scope.tenant, p_project: scope.project, p_stream: item.stream, p_revision: item.revision,
  })).data : null;
  return <section className="panel detail-panel stage-project">
    <h2>Долгосрочные проекты</h2>
    <nav className="stage-project-nav" aria-label="Документы проекта">{Object.entries(storyLabels).map(([key, title]) =>
      <Link key={key} className="button secondary" href={path + '&tab=' + key} aria-current={key === kind ? 'page' : undefined}>{title}</Link>)}</nav>
    <h3>{storyLabels[kind]}</h3>
    <ul>{items.map(row => <li key={row.stream}><Link href={path + '&tab=' + kind + '&item=' + row.stream}>{label(row)}</Link></li>)}</ul>
    {item && <Link className="button secondary" href={path + '&tab=' + kind}>Создать документ</Link>}
    {!item && templates.length>0&&<details className="audit"><summary>Сериалы из утверждённого Blueprint</summary>
      <ul>{templates.map(row=><li key={row.id}><Link href={path+'&template='+encodeURIComponent(row.id)}>{row.title}</Link></li>)}</ul>
    </details>}
    <StoryEditor key={match?.id??item?.stream??kind} scope={scope} kind={kind} item={item} projection={projection} role={role}
      currencies={currencies} initial={initial} />
    {item && <details className="audit"><summary>История версий</summary>
      {versions.filter(version => version.stream === item.stream).map(version => <details className="audit" key={version.revision}>
        <summary>Версия {version.revision} · {version.created_at.slice(0, 10)}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(version.content, null, 2)}</pre>
      </details>)}
    </details>}
  </section>;
}
