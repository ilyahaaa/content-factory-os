'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { Activity, AudioLines, BarChart3, CalendarDays, ChevronDown, ChevronRight, CircleCheck, ClipboardList, Clock3, Layers3, LayoutDashboard, Menu, PenLine, Plus, Settings2, Sparkles, Users, X } from 'lucide-react';
import { formatDate, sections, type Section } from './demo';
import { projectPreferences, repositoryFor, type Repository } from './demo-store';
import { pilot } from './projects/pilot';
import { secondProject } from './projects/second';
import type { ProjectConfig, ProjectId, ProjectSetup } from './projects/types';
import { applyCommand, statusLabels, statuses, type Command, type DemoState, type Status } from './workflow';
import Editor, { AuditHistory } from './publication-editor';
import ProjectSetupWizard from './project-setup';

const preferences = projectPreferences();
const repositories = {
  'russia-real-cost': repositoryFor(pilot),
  'second-demo': repositoryFor(secondProject({ name: '', audience: '', voice: '' })),
};

const navigation = [
  { label: 'Dashboard', icon: LayoutDashboard },
  { label: 'Content Studio', icon: PenLine },
  { label: 'Calendar', icon: CalendarDays },
  { label: 'AI Team', icon: Users },
  { label: 'Analytics', icon: BarChart3 },
  { label: 'Brand Brain', icon: Sparkles },
  { label: 'Settings', icon: Settings2 },
];

function Badge({ status }: { status: Status }) {
  return <span className={`badge ${status.replaceAll('_', '-')}`}>{statusLabels[status]}</span>;
}

export function StudioWorkspace() {
  const publication = useSearchParams().get('publication') ?? '';
  return <Workspace key={publication} section="content-studio" initialPublication={publication} />;
}

export default function Workspace({ section, initialPublication = '' }: { section: Section; initialPublication?: string }) {
  const active = useSyncExternalStore(preferences.active.subscribe, preferences.active.getSnapshot, preferences.active.getServerSnapshot);
  const setup = useSyncExternalStore(preferences.setup.subscribe, preferences.setup.getSnapshot, preferences.setup.getServerSnapshot);
  const second = setup.data ? secondProject(setup.data) : null;
  const project = active.data === 'second-demo' && second ? second : pilot;

  function createProject(values: ProjectSetup) {
    if (preferences.setup.getSnapshot().data) return;
    preferences.setup.update(() => values);
    preferences.active.update(() => 'second-demo');
  }

  return <ProjectWorkspace key={project.id} project={project} second={second} repository={repositories[project.id]}
    section={section} initialPublication={initialPublication} preferenceWarning={setup.warning ?? active.warning}
    switchProject={id => preferences.active.update(() => id)} createProject={createProject} />;
}

function ProjectWorkspace({ section, initialPublication, project, second, repository, preferenceWarning, switchProject, createProject }: {
  section: Section;
  initialPublication: string;
  project: ProjectConfig;
  second: ProjectConfig | null;
  repository: Repository<DemoState>;
  preferenceWarning?: string;
  switchProject: (id: ProjectId) => void;
  createProject: (setup: ProjectSetup) => void;
}) {
  const { data, warning } = useSyncExternalStore(repository.subscribe, repository.getSnapshot, repository.getServerSnapshot);
  const updateDemo = repository.update;
  const [menu, setMenu] = useState(false);
  const [selected, setSelected] = useState(initialPublication);
  const [filter, setFilter] = useState<Status | 'All'>('All');
  const [notice, setNotice] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  const { items, completed } = data;
  const inReview = items.filter(item => item.status === 'in_review');
  const visibleItems = items.filter(item => filter === 'All' || item.status === filter);
  const current = visibleItems.find(item => item.id === selected) ?? visibleItems[0];
  const scheduled = items.filter(item => item.status === 'scheduled').length;
  const published = items.filter(item => item.status === 'published').length;
  const title = navigation[sections.indexOf(section)].label;
  const stats = [
    { label: 'Total publications', value: items.length, note: 'Across all channels', icon: Layers3, color: 'purple' },
    { label: 'In review', value: inReview.length, note: 'Awaiting approval', icon: Clock3, color: 'amber' },
    { label: 'Scheduled', value: scheduled, note: 'Planned demo releases', icon: CalendarDays, color: 'blue' },
    { label: 'Published', value: published, note: 'Marked published in demo', icon: CircleCheck, color: 'green' },
  ];

  function run(command: Command, message: string) {
    try {
      updateDemo(previous => applyCommand(previous, command));
      if (command.type !== 'edit') {
        setFilter('All');
        if (command.type !== 'delete') setSelected(command.id);
      }
      setNotice(message);
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Publication could not be updated.');
      return false;
    }
  }

  function addPublication(status: 'idea' | 'draft') {
    run({ type: 'create', id: crypto.randomUUID(), title: 'Untitled publication', format: 'Threads text', status },
      status === 'idea' ? 'Idea created.' : 'Draft created.');
  }

  return (
    <div className="app-shell">
      {menu && <button className="veil" aria-label="Close navigation" onClick={() => setMenu(false)} />}
      <aside className={`sidebar ${menu ? 'open' : ''}`}>
        <Link href="/" className="wordmark" onClick={() => setMenu(false)}>
          <span className="logo"><AudioLines size={23} /></span><span>CONTENT FACTORY<small>OPERATING SYSTEM</small></span>
        </Link>
        <div className="project-switch"><span className="project-logo" aria-hidden="true">{project.name[0]}</span><div>
          <label htmlFor="project-switcher">Demo project</label>
          <select id="project-switcher" value={project.id} onChange={event => {
            switchProject(event.target.value as ProjectId);
            setMenu(false);
          }}>
            <option value={pilot.id}>{pilot.name}</option>
            {second && <option value={second.id}>{second.name}</option>}
          </select>
        </div></div>
        <nav aria-label="Workspace">
          <p className="nav-caption">WORKSPACE</p>
          {navigation.map(({ label, icon: Icon }, index) => {
            const item = sections[index];
            return <Link key={item} href={item === 'dashboard' ? '/' : `/${item}`} aria-current={item === section ? 'page' : undefined} onClick={() => setMenu(false)}><Icon size={19} /><span>{label}</span>{item === section && <span className="active-dot" />}</Link>;
          })}
        </nav>
        <div className="sidebar-footer"><span className="avatar">CF</span><div><strong>Editorial Workspace</strong><small>Local demo</small></div></div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <button className="menu-button" type="button" aria-label={menu ? 'Close navigation' : 'Open navigation'} aria-expanded={menu} onClick={() => setMenu(value => !value)}>{menu ? <X size={23} /> : <Menu size={23} />}</button>
          <div className="crumb"><span>Workspace</span><ChevronRight size={14} /><strong>{title}</strong></div>
          <span className="demo-pill"><span /> Demo mode</span>
        </header>
        <main className="main">
          {(warning || preferenceWarning) && <p className="notice mb-3" role="status">{warning ?? preferenceWarning}</p>}
          {section === 'dashboard' ? <>
            <div className="hero">
              <div className="hero-ring" aria-hidden="true" />
              <div className="hero-content"><span className="hero-tag"><Activity size={15} /> Project overview</span><h1>{project.name}</h1><p>Track production, reviews, and upcoming releases in one place.</p></div>
              <Link className="button hero-button" href="/content-studio"><PenLine size={17} /> Open Content Studio</Link>
            </div>
            <div className="kpis">{stats.map(({ label, value, note, icon: Icon, color }) => <article className="panel kpi" key={label}><span className={`metric-icon ${color}`}><Icon size={20} /></span><p>{label}</p><strong className="metric">{value}</strong><small>{note}</small></article>)}</div>
            <div className="dashboard-grid">
              <section>
                <div className="section-heading"><h2>Content pipeline</h2><Link href="/content-studio">View all</Link></div>
                {!items.length && <p className="panel empty">Create an idea or draft in Content Studio to start the pipeline.</p>}
                <div className="publication-grid">{items.slice(0, 3).map(item => <Link className="panel publication-card" href={`/content-studio?publication=${encodeURIComponent(item.id)}`} key={item.id}>
                  <div className={`cover cover-${item.id}`} aria-hidden="true"><span>{item.id === 'prices' ? '₽' : item.id === 'rent' ? '㎡' : '%'}</span></div>
                  <div className="publication-copy"><span className="eyebrow">{item.channel} · {item.format}</span><h3>{item.title}</h3><Badge status={item.status} /></div>
                </Link>)}</div>
              </section>
              <section>
                <div className="section-heading"><h2>Approvals</h2><span className="count">{inReview.length}</span></div>
                <div className="panel list-panel">
                  {inReview.length ? inReview.map(item => <Link className="list-row" key={item.id} href={`/content-studio?publication=${encodeURIComponent(item.id)}`}><span className="metric-icon amber"><ClipboardList size={18} /></span><span><strong>{item.title}</strong><small>Awaiting editorial approval</small></span><ChevronRight size={16} className="ml-auto shrink-0" /></Link>) : <p className="empty">No publications awaiting review.</p>}
                </div>
                {project.tasks.length > 0 && <><div className="section-heading tasks-heading"><h2>Upcoming tasks</h2></div>
                <div className="panel list-panel">{project.tasks.map(task => <label key={task.title} className="list-row task">
                  <input type="checkbox" checked={completed.includes(task.title)} onChange={event => {
                    const checked = event.target.checked;
                    updateDemo(previous => ({ ...previous, completed: checked ? [...previous.completed, task.title] : previous.completed.filter(value => value !== task.title) }));
                  }} />
                  <span><strong>{task.title}</strong><small>{task.owner}</small></span><time dateTime={task.date}>{formatDate(task.date)}</time>
                </label>)}</div></>}
              </section>
            </div>
          </> : <>
            <div className="page-heading"><div><p className="eyebrow">{project.name}</p><h1>{title}</h1></div>{section === 'content-studio' && <div className="action-row"><button className="button secondary" type="button" onClick={() => addPublication('idea')}>New idea</button><button className="button primary" type="button" onClick={() => addPublication('draft')}><Plus size={18} /> New publication</button></div>}</div>
            {section === 'content-studio' && <div className="studio-grid">
              <section className="panel studio-list" aria-label="Publications">
                <div className="panel-header"><h2>Publications</h2><label className="select-wrap"><span className="sr-only">Filter by status</span><select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="All">All statuses</option>{statuses.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}</select><ChevronDown size={16} aria-hidden="true" /></label></div>
                {visibleItems.map(item => <button type="button" className={`studio-row ${current?.id === item.id ? 'selected' : ''}`} key={item.id} aria-pressed={current?.id === item.id} onClick={() => { setSelected(item.id); setNotice(''); }}><strong>{item.title}</strong><span><small>{item.channel}</small><Badge status={item.status} /></span></button>)}
                {!visibleItems.length && <p className="empty">No publications in this status.</p>}
              </section>
              <section className="panel editor" aria-label="Publication editor">
                {current ? <Editor key={`${current.id}-${current.status}`} item={current} audit={data.audit} run={run} /> : <p className="empty">Select a publication to open its editor.</p>}
                <p role="status" className="notice">{notice}</p>
              </section>
            </div>}
            {section === 'calendar' && <section className="panel detail-panel"><h2>Publication dates</h2>{!items.some(item => item.date) && <p className="empty">No publication dates yet.</p>}{items.filter(item => item.date).sort((a, b) => a.date.localeCompare(b.date)).map(item => <Link className="list-row" key={item.id} href={`/content-studio?publication=${encodeURIComponent(item.id)}`}><span className="metric-icon blue"><CalendarDays size={18} /></span><span><strong>{item.title}</strong><small>{item.channel}</small></span><time className="ml-auto" dateTime={item.date}>{formatDate(item.date)}</time><Badge status={item.status} /></Link>)}</section>}
            {section === 'ai-team' && <div className="kpis team-grid">{[
              ['Research Desk', 'Compares sources and checks the methodology.'],
              ['Editorial Desk', 'Shapes briefs and reviews publication copy.'],
              ['Creative Desk', 'Prepares layouts and channel-specific assets.'],
            ].map(([name, description]) => <article className="panel kpi" key={name}><span className="metric-icon purple"><Users size={20} /></span><h2>{name}</h2><p>{description}</p></article>)}</div>}
            {section === 'analytics' && <section className="panel detail-panel"><h2>Publications by status</h2>{statuses.map(status => { const count = items.filter(item => item.status === status).length; return <div key={status} className="analytics-row"><Badge status={status} /><progress aria-label={statusLabels[status]} value={count} max={Math.max(1, items.length)} /><strong>{count}</strong></div>; })}</section>}
            {section === 'brand-brain' && <section className="panel detail-panel brand-notes"><h2>Editorial guidelines</h2><dl><dt>Voice</dt><dd>{project.brandVoice.voice}</dd><dt>Evidence</dt><dd>{project.brandVoice.evidence}</dd><dt>Audience</dt><dd>{project.audience}</dd><dt>Channels</dt><dd>{project.channels.join(', ')}</dd></dl></section>}
            {section === 'settings' && <><section className="panel detail-panel brand-notes"><h2>Demo data</h2><p>Publication edits and completed tasks are stored in this browser.</p><AuditHistory audit={data.audit} />{confirmReset ? <div className="reset-confirm"><p>Restore this project’s starting publications and clear its tasks and audit history?</p><div className="flex flex-wrap gap-2"><button type="button" className="button primary" onClick={() => { updateDemo(() => repository.getServerSnapshot().data); setConfirmReset(false); setNotice('Demo data restored.'); }}>Restore data</button><button type="button" className="button secondary" onClick={() => setConfirmReset(false)}>Cancel</button></div></div> : <button type="button" className="button secondary" onClick={() => setConfirmReset(true)}>Reset demo data</button>}<p role="status" className="notice">{notice}</p></section>{!second && <ProjectSetupWizard create={createProject} />}</>}
          </>}
        </main>
      </div>
    </div>
  );
}
