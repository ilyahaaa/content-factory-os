import Link from 'next/link';
import type { Scope } from '../../lib/stage/database';
import { stagePath, type ProjectView } from '../../lib/stage/paths';
import type { stageRepository } from '../../lib/stage/repository';
import { telegramPairingBotId } from '../../lib/telegram/config';
import { statusLabels } from '../workflow';

type Repository = ReturnType<typeof stageRepository>;

export function ProjectNavigation({ scope, view, canTriage }: { scope: Scope; view: ProjectView; canTriage: boolean }) {
  const pages: { key: ProjectView; label: string }[] = [{ key: 'drafts', label: 'Черновики и предпросмотр' }];
  if (canTriage) pages.push({ key: 'inbox', label: 'Входящие идеи' }, { key: 'queue', label: 'Очередь' });
  pages.push({ key: 'calendar', label: 'Календарь' }, { key: 'diagnostics', label: 'Диагностика' });
  return <nav className="stage-project-nav" aria-label="Разделы проекта">
    {pages.map(page => <Link key={page.key} href={stagePath(scope.tenant, scope.project, undefined, page.key)}
      className="button secondary" aria-current={view === page.key ? 'page' : undefined} prefetch={false}>{page.label}</Link>)}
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
  if (view === 'calendar') {
    const calendar = await repo.calendar(scope).catch(() => null);
    if (!calendar) return <DataUnavailable />;
    const { timeZone, from, items, planned } = calendar;
    return <section className="panel detail-panel" aria-labelledby="stage-calendar">
      <h2 id="stage-calendar">This week</h2>
      <p>Week of <time dateTime={from}>{from}</time> · {timeZone}</p>
      <h3>Editorial plan</h3>
      {planned.length ? <ol className="audit stage-events">{planned.map(item => <li key={item.id}>
        <time dateTime={item.planned_on ?? undefined}>{item.planned_on}</time> · {statusLabels[item.status]} ·{' '}
        <Link href={stagePath(scope.tenant, scope.project, item.id)} prefetch={false}>{item.title}</Link>
      </li>)}</ol> : <p>No draft or idea dates in this week’s plan.</p>}
      <h3>Approved schedule</h3>
      {items.length ? <ol className="audit stage-events">{items.map(item => <li key={item.id}>
        <time dateTime={item.scheduled_on ?? undefined}>{item.scheduled_on}</time> · {statusLabels[item.status]} ·{' '}
        <Link href={stagePath(scope.tenant, scope.project, item.id)} prefetch={false}>{item.title}</Link>
      </li>)}</ol> : <p>No scheduled publications this week.</p>}
    </section>;
  }
  return <section className="panel detail-panel">
    <h2>Project diagnostics</h2>
    <dl><dt>Editor database session</dt><dd>Connected</dd>
      <dt>Telegram pairing configuration</dt><dd>{telegramPairingBotId() ? 'Bot ID configured' : 'Bot ID missing'}</dd>
      <dt>Draft generation modes</dt><dd>Deterministic sample and manual ChatGPT import</dd></dl>
  </section>;
}

function DataUnavailable() {
  return <section className="panel detail-panel"><h2>Project data unavailable</h2>
    <p role="alert">Check your project permissions and database migrations.</p></section>;
}
