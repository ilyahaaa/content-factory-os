import type { Database } from '../../lib/stage/database';
import { editorialIdeas } from '../../lib/production/ideas';
import Link from 'next/link';
import { carouselPath, carouselSlides, visualThemes } from '../../lib/production/carousel';
import { manualProvider } from '../../lib/production/manual';
import type { stageRepository } from '../../lib/stage/repository';
import type { Scope } from '../../lib/stage/database';
import { metricRecommendation } from '../../lib/stage/metrics';
import { stagePath } from '../../lib/stage/paths';
import { type adaptationSource, editorialDay, formatNames, nextMaterial, perThousand, stageStatusLabels } from '../../lib/stage/editorial';
import { ArrowRight, Plus } from 'lucide-react';
import { savedCover } from '../../lib/production/edition';
import { CoverDownload } from './reel-cover';
import { readIssue } from '../../lib/production/dispatch';
import { PressDesk } from './press-desk';
import { ReelPacket } from './reel-packet';
import { ReelStudio } from './reel-studio';
import { CopyText } from './copy-text';
import { allowedActions, allowEdit, canRun } from '../../lib/stage/validation';
import CopyPreview from '../copy-preview';
import type { Status } from '../workflow';
import { applyPublication, startReel, importManualDraft, importPublicationMetrics, setEditorialIntent, simulatePublication } from './actions';
import { QuickReelForm, CreatePublicationForm, DeletePublicationForm, EditorialIntentForm, EditPublicationForm, ManualDraftForm, MetricsImportForm, MockPublicationForm, WorkflowForm } from './forms';

const nextAction: Record<Status, string> = {
  draft: 'Продолжить черновик', idea: 'Развить идею', in_review: 'Проверить версию',
  approved: 'Выбрать дату', scheduled: 'Подготовить к выпуску', published: 'Посмотреть результаты',
};

type Workspace = Awaited<ReturnType<ReturnType<typeof stageRepository>['workspace']>>;

export function ProjectWorkspace({ viewer, scope, workspace, linked, adaptation, startInStudio, canExport }: {
  viewer: string; canExport: boolean;
  startInStudio?: boolean;
  scope: Scope; workspace: Workspace; adaptation?: ReturnType<typeof adaptationSource> | null;
  linked?: Database['public']['Tables']['storytelling_publications']['Row'] | null;
}) {
  const { tenant, project } = scope;
  const { role, brand, selected, items, events } = workspace;
  const action = applyPublication.bind(null, scope);
  const editable = selected && allowEdit(role, selected);
  const manual = !linked && editable && selected.status === 'draft'
    ? { ...scope, id: selected.id, revision: selected.revision, format: selected.format } : null;
  const suggestions = brand.editorial_profile ? editorialIdeas(brand.editorial_profile) : [];
  const carousel = selected?.format === 'Carousel' ? carouselSlides(selected.title, selected.body) : null;
  const restored = selected?.format==='Carousel'&&!linked&&role!=='reviewer'
    ? readIssue(selected.title,selected.body,brand.editorial_profile.language) : null;
  const cover = selected && !linked && role!=='reviewer' ? savedCover(selected) : null;
  const today = editorialDay(workspace.project.editorial_timezone);
  const focus = nextMaterial(items, role, today);
  const focusDay = focus?.scheduled_on ?? focus?.planned_on;
  const scheduled = selected?.status === 'scheduled' && role !== 'reviewer';
  const release = scheduled && canExport ? '/stage/export?' + new URLSearchParams({
    tenant, project, publication: selected.id, revision: String(selected.revision), release: '1',
  }) : null;

  return <div className="editorial-desk">
    {!selected && <>
      <div className="today-heading">
        <h2>Сегодня</h2>
        <time dateTime={today}>{new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(today))}</time>
      </div>
      {focus && <Link className="today-lead" href={stagePath(tenant, project, focus.id)} prefetch={false}>
        <span>{formatNames[focus.format]} · {stageStatusLabels[focus.status]}
          {focusDay && <> · {focusDay < today ? 'Срок прошёл' : focusDay === today ? 'Сегодня' : focusDay}</>}</span>
        <h3>{focus.title}</h3>
        <strong>{nextAction[focus.status]} <ArrowRight size={18} aria-hidden /></strong>
      </Link>}
      {canRun(role, 'create') && <>
        {brand.editorial_profile.platforms.includes('instagram')&&
          <PressDesk key={[viewer,tenant,project,today,brand.strategy_revision].join('/')} lang={brand.editorial_profile.language}
            options={{scope,viewer,revision:brand.strategy_revision,today}}/>}
        <QuickReelForm action={startReel.bind(null,scope)} language={brand.editorial_profile.language} />
        {brand.editorial_profile.platforms.includes('instagram') && <ReelPacket key={[viewer,tenant,project].join('/')} viewer={viewer} scope={scope}
          revision={brand.strategy_revision} today={today} language={brand.editorial_profile.language}
          titles={items.filter(r=>r.format==='Reels storyboard').map(r=>r.title)}
          occupied={items.flatMap(r=>[r.scheduled_on,r.planned_on].filter((d): d is string=>!!d))} />}
        <details className="new-draft">
          <summary><Plus size={18} aria-hidden />Новый материал</summary>
          <CreatePublicationForm action={action} />
        </details>
      </>}
      {suggestions.length > 0 && <details className="audit">
        <summary>Идеи по редакционным рубрикам</summary>
        <ul>{suggestions.map(idea => <li key={idea.title}>{idea.format} · {idea.title}</li>)}</ul>
      </details>}
    </>}
    {selected && <section className="panel editor stage-editor" aria-label="Редактор материала">
      {scheduled && !canExport && <p className="notice" role="status">Чистовой экспорт пока недоступен. Проверьте согласования, неделю и аккаунты в <Link
        href={stagePath(tenant,project,undefined,'strategy')} prefetch={false}>стратегическом центре</Link>.
        {selected.format==='Reels storyboard' && !linked && ' Можно скачать пробный ролик.'}</p>}
      {selected.format === 'Reels storyboard' && selected.body.trim() && !linked && role !== 'reviewer' &&
        ['draft', 'in_review', 'approved', 'scheduled'].includes(selected.status) &&
        <ReelStudio memoryKey={[viewer,tenant,project,selected.id].join('/')} key={viewer+selected.id} startOpen={startInStudio} revision={selected.revision} body={selected.body} language={brand.editorial_profile.language}
          edit={editable && selected.status==='draft' ? {id:selected.id,title:selected.title,action} : undefined}
          release={release ? release + '&as=txt' : null} />}
      {restored&&<PressDesk key={selected.id+'/'+selected.revision} lang={brand.editorial_profile.language} saved={restored}/>}
      {cover && <CoverDownload key={selected.id+'/'+selected.revision} cover={cover} revision={selected.revision}
        body={selected.body} release={release}/>}
      <div key={`${selected.id}/${selected.revision}`}>
        <p className="stage-hint">{formatNames[selected.format]} · {stageStatusLabels[selected.status]} · Версия {selected.revision}
          {selected.scheduled_on && <> · <time dateTime={selected.scheduled_on}>{selected.scheduled_on}</time></>}</p>
        {linked && <p>Источник — утверждённый отчёт, версия {linked.report_revision}. План — версия {linked.week_version}.
          Цифры и текст отчёта защищены от правок.</p>}
        {editable && !linked ? <EditPublicationForm item={selected} action={action} /> :
          <CopyPreview copy={{ title: selected.title, format: selected.format, body: selected.body }} russian />}
        <div className="saved-actions">
          {release && <CopyText source={{ url: release + '&as=txt' }} label="Скопировать текст" />}
          {manual && <ManualDraftForm action={importManualDraft.bind(null, manual)} adaptation={adaptation}
            prompt={manualProvider.exportPrompt(manual, selected, brand)} />}
          {selected.format === 'Carousel' && <p><Link className="button secondary" prefetch={false}
            href={stagePath(tenant,project,selected.id,'visual')}>Мультимедийная карусель</Link></p>}
          {selected.status === 'draft' && !selected.body.trim() ? <p className="stage-hint">Для согласования сначала сохраните текст.</p> :
            <WorkflowForm action={action} item={selected} operations={allowedActions(role, selected).filter(op=>op!=='publish'||canExport)} />}
          {editable && <details className="audit"><summary>Дата в плане{selected.planned_on && ' · ' + selected.planned_on}</summary>
            <EditorialIntentForm action={setEditorialIntent.bind(null, scope, selected.id, selected.revision)} day={selected.planned_on} />
          </details>}
          {manual && selected.body.trim() && <details className="audit">
            <summary>Создать в другом формате</summary>
            <p className="stage-hint">Новый черновик получит отдельное согласование. В нём можно адаптировать эту версию через ChatGPT вручную.</p>
            <CreatePublicationForm action={action} source={selected} />
          </details>}
          {selected.format === 'Carousel' && <details className="audit">
            <summary>Скачать слайды PNG</summary>
            {carousel ? <>
              <ul>{visualThemes.map(theme => <li key={theme}>
                {theme}{' · '}
                <a href={carouselPath(scope, selected.id, selected.revision, 0, { theme, preview: true })}>Просмотр</a>
                {' · '}<a href={carouselPath(scope, selected.id, selected.revision, 0, { theme })} download>1080×1080</a>
                {' · '}<a href={carouselPath(scope, selected.id, selected.revision, 0, { theme, size: 'story' })} download>1080×1920</a>
              </li>)}</ul>
              <ul>{carousel.slice(1).map((_, index) => <li key={index}>
                <a href={carouselPath(scope, selected.id, selected.revision, index + 1)} download>Слайд {index + 1} · 1080×1350</a>
              </li>)}</ul>
            </> : <p>Сократите текст или замените неподдерживаемые символы.</p>}
          </details>}

          {(selected.status === 'approved' || selected.status === 'scheduled') && <details className="audit">
            <summary>Экспорт JSON и проверка</summary>
            <a className="button secondary" href={'/stage/export?' + new URLSearchParams({ tenant, project,
              publication: selected.id, revision: String(selected.revision) })} download>Скачать согласованный текст (JSON)</a>
            {release && <>
              <a className="button secondary" href={release} download>Выгрузить для ручной публикации</a>
            </>}
            {scheduled && <MockPublicationForm action={simulatePublication.bind(null, scope, selected.id, selected.revision)} />}
          </details>}
          {selected.status === 'published' && <section className="performance">
            <h2>Разбор публикации</h2>
            <p>{metricRecommendation(workspace.metrics)}</p>
            {workspace.metrics.length > 0 && <>
              <p className="stage-hint">Действия на 1 000 просмотров по дням. Прочерк означает, что данных нет или просмотров пока не было.</p>
              <table>
                <thead><tr><th>Дата</th><th>Пересылки</th><th>Сохранения</th></tr></thead>
                <tbody>{workspace.metrics.map(row => <tr key={row.measured_on}>
                  <td>{row.measured_on}</td>
                  <td>{perThousand(row.shares, row.views)?.toLocaleString('ru') ?? '—'}</td>
                  <td>{perThousand(row.saves, row.views)?.toLocaleString('ru') ?? '—'}</td>
                </tr>)}</tbody>
              </table>
              <details className="audit"><summary>Исходные показатели</summary><ul>{workspace.metrics.map(row => <li key={row.measured_on}>
                {row.measured_on} · Просмотры {row.views} · Реакции {row.reactions} · Комментарии {row.comments} · Пересылки {row.shares}
                {row.reach != null && <> · Охват {row.reach} · Сохранения {row.saves} · Переходы {row.clicks} · Подписки {row.follows}</>}
              </li>)}</ul></details>
            </>}
            {role !== 'reviewer' && <MetricsImportForm action={importPublicationMetrics.bind(null, scope, selected.id)} />}
          </section>}
          {editable && <DeletePublicationForm action={action} item={selected} />}
        </div>
      </div>
    </section>}
    {!selected && <section className="panel studio-list" aria-labelledby="stage-publications">
      <div className="panel-header"><h2 id="stage-publications">Материалы</h2><small>{items.length}</small></div>
      {!items.length && <p className="empty">В проекте пока нет материалов.</p>}
      {items.length === 100 && <p className="empty">Показаны 100 последних изменённых материалов.</p>}
      {items.map(item => <Link key={item.id} href={stagePath(tenant, project, item.id)} prefetch={false} className="studio-row">
        <strong>{item.title}</strong>
        <span><small>{formatNames[item.format]}</small><span className="editorial-status">{stageStatusLabels[item.status]}</span></span>
      </Link>)}
    </section>}
    <details className="audit">
      <summary>История проекта</summary>
      <ol className="audit stage-events">{events.map(event => <li key={event.id}>
        <strong>{event.action.replaceAll('_', ' ')}</strong> · <time dateTime={event.created_at}>{event.created_at}</time>
        {event.publication_revision && <> · Версия {event.publication_revision}</>}
        <p>Участник <code>{event.actor_id}</code>{event.publication_id && <> · Материал <code>{event.publication_id}</code></>}</p>
        {event.note && <p>{event.note}</p>}
      </li>)}</ol>
    </details>
  </div>;
}
