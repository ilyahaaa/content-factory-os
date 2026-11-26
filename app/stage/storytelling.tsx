import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Role, Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { storyLabels, type StoryKind } from '../../lib/stage/storytelling';
import { isUuid } from '../../lib/stage/validation';
import { StoryEditor } from './storytelling-view';

export async function Storytelling({ client, scope, role, tab, selected }: {
  client: SupabaseClient<Database>; scope: Scope; role: Role; tab: unknown; selected: unknown;
}) {
  if (role === 'reviewer') return <p>Внутренние документы доступны владельцу и редактору.</p>;
  const kind: StoryKind = tab === 'goal' || tab === 'report' ? tab : 'series';
  const path = stagePath(scope.tenant, scope.project, undefined, 'storytelling');
  const { data: versions, error } = await client.from('storytelling_versions').select('*')
    .eq('tenant_id', scope.tenant).eq('project_id', scope.project).eq('kind', kind)
    .order('created_at', { ascending: false }).order('revision', { ascending: false }).limit(100);
  if (error) return <p role="alert">Документы недоступны.</p>;
  const seen = new Set<string>();
  const items = versions.filter(row => !seen.has(row.stream) && seen.add(row.stream));
  const item = isUuid(selected) ? items.find(row => row.stream === selected) : undefined;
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
    <StoryEditor scope={scope} kind={kind} item={item} projection={projection} role={role} />
    {item && <details className="audit"><summary>История версий</summary>
      {versions.filter(version => version.stream === item.stream).map(version => <details className="audit" key={version.revision}>
        <summary>Версия {version.revision} · {version.created_at.slice(0, 10)}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(version.content, null, 2)}</pre>
      </details>)}
    </details>}
  </section>;
}
