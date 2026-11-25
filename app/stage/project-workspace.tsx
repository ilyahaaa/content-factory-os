import { editorialIdeas } from '../../lib/production/ideas';
import Link from 'next/link';
import { carouselPath, carouselSlides, visualThemes } from '../../lib/production/carousel';
import { manualProvider } from '../../lib/production/manual';
import type { stageRepository } from '../../lib/stage/repository';
import type { Scope } from '../../lib/stage/database';
import { metricRecommendation } from '../../lib/stage/metrics';
import { stagePath } from '../../lib/stage/paths';
import { inboxPath } from '../../lib/telegram/inbox';
import { allowedActions, allowEdit, canRun } from '../../lib/stage/validation';
import CopyPreview from '../copy-preview';
import { channelFor, type Status } from '../workflow';
import { applyPublication, importManualDraft, importPublicationMetrics, setEditorialIntent, simulatePublication, updateProjectStrategy } from './actions';
import { CreatePublicationForm, DeletePublicationForm, EditorialIntentForm, EditPublicationForm, ManualDraftForm, MetricsImportForm, MockPublicationForm, StrategyForm, WorkflowForm } from './forms';

const stageStatusLabels: Record<Status, string> = {
  idea: 'Идея',
  draft: 'Черновик',
  in_review: 'На согласовании',
  approved: 'Согласовано',
  scheduled: 'Запланировано',
  published: 'Опубликовано',
};

type Workspace = Awaited<ReturnType<ReturnType<typeof stageRepository>['workspace']>>;

export function ProjectWorkspace({ scope, workspace }: { scope: Scope; workspace: Workspace }) {
  const { tenant, project } = scope;
  const { role, brand, selected, items, events } = workspace;
  const action = applyPublication.bind(null, scope);
  const editable = selected && allowEdit(role, selected);
  const manual = editable && selected.status === 'draft'
    ? { ...scope, id: selected.id, revision: selected.revision, format: selected.format } : null;
  const suggestions = brand.editorial_profile ? editorialIdeas(brand.editorial_profile) : [];
  const carousel = selected?.format === 'Carousel' ? carouselSlides(selected.title, selected.body) : null;
  return <>
    <section className="panel detail-panel stage-project">
      <div className="section-heading">
        <h2>{workspace.project.name}</h2>
        <span className="count">{role}</span>
      </div>
      {canRun(role, 'create') && <Link href={inboxPath(scope)} className="button secondary" prefetch={false}>Входящие идеи</Link>}
      <details className="audit">
        <summary>Редакционная стратегия · версия {brand.strategy_revision}</summary>
        {role === 'owner' ? <StrategyForm key={brand.strategy_revision}
          action={updateProjectStrategy.bind(null, scope, brand.strategy_revision)} strategy={brand} />
          : <dl><dt>Audience</dt><dd>{brand.audience}</dd><dt>Voice</dt><dd>{brand.voice}</dd>
            {brand.hook && <><dt>Preferred hook</dt><dd>{brand.hook}</dd></>}
            {brand.cta && <><dt>Call to action</dt><dd>{brand.cta}</dd></>}</dl>}
        {role === 'owner' && <a className="button secondary"
          href={'/stage/project-template?' + new URLSearchParams({ tenant, project })} download>Download project starter JSON</a>}
        {brand.reviewed_source_url && <p>Owner-reviewed project reference · {brand.reviewed_source_url}
          {brand.reviewed_source_at && <> · <time dateTime={brand.reviewed_source_at}>{brand.reviewed_source_at.slice(0, 10)}</time></>}
        </p>}
      </details>
      {suggestions.length > 0 && <details className="audit">
        <summary>Идеи по редакционным рубрикам</summary>
        <ul>{suggestions.map(idea => <li key={idea.title}>{idea.format} · {idea.title}</li>)}</ul>
      </details>}
      {canRun(role, 'create') && <details className="audit">
        <summary>Новый материал</summary>
        <CreatePublicationForm action={action} />
      </details>}
    </section>
    <div className="studio-grid">
      <section className="panel studio-list" aria-labelledby="stage-publications">
        <div className="panel-header"><h2 id="stage-publications">Материалы</h2></div>
        {!items.length && <p className="empty">В проекте пока нет материалов.</p>}
        {items.length === 100 && <p className="empty">Showing the 100 most recently updated publications.</p>}
        {items.map(item => <Link key={item.id} href={stagePath(tenant, project, item.id)} prefetch={false}
          aria-current={item.id === selected?.id ? 'page' : undefined}
          className={`studio-row ${item.id === selected?.id ? 'selected' : ''}`}>
          <strong>{item.title}</strong>
          <span><small>{item.format === 'Threads text' ? 'Текст для Threads' : item.format}</small><span className={`badge ${item.status.replaceAll('_', '-')}`}>{stageStatusLabels[item.status]}</span></span>
        </Link>)}
      </section>
      <section className="panel editor stage-editor" aria-label="Редактор материала">
        {selected ? <div key={`${selected.id}/${selected.revision}`}>
          <h2>{selected.title}</h2>
          <p className="stage-hint">{stageStatusLabels[selected.status]} · Версия {selected.revision}
            {selected.scheduled_on ? <> · <time dateTime={selected.scheduled_on}>{selected.scheduled_on}</time></> : null}</p>
          {editable && <EditorialIntentForm
            action={setEditorialIntent.bind(null, scope, selected.id, selected.revision)} day={selected.planned_on} />}
          {editable && <EditPublicationForm action={action} item={selected} />}
          {manual && <ManualDraftForm action={importManualDraft.bind(null, manual)} prompt={manualProvider.exportPrompt(manual, selected, brand)} />}
          <CopyPreview copy={{ title: selected.title, format: selected.format, body: selected.body }} />
          {selected.format === 'Carousel' && <details className="audit">
            <summary>Download carousel images</summary>
            {carousel ? <>
              <ul>{visualThemes.map(theme => <li key={theme}>
                {theme}{' · '}
                <a href={carouselPath(scope, selected.id, selected.revision, 0, { theme, preview: true })}>Preview</a>
                {' · '}<a href={carouselPath(scope, selected.id, selected.revision, 0, { theme })} download>1080×1080</a>
                {' · '}<a href={carouselPath(scope, selected.id, selected.revision, 0, { theme, size: 'story' })} download>1080×1920</a>
              </li>)}</ul>
              <ul>{carousel.slice(1).map((_, index) => <li key={index}>
                <a href={carouselPath(scope, selected.id, selected.revision, index + 1)} download>Slide {index + 1} · 1080×1350</a>
              </li>)}</ul>
            </> : <p>The copy exceeds the layout limit or uses unsupported characters. Review the text before rendering.</p>}
          </details>}
          <p className="stage-hint">Канал · {channelFor(selected.format)}</p>
          {(selected.status === 'approved' || selected.status === 'scheduled') && <a className="button secondary"
            href={'/stage/export?' + new URLSearchParams({ tenant, project, publication: selected.id,
              revision: String(selected.revision) })} download>Скачать согласованный текст (JSON)</a>}
          {selected.status === 'scheduled' && role !== 'reviewer' && <MockPublicationForm
            action={simulatePublication.bind(null, scope, selected.id, selected.revision)} />}
          {selected.status === 'published' && <details className="audit">
            <summary>Publication metrics</summary>
            <p>{metricRecommendation(workspace.metrics)}</p>
            {workspace.metrics.length > 0 && <ul>{workspace.metrics.map(row => <li key={row.measured_on}>
              <time dateTime={row.measured_on}>{row.measured_on}</time> · {row.views} views · {row.reactions} reactions ·{' '}
              {row.comments} comments · {row.shares} shares
              {row.reach != null && <> · {row.reach} reach · {row.saves} saves · {row.clicks} clicks · {row.follows} follows</>}
            </li>)}</ul>}
            {role !== 'reviewer' && <MetricsImportForm action={importPublicationMetrics.bind(null, scope, selected.id)} />}
          </details>}
          <WorkflowForm action={action} item={selected} operations={allowedActions(role, selected)} />
          {editable && <DeletePublicationForm action={action} item={selected} />}
        </div> : <p className="empty">Выберите материал для редактирования.</p>}
      </section>
    </div>
    <section className="panel detail-panel stage-project" aria-labelledby="stage-audit">
      <h2 id="stage-audit">История проекта</h2>
      <ol className="audit stage-events">{events.map(event => <li key={event.id}>
        <strong>{event.action.replaceAll('_', ' ')}</strong> · <time dateTime={event.created_at}>{event.created_at}</time>
        {event.publication_revision && <> · Версия {event.publication_revision}</>}
        <p>Actor <code>{event.actor_id}</code>{event.publication_id && <> · Publication <code>{event.publication_id}</code></>}</p>
        {event.note && <p>{event.note}</p>}
      </li>)}</ol>
    </section>
  </>;
}
