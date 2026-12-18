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
import { stagePath } from '../../lib/stage/paths';
import { ArrowRight } from 'lucide-react';
import { createProject, importProjectTemplate, signOut, startExperiment } from './actions';
import { ExperimentForm, ProjectForm, ProjectTemplateForm, SignOutForm } from './forms';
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
    const tenant = isUuid(org) ? organizations.find(item => item.id === org.toLowerCase()) :
      org === undefined && project === undefined && organizations.length === 1 ? organizations[0] : undefined;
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
    data = { organizations, tenant, projects, workspace };
  } catch (error) {
    return <main className="main stage-main">
      <section className="panel detail-panel stage-login">
        <h1>Редакция недоступна</h1>
        <p role="alert">{error instanceof RepositoryError ? error.message : 'Редакция временно недоступна.'}</p>
        <div className="action-row">
          <Link href="/stage" className="button secondary" prefetch={false}>Выберите организацию</Link>
          <SignOutForm action={signOut} />
        </div>
      </section>
    </main>;
  }

  const { organizations, tenant, projects, workspace } = data;
  const scope = tenant && workspace ? { tenant: tenant.id, project: workspace.project.id } : null;
  const reportLink = (scope: { tenant: string; project: string }, id: string) => session.client.from('storytelling_publications').select('*')
    .eq('tenant_id', scope.tenant).eq('project_id', scope.project).eq('publication_id', id).maybeSingle();
  const linked = scope && workspace?.selected ? await reportLink(scope, workspace.selected.id) : null;
  if (linked?.error) return <StageUnavailable />;
  const itemForExport = workspace?.selected;
  const launch = scope && itemForExport?.status==='scheduled' && workspace?.role!=='reviewer' && view===undefined
    ? await session.client.rpc('cfos_strategy_launch_export',{p_tenant:scope.tenant,p_project:scope.project,
      p_publication:itemForExport.id,p_revision:itemForExport.revision}) : null;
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
      <span className="editorial-logo" aria-hidden>a</span><strong>Astra</strong>
      <small>Пилот</small>
      <SignOutForm action={signOut} />
    </header>
    <main className="main stage-main">
      <h1 className="sr-only">Редакция</h1>
      {!organizations.length ? <section className="panel detail-panel">
        <h2>Нет доступа к организации</h2>
        <p>Попросите администратора добавить вашу учётную запись в организацию.</p>
      </section> : workspace && scope ?
        <Link className="project-switch" href={stagePath(scope.tenant)} prefetch={false}>
          <strong>{workspace.project.name}</strong><span>Сменить проект</span>
        </Link> :
        <div className="editorial-desk project-picker">
          <div className="today-heading"><h2>{tenant ? 'Проекты' : 'Организации'}</h2></div>
          {tenant && <p className="stage-hint">{tenant.name}</p>}
          {organizations.length > 1 && <div className="project-links">
            {organizations.filter(o=>o.id!==tenant?.id).map(o=>
              <Link key={o.id} href={stagePath(o.id)} prefetch={false}>{o.name}<ArrowRight size={18}/></Link>)}
          </div>}
          {tenant && projects.length>0 && <div className="project-links">
            {projects.map(p=><Link key={p.id} href={stagePath(tenant.id,p.id)} prefetch={false}>
              <strong>{p.name}</strong><ArrowRight size={18} aria-hidden />
            </Link>)}
          </div>}
          {tenant && !projects.length && <p>В этой организации пока нет проектов.</p>}
          {tenant?.role === 'owner' && <div className="project-starters" key={tenant.id}>
            <ExperimentForm action={startExperiment.bind(null, tenant.id)} />
            <details className="audit"><summary>Создать проект с нуля</summary>
              <ProjectForm action={createProject.bind(null, tenant.id)} />
            </details>
            <ProjectTemplateForm action={importProjectTemplate.bind(null, tenant.id)} />
          </div>}
        </div>}
      {workspace && scope && <>
        <ProjectNavigation scope={scope} view={section} canTriage={workspace.role !== 'reviewer'} />
        {section === 'inbox' && <IdeaInbox key={scope.project} scope={scope} client={session.client} userId={session.userId} />}
        {section === 'storytelling' && <Storytelling client={session.client} scope={scope} role={workspace.role} tab={tab} selected={item} template={template} />}
        {section === 'visual' && workspace.selected?.format === 'Carousel' &&
          <Multimedia scope={scope} item={workspace.selected} client={session.client} role={workspace.role} brand={workspace.brand} report={linked?.data} />}
        {section === 'drafts' && <ProjectWorkspace viewer={session.userId} key={scope.project} scope={scope} workspace={workspace} startInStudio={step==='mount'} canExport={!!launch?.data && !launch.error} linked={linked?.data} adaptation={adaptation} />}
        {section === 'strategy' && <><StrategyCenter client={session.client} scope={scope} role={workspace.role} brand={workspace.brand} requestedStep={step} timeZone={workspace.project.editorial_timezone} />
              <ProjectStrategyPanel repo={repo} scope={scope} workspace={workspace} /></>}
        {section === 'calendar' && tab === 'month' ?
          <MonthCalendar repo={repo} scope={scope} workspace={workspace} /> :
          (section === 'queue' || section === 'calendar' || section === 'diagnostics') &&
          <ProjectOverview repo={repo} scope={scope} view={section} workspace={workspace} />}
      </>}
    </main>
  </div>;
}
