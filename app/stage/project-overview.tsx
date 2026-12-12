import Link from 'next/link';
import type { Scope } from '../../lib/stage/database';
import { stagePath, type ProjectView } from '../../lib/stage/paths';
import type { stageRepository } from '../../lib/stage/repository';
import { telegramPairingBotId } from '../../lib/telegram/config';
import { stageStatusLabels as statusLabels } from '../../lib/stage/editorial';
import { CalendarDays, Menu, Sun } from 'lucide-react';

type Repository = ReturnType<typeof stageRepository>;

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

export async function ProjectOverview({ repo, scope, view }: {
  repo: Repository; scope: Scope; view: 'queue' | 'calendar' | 'diagnostics';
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
  if (view === 'calendar') return <ProjectCalendar repo={repo} scope={scope} />;
  return <section className="panel detail-panel">
    <h2>Project diagnostics</h2>
    <dl><dt>Editor database session</dt><dd>Connected</dd>
      <dt>Telegram pairing configuration</dt><dd>{telegramPairingBotId() ? 'Bot ID configured' : 'Bot ID missing'}</dd>
      <dt>Draft generation modes</dt><dd>Deterministic sample and manual ChatGPT import</dd></dl>
  </section>;
}

export async function ProjectCalendar({ repo, scope, weeks = 1 }: {
  repo: Repository; scope: Scope; weeks?: 1 | 4;
}) {
  const calendar = await repo.calendar(scope, weeks).catch(() => null);
  if (!calendar) return <DataUnavailable />;
  const { timeZone, from, items, planned } = calendar;
  return <section className="panel detail-panel stage-project" aria-labelledby="stage-calendar">
    <h2 id="stage-calendar">{weeks === 1 ? 'Календарь на неделю' : 'Календарь на четыре недели'}</h2>
    <p>С <time dateTime={from}>{from}</time> · {timeZone}</p>
    <h3>Редакционный план</h3>
    {planned.length ? <ol className="audit stage-events">{planned.map(item => <li key={item.id}>
      <time dateTime={item.planned_on ?? undefined}>{item.planned_on}</time> · {statusLabels[item.status]} ·{' '}
      <Link href={stagePath(scope.tenant, scope.project, item.id)} prefetch={false}>{item.title}</Link>
    </li>)}</ol> : <p>В черновиках пока нет дат на этот период.</p>}
    <h3>Утверждённое расписание</h3>
    {items.length ? <ol className="audit stage-events">{items.map(item => <li key={item.id}>
      <time dateTime={item.scheduled_on ?? undefined}>{item.scheduled_on}</time> · {statusLabels[item.status]} ·{' '}
      <Link href={stagePath(scope.tenant, scope.project, item.id)} prefetch={false}>{item.title}</Link>
    </li>)}</ol> : <p>Утверждённых публикаций на этот период пока нет.</p>}
  </section>;
}

function DataUnavailable() {
  return <section className="panel detail-panel"><h2>Project data unavailable</h2>
    <p role="alert">Check your project permissions and database migrations.</p></section>;
}
