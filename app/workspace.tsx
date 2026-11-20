'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { Activity, AudioLines, BarChart3, CalendarDays, Check, ChevronDown, ChevronRight, CircleCheck, ClipboardList, Clock3, FileText, Layers3, LayoutDashboard, Menu, PenLine, Plus, Settings2, Sparkles, Users, X } from 'lucide-react';
import { formatDate, sections, statuses, tasks, type Publication, type Section, type Status } from './demo';
import { getDemoSnapshot, getServerDemoSnapshot, initialState, subscribeToDemo, updateDemo } from './demo-store';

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
  return <span className={`badge ${status.toLowerCase().replaceAll(' ', '-')}`}>{status}</span>;
}

function SelectStatus({ value, onChange }: { value: Status; onChange: (status: Status) => void }) {
  return <label className="field">Status<span className="select-wrap"><select value={value} onChange={event => onChange(event.target.value as Status)}>{statuses.map(status => <option key={status}>{status}</option>)}</select><ChevronDown size={16} aria-hidden="true" /></span></label>;
}

export function StudioWorkspace() {
  const publication = useSearchParams().get('publication') ?? '';
  return <Workspace key={publication} section="content-studio" initialPublication={publication} />;
}

export default function Workspace({ section, initialPublication = '' }: { section: Section; initialPublication?: string }) {
  const { data, warning } = useSyncExternalStore(subscribeToDemo, getDemoSnapshot, getServerDemoSnapshot);
  const [menu, setMenu] = useState(false);
  const [selected, setSelected] = useState(initialPublication);
  const [filter, setFilter] = useState<Status | 'All'>('All');
  const [notice, setNotice] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  const { items, completed } = data;
  const inReview = items.filter(item => item.status === 'In review');
  const visibleItems = items.filter(item => filter === 'All' || item.status === filter);
  const current = visibleItems.find(item => item.id === selected) ?? visibleItems[0];
  const scheduled = items.filter(item => item.status === 'Scheduled').length;
  const published = items.filter(item => item.status === 'Published').length;
  const title = navigation[sections.indexOf(section)].label;
  const stats = [
    { label: 'Total publications', value: items.length, note: 'Across all channels', icon: Layers3, color: 'purple' },
    { label: 'In review', value: inReview.length, note: 'Awaiting approval', icon: Clock3, color: 'amber' },
    { label: 'Scheduled', value: scheduled, note: 'Ready to go live', icon: CalendarDays, color: 'blue' },
    { label: 'Published', value: published, note: 'Live across channels', icon: CircleCheck, color: 'green' },
  ];

  function updatePublication(id: string, changes: Partial<Publication>) {
    updateDemo(previous => ({ ...previous, items: previous.items.map(item => item.id === id ? { ...item, ...changes } : item) }));
    if (changes.status && filter !== 'All' && changes.status !== filter) {
      setFilter('All');
      setSelected(id);
    }
    setNotice('Publication saved.');
  }

  function addPublication() {
    const id = crypto.randomUUID();
    updateDemo(previous => ({
      ...previous,
      items: [{ id, title: 'Untitled publication', channel: 'Newsletter', format: 'Draft brief', status: 'Draft', date: '', body: '' }, ...previous.items],
    }));
    setFilter('All');
    setSelected(id);
    setNotice('Draft created.');
  }

  return (
    <div className="app-shell">
      {menu && <button className="veil" aria-label="Close navigation" onClick={() => setMenu(false)} />}
      <aside className={`sidebar ${menu ? 'open' : ''}`}>
        <Link href="/" className="wordmark" onClick={() => setMenu(false)}>
          <span className="logo"><AudioLines size={23} /></span><span>CONTENT FACTORY<small>OPERATING SYSTEM</small></span>
        </Link>
        <div className="project-switch"><span className="project-logo">R</span><span><strong>Russia: The Real Cost</strong><small>Demo project</small></span></div>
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
          {warning && <p className="notice mb-3" role="status">{warning}</p>}
          {section === 'dashboard' ? <>
            <div className="hero">
              <div className="hero-ring" aria-hidden="true" />
              <div className="hero-content"><span className="hero-tag"><Activity size={15} /> Project overview</span><h1>Russia: The Real Cost</h1><p>Track production, reviews, and upcoming releases in one place.</p></div>
              <Link className="button hero-button" href="/content-studio"><PenLine size={17} /> Open Content Studio</Link>
            </div>
            <div className="kpis">{stats.map(({ label, value, note, icon: Icon, color }) => <article className="panel kpi" key={label}><span className={`metric-icon ${color}`}><Icon size={20} /></span><p>{label}</p><strong className="metric">{value}</strong><small>{note}</small></article>)}</div>
            <div className="dashboard-grid">
              <section>
                <div className="section-heading"><h2>Content pipeline</h2><Link href="/content-studio">View all</Link></div>
                <div className="publication-grid">{items.slice(0, 3).map(item => <Link className="panel publication-card" href={`/content-studio?publication=${item.id}`} key={item.id}>
                  <div className={`cover cover-${item.id}`} aria-hidden="true"><span>{item.id === 'prices' ? '₽' : item.id === 'rent' ? '㎡' : '%'}</span></div>
                  <div className="publication-copy"><span className="eyebrow">{item.channel} · {item.format}</span><h3>{item.title}</h3><Badge status={item.status} /></div>
                </Link>)}</div>
              </section>
              <section>
                <div className="section-heading"><h2>Approvals</h2><span className="count">{inReview.length}</span></div>
                <div className="panel list-panel">
                  {inReview.length ? inReview.map(item => <Link className="list-row" key={item.id} href={`/content-studio?publication=${item.id}`}><span className="metric-icon amber"><ClipboardList size={18} /></span><span><strong>{item.title}</strong><small>Awaiting editorial approval</small></span><ChevronRight size={16} className="ml-auto shrink-0" /></Link>) : <p className="empty">No publications awaiting review.</p>}
                </div>
                <div className="section-heading tasks-heading"><h2>Upcoming tasks</h2></div>
                <div className="panel list-panel">{tasks.map(task => <label key={task.title} className="list-row task">
                  <input type="checkbox" checked={completed.includes(task.title)} onChange={event => {
                    const checked = event.target.checked;
                    updateDemo(previous => ({ ...previous, completed: checked ? [...previous.completed, task.title] : previous.completed.filter(value => value !== task.title) }));
                  }} />
                  <span><strong>{task.title}</strong><small>{task.owner}</small></span><time dateTime={task.date}>{formatDate(task.date)}</time>
                </label>)}</div>
              </section>
            </div>
          </> : <>
            <div className="page-heading"><div><p className="eyebrow">Russia: The Real Cost</p><h1>{title}</h1></div>{section === 'content-studio' && <button className="button primary" type="button" onClick={addPublication}><Plus size={18} /> New publication</button>}</div>
            {section === 'content-studio' && <div className="studio-grid">
              <section className="panel studio-list" aria-label="Publications">
                <div className="panel-header"><h2>Publications</h2><label className="select-wrap"><span className="sr-only">Filter by status</span><select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="All">All statuses</option>{statuses.map(status => <option key={status}>{status}</option>)}</select><ChevronDown size={16} aria-hidden="true" /></label></div>
                {visibleItems.map(item => <button type="button" className={`studio-row ${current?.id === item.id ? 'selected' : ''}`} key={item.id} aria-pressed={current?.id === item.id} onClick={() => { setSelected(item.id); setNotice(''); }}><strong>{item.title}</strong><span><small>{item.channel}</small><Badge status={item.status} /></span></button>)}
                {!visibleItems.length && <p className="empty">No publications in this status.</p>}
              </section>
              <section className="panel editor" aria-label="Publication editor">
                {current ? <Editor key={current.id} item={current} save={changes => updatePublication(current.id, changes)} /> : <p className="empty">Select a publication to open its editor.</p>}
                <p role="status" className="notice">{notice}</p>
              </section>
            </div>}
            {section === 'calendar' && <section className="panel detail-panel"><h2>Publication schedule</h2>{items.filter(item => item.date).sort((a, b) => a.date.localeCompare(b.date)).map(item => <Link className="list-row" key={item.id} href={`/content-studio?publication=${item.id}`}><span className="metric-icon blue"><CalendarDays size={18} /></span><span><strong>{item.title}</strong><small>{item.channel}</small></span><time className="ml-auto" dateTime={item.date}>{formatDate(item.date)}</time><Badge status={item.status} /></Link>)}</section>}
            {section === 'ai-team' && <div className="kpis team-grid">{[
              ['Research Desk', 'Compares sources and checks the methodology.'],
              ['Editorial Desk', 'Shapes briefs and reviews publication copy.'],
              ['Creative Desk', 'Prepares layouts and channel-specific assets.'],
            ].map(([name, description]) => <article className="panel kpi" key={name}><span className="metric-icon purple"><Users size={20} /></span><h2>{name}</h2><p>{description}</p></article>)}</div>}
            {section === 'analytics' && <section className="panel detail-panel"><h2>Publications by status</h2>{statuses.map(status => { const count = items.filter(item => item.status === status).length; return <div key={status} className="analytics-row"><Badge status={status} /><progress aria-label={status} value={count} max={Math.max(1, items.length)} /><strong>{count}</strong></div>; })}</section>}
            {section === 'brand-brain' && <section className="panel detail-panel brand-notes"><h2>Editorial guidelines</h2><dl><dt>Voice</dt><dd>Curious, precise, and plainspoken. Explain what a number measures before drawing conclusions.</dd><dt>Evidence</dt><dd>Record the date, location, and source. Label illustrative numbers and separate them from observed prices.</dd><dt>Audience</dt><dd>Readers who want to understand everyday costs and how they vary across regions.</dd></dl></section>}
            {section === 'settings' && <section className="panel detail-panel brand-notes"><h2>Demo data</h2><p>Publication edits and completed tasks are stored in this browser.</p>{confirmReset ? <div className="reset-confirm"><p>Restore the original publications and clear completed tasks?</p><div className="flex flex-wrap gap-2"><button type="button" className="button primary" onClick={() => { updateDemo(() => initialState); setConfirmReset(false); setNotice('Demo data restored.'); }}>Restore data</button><button type="button" className="button secondary" onClick={() => setConfirmReset(false)}>Cancel</button></div></div> : <button type="button" className="button secondary" onClick={() => setConfirmReset(true)}>Reset demo data</button>}<p role="status" className="notice">{notice}</p></section>}
          </>}
        </main>
      </div>
    </div>
  );
}

function Editor({ item, save }: { item: Publication; save: (changes: Partial<Publication>) => void }) {
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body);
  return <form onSubmit={event => { event.preventDefault(); if (title.trim()) { setTitle(title.trim()); save({ title: title.trim(), body }); } }}>
    <div className="editor-heading"><span className="metric-icon purple"><FileText size={20} /></span><div><h2>Publication editor</h2><small>{item.channel} · {item.format}</small></div></div>
    <label className="field">Title<input required value={title} onChange={event => setTitle(event.target.value)} /></label>
    <SelectStatus value={item.status} onChange={status => save({ status })} />
    <label className="field">Draft<textarea rows={8} value={body} onChange={event => setBody(event.target.value)} /></label>
    <button className="button primary" disabled={!title.trim() || (title === item.title && body === item.body)} type="submit"><Check size={18} /> Save publication</button>
  </form>;
}
