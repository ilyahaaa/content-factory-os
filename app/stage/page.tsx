import './editorial.css';
import { Multimedia } from './multimedia';
import { Storytelling } from './storytelling';
import { StrategyCenter } from './strategy-center';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { stageSession } from '../../lib/stage/session';
import { RepositoryError, stageRepository } from '../../lib/stage/repository';
import { adaptationSource } from '../../lib/stage/editorial';
import { isUuid } from '../../lib/stage/validation';
import { createProject, importProjectTemplate, signOut } from './actions';
import { ProjectForm, ProjectTemplateForm, SignOutForm } from './forms';
import { StageUnavailable } from './status';
import { ProjectNavigation, ProjectOverview, MonthCalendar } from './project-overview';
import { ProjectWorkspace } from './project-workspace';
import { ProjectStrategyPanel } from './project-strategy';
import { IdeaInbox } from './idea-inbox';

type Query = Record<string, string | string[] | undefined>;

export default async function StagePage({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await stageSession();
  if (session.status === 'signed-out') redirect('/stage/login');
  if (session.status === 'unconfigured') return <StageUnavailable configuration />;
  if (session.status === 'unavailable') return <StageUnavailable />;

  const repo = stageRepository(session.client, session.userId);
  const { org, project, publication, view, step, tab, item, template, source, fromRevision } = await searchParams;
  let data;
  try {
    const organizations = await repo.organizations();
    const tenant = isUuid(org) ? organizations.find(item => item.id === org.toLowerCase()) : undefined;
    if ((org !== undefined && !tenant) || (project !== undefined && (!tenant || !isUuid(project))) ||
        (publication !== undefined && (project === undefined || !isUuid(publication)))) {
      throw new RepositoryError('forbidden');
    }
    const projects = tenant ? await repo.projects(tenant.id) : [];
    const selectedProject = isUuid(project) ? projects.find(item => item.id === project.toLowerCase()) : undefined;
    if (project !== undefined && !selectedProject) throw new RepositoryError('forbidden');
    const workspace = tenant && selectedProject
      ? await repo.workspace({ tenant: tenant.id, project: selectedProject.id }, isUuid(publication) ? publication : undefined)
      : null;
    data = { organizations, tenant, projects, selectedProject, workspace };
  } catch (error) {
    return <main className="main stage-main">
      <section className="panel detail-panel stage-login">
        <h1>Редакция недоступна</h1>
        <p role="alert">{error instanceof RepositoryError ? error.message : 'The workspace service is unavailable.'}</p>
        <div className="action-row">
          <Link href="/stage" className="button secondary" prefetch={false}>Выберите организацию</Link>
          <SignOutForm action={signOut} />
        </div>
      </section>
    </main>;
  }

  const { organizations, tenant, projects, selectedProject, workspace } = data;
  const scope = tenant && workspace ? { tenant: tenant.id, project: workspace.project.id } : null;
  const reportLink = (scope: { tenant: string; project: string }, id: string) => session.client.from('storytelling_publications').select('*')
    .eq('tenant_id', scope.tenant).eq('project_id', scope.project).eq('publication_id', id).maybeSingle();
  const linked = scope && workspace?.selected ? await reportLink(scope, workspace.selected.id) : null;
  if (linked?.error) return <StageUnavailable />;
  let adaptation;
  if (scope && workspace?.selected && isUuid(source) && !linked?.data && view === undefined) {
    const original = workspace.items.find(row => row.id === source);
    const candidate = adaptationSource(workspace.selected, original, fromRevision, workspace.role);
    const report = candidate ? await reportLink(scope, source) : null;
    adaptation = candidate && report && !report.error && !report.data ? candidate : null;
  }
  const section = view === 'visual' || view === 'storytelling' || view === 'strategy' || view === 'inbox' || view === 'queue' || view === 'calendar' || view === 'diagnostics' ? view : 'drafts';
  return <div className="editorial-stage">
    <header className="topbar stage-topbar">
      <span className="editorial-logo" aria-hidden>cf</span><strong>Content Factory OS</strong>
      <small>Пилот</small>
      <SignOutForm action={signOut} />
    </header>
    <main className="main stage-main">
      <h1 className={workspace ? 'sr-only' : 'page-heading'}>Редакция</h1>
      {!organizations.length ? <section className="panel detail-panel">
        <h2>Нет доступа к организации</h2>
        <p>Попросите администратора добавить вашу учётную запись в организацию.</p>
      </section> : <details className="editorial-context" open={!workspace} key={scope?.project ?? 'choose'}>
        <summary>{workspace ? <><strong>{workspace.project.name}</strong> <small>Сменить проект</small></> : 'Выбор организации и проекта'}</summary>
        <section className="stage-context" aria-label="Выбор организации и проекта">
        <form action="/stage" method="get">
          <label className="field" htmlFor="stage-org">Организация</label>
          <select id="stage-org" name="org" required defaultValue={tenant?.id ?? ''} key={tenant?.id}>
            <option value="" disabled>Выберите организацию</option>
            {organizations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <button type="submit" className="button secondary">Открыть организацию</button>
        </form>
        {tenant && <form action="/stage" method="get" key={tenant.id}>
          <input type="hidden" name="org" value={tenant.id} />
          <label className="field" htmlFor="stage-project">Проект</label>
          <select id="stage-project" name="project" required defaultValue={selectedProject?.id ?? ''} key={selectedProject?.id}>
            <option value="" disabled>{projects.length ? 'Выберите проект' : 'Пока нет проектов'}</option>
            {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <button type="submit" className="button secondary" disabled={!projects.length}>Открыть проект</button>
        </form>}
        </section>
      </details>}
      {tenant?.role === 'owner' && !workspace && <section className="panel detail-panel settings-panel">
        <h2>Новый проект в организации {tenant.name}</h2>
        <ProjectForm key={tenant.id} action={createProject.bind(null, tenant.id)} />
        <ProjectTemplateForm action={importProjectTemplate.bind(null, tenant.id)} />
      </section>}
      {workspace && scope && <>
        <ProjectNavigation scope={scope} view={section} canTriage={workspace.role !== 'reviewer'} />
        {section === 'inbox' && <IdeaInbox key={scope.project} scope={scope} client={session.client} userId={session.userId} />}
        {section === 'storytelling' && <Storytelling client={session.client} scope={scope} role={workspace.role} tab={tab} selected={item} template={template} />}
        {section === 'visual' && workspace.selected?.format === 'Carousel' &&
          <Multimedia scope={scope} item={workspace.selected} client={session.client} role={workspace.role} brand={workspace.brand} report={linked?.data} />}
        {section === 'drafts' && <ProjectWorkspace key={scope.project} scope={scope} workspace={workspace} linked={linked?.data} adaptation={adaptation} />}
        {section === 'strategy' && <><StrategyCenter client={session.client} scope={scope} role={workspace.role} brand={workspace.brand} requestedStep={step} timeZone={workspace.project.editorial_timezone} />
              <ProjectStrategyPanel repo={repo} scope={scope} workspace={workspace} /></>}
        {section === 'calendar' && tab === 'month' ?
          <MonthCalendar repo={repo} scope={scope} workspace={workspace} /> :
          (section === 'queue' || section === 'calendar' || section === 'diagnostics') &&
          <ProjectOverview repo={repo} scope={scope} view={section} />}
      </>}
    </main>
  </div>;
}
