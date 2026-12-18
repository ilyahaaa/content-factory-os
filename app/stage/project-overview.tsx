import Link from 'next/link';
import { enabledFormats } from '../../lib/stage/month';
import { MonthPlanner } from './month-planner';
import { saveMonth, setEditorialIntent } from './actions';
import { EditorialIntentForm } from './forms';
import { savedCover } from '../../lib/production/edition';
import { Jacket } from './reel-cover';
import type { Scope } from '../../lib/stage/database';
import { stagePath, type ProjectView } from '../../lib/stage/paths';
import type { stageRepository } from '../../lib/stage/repository';
import { telegramPairingBotId } from '../../lib/telegram/config';
import { stageStatusLabels as statusLabels } from '../../lib/stage/editorial';
import { CalendarDays, Menu, Sun } from 'lucide-react';

type Repository = ReturnType<typeof stageRepository>;

type Workspace = Awaited<ReturnType<Repository['workspace']>>;

export function ProjectNavigation({ scope, view, canTriage }: { scope: Scope; view: ProjectView; canTriage: boolean }) {
  const pages: { key: ProjectView; label: string }[] = [
    { key: 'strategy', label: 'Стратегический центр' },
    { key: 'storytelling', label: 'Сериалы, цели и отчёты' },
  ];
  if (canTriage) pages.push({ key: 'inbox', label: 'Входящие идеи' }, { key: 'queue', label: 'Очередь' });
  pages.push({ key: 'diagnostics', label: 'Диагностика' });
  const current = pages.find(page => page.key === view);
  return <nav className="editorial-nav" aria-label="Разделы проекта">
    <Link href={stagePath(scope.tenant, scope.project)} aria-current={view === 'drafts' ? 'page' : undefined} prefetch={false}>
      <Sun size={17} aria-hidden />Сегодня</Link>
    <Link href={stagePath(scope.tenant, scope.project, undefined, 'calendar')} aria-current={view === 'calendar' ? 'page' : undefined} prefetch={false}>
      <CalendarDays size={17} aria-hidden />Календарь</Link>
    <details key={view}>
      <summary aria-current={current ? 'page' : undefined}><Menu size={17} aria-hidden />Ещё</summary>
      <div>{pages.map(page => <Link key={page.key} href={stagePath(scope.tenant, scope.project, undefined, page.key)}
        aria-current={view === page.key ? 'page' : undefined} prefetch={false}>{page.label}</Link>)}</div>
    </details>
  </nav>;
}

export async function ProjectOverview({ repo, scope, view, workspace }: {
  workspace:Workspace; repo: Repository; scope: Scope; view: 'queue' | 'calendar' | 'diagnostics';
}) {
  if (view === 'queue') {
    const jobs = await repo.queue(scope).catch(() => null);
    if (!jobs) return <DataUnavailable />;
    return <section className="panel detail-panel" aria-labelledby="stage-queue">
      <h2 id="stage-queue">Recent jobs</h2>
      {jobs.length ? <ol className="audit stage-events">{jobs.map(job => <li key={job.id}>
        <strong>{job.format}</strong> · {job.status} · Attempt {job.attempt}
        {job.failure && <> · {job.failure.replaceAll('_', ' ')}</>}
        {job.publication_id && <p><Link href={stagePath(scope.tenant, scope.project, job.publication_id)} prefetch={false}>
          Open generated draft
        </Link></p>}
      </li>)}</ol> : <p>No jobs in this project.</p>}
    </section>;
  }
  if (view === 'calendar') return <div className="editorial-desk">
    <Link className="button primary" prefetch={false} href={stagePath(scope.tenant,scope.project,undefined,'calendar')+'&tab=month'}>План на месяц</Link>
    <ProjectCalendar repo={repo} scope={scope} workspace={workspace} />
  </div>;
  return <section className="panel detail-panel">
    <h2>Project diagnostics</h2>
    <dl><dt>Editor database session</dt><dd>Connected</dd>
      <dt>Telegram pairing configuration</dt><dd>{telegramPairingBotId() ? 'Bot ID configured' : 'Bot ID missing'}</dd>
      <dt>Draft generation modes</dt><dd>Deterministic sample and manual ChatGPT import</dd></dl>
  </section>;
}

export async function ProjectCalendar({ repo, scope, weeks = 1, workspace }: {
  workspace?:Workspace;
  repo: Repository; scope: Scope; weeks?: 1 | 4;
}) {
  const calendar = await repo.calendar(scope, weeks).catch(() => null);
  if (!calendar) return <DataUnavailable />;
  return <CalendarEntries calendar={calendar} scope={scope} weeks={weeks} workspace={workspace} />;
}

export async function MonthCalendar({repo, scope, workspace}: {
  repo: Repository; scope: Scope; workspace: Awaited<ReturnType<Repository['workspace']>>;
}) {
  const calendar = await repo.calendar(scope,4,true).catch(() => null);
  if (!calendar) return <DataUnavailable />;
  const {from,items,planned} = calendar;
  const {brand,role} = workspace;
  const {topic,pillars,language,platforms} = brand.editorial_profile;
  const formats = enabledFormats(platforms);
  const seeds=[...new Set([topic,...pillars.split(/\r?\n/)].map(v=>v.trim()).filter(Boolean))].slice(0,4);
  const evidence = role !== 'reviewer' ? await repo.monthlySignals(scope,from,formats,seeds).catch(() => null) : null;
  const occupied = [...items.map(p => p.scheduled_on),...planned.map(p => p.planned_on)].filter((d): d is string => !!d);
  return <div className="editorial-desk">
    <div className="today-heading"><h2>План на месяц</h2>
      <Link prefetch={false} href={stagePath(scope.tenant,scope.project,undefined,'calendar')}>На неделю</Link></div>
    {role !== 'reviewer' && <MonthPlanner key={[scope.tenant,scope.project,brand.strategy_revision,from].join('/')}
      today={from} language={language} formats={formats} occupied={occupied} evidence={evidence}
      seeds={seeds}
      save={saveMonth.bind(null,scope,brand.strategy_revision,from)} />}
    <div id="month-drafts"><CalendarEntries calendar={calendar} scope={scope} weeks={4} workspace={workspace} /></div>
  </div>;
}

const dayLabel=new Intl.DateTimeFormat('ru',{day:'numeric',month:'short',weekday:'short',timeZone:'UTC'});

function CalendarEntries({calendar, scope, weeks, workspace}: {
  calendar: Awaited<ReturnType<Repository['calendar']>>; scope: Scope; weeks: 1 | 4; workspace?:Workspace;
}) {
  const { timeZone, from, items, planned } = calendar;
  const content=new Map(workspace?.items.map(p=>[p.id,p]));
  function card(item:typeof items[number]|typeof planned[number],day:string) {
    const source=content.get(item.id);
    const cover=source && savedCover(source);
    const canMove=source && source.status==='draft' && source.planned_on===day &&
      (workspace?.role==='owner'||workspace?.role==='editor');
    return <li key={item.id}>
      <div className="calendar-poster" aria-hidden>{cover ? <Jacket small cover={cover}/> :
        <span>{day.slice(-2)}</span>}</div>
      <div>
        <div className="calendar-when"><time dateTime={day}>{dayLabel.format(new Date(day))}</time>
          <span>{statusLabels[item.status]}</span></div>
        <Link prefetch={false} href={stagePath(scope.tenant,scope.project,item.id)}>{item.title}</Link>
        {canMove && <details className="calendar-move">
          <summary>Перенести</summary>
          <EditorialIntentForm day={day} action={setEditorialIntent.bind(null,scope,item.id,source.revision)}/>
        </details>}
      </div>
    </li>;
  }
  return <section className="panel detail-panel stage-project" aria-labelledby="stage-calendar">
    <h2 id="stage-calendar">{weeks===1?'Календарь на неделю':'Календарь на четыре недели'}</h2>
    <p>С <time dateTime={from}>{dayLabel.format(new Date(from))}</time> · {timeZone}</p>
    <h3>Редакционный план</h3>
    {planned.length ? <ol className="calendar-entries">{[...planned].sort((a,b)=>String(a.planned_on).localeCompare(String(b.planned_on)))
      .map(item=>item.planned_on && card(item,item.planned_on))}</ol> :
      <p>В черновиках пока нет дат на этот период.</p>}
    <h3>Утверждённое расписание</h3>
    {items.length ? <ol className="calendar-entries">{items.map(item=>item.scheduled_on && card(item,item.scheduled_on))}</ol> :
      <p>Утверждённых публикаций на этот период пока нет.</p>}
  </section>;
}

function DataUnavailable() {
  return <section className="panel detail-panel"><h2>Project data unavailable</h2>
    <p role="alert">Check your project permissions and database migrations.</p></section>;
}
