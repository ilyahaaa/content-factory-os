'use client';

import { useActionState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import type { ProjectStrategy, ServerPublication } from '../../lib/stage/database';
import { formats, type Action } from '../workflow';

export type FormState = { error?: string; message?: string; values?: Record<string, string> };
type ActionHandler = (state: FormState, form: FormData) => Promise<FormState>;

export function StageForm({ action, children }: { action: ActionHandler; children: (values: Record<string, string>) => ReactNode }) {
  const [state, submit] = useActionState(action, {});
  return <form action={submit} className="stage-form">
    {state.error && <p className="stage-error" role="alert">{state.error}</p>}
    {state.message && <p className="notice" role="status">{state.message}</p>}
    {children(state.values ?? {})}
  </form>;
}

export function Submit({ children, secondary = false, operation }: { children: ReactNode; secondary?: boolean; operation?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" name={operation ? 'operation' : undefined} value={operation}
    className={`button ${secondary ? 'secondary' : 'primary'}`} disabled={pending}>{children}</button>;
}

export function FormatField({ value }: { value?: string }) {
  return <label className="field">Формат
    <select aria-label="Формат" name="format" defaultValue={value ?? 'Threads text'}>
      {Object.keys(formats).map(format => <option key={format} value={format}>{format === 'Threads text' ? 'Текст для Threads' : format}</option>)}
    </select>
  </label>;
}

export function SignInForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Электронная почта<input type="email" name="email" autoComplete="username" required maxLength={320} /></label>
    <label className="field">Пароль<input type="password" name="password" autoComplete="current-password" required maxLength={1024} /></label>
    <Submit>Войти</Submit>
  </>}</StageForm>;
}

export function SignOutForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <Submit secondary>Выйти</Submit>}</StageForm>;
}

export function ProjectForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{values => <>
    <label className="field">Название проекта<input name="name" required maxLength={100} defaultValue={values.name} /></label>
    <label className="field">Аудитория<textarea name="audience" rows={3} required maxLength={1000} defaultValue={values.audience} /></label>
    <label className="field">Голос бренда<textarea name="voice" rows={3} required maxLength={1000} defaultValue={values.voice} /></label>
    <Submit>Создать проект</Submit>
  </>}</StageForm>;
}

const workflowLabels: Record<Action, string> = {
  start: 'Начать черновик', submit: 'Отправить на согласование', approve: 'Согласовать текст', reject: 'Отклонить с комментарием',
  revise: 'Вернуть в черновик', schedule: 'Запланировать', publish: 'Отметить ручную публикацию',
};

type Revision = { id: string; revision: number };

function RevisionFields({ item }: { item: Revision }) {
  return <>
    <input type="hidden" name="publication" value={item.id} />
    <input type="hidden" name="revision" value={item.revision} />
  </>;
}

export function CreatePublicationForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{values => <>
    <input type="hidden" name="operation" value="create" />
    <label className="field">Заголовок<input name="title" required maxLength={160} defaultValue={values.title} /></label>
    <FormatField value={values.format} />
    <label className="field">Начальный статус<select aria-label="Начальный статус" name="initialStatus" defaultValue={values.initialStatus ?? 'draft'}>
      <option value="draft">Черновик</option><option value="idea">Идея</option>
    </select></label>
    <Submit>Создать материал</Submit>
  </>}</StageForm>;
}

export function EditPublicationForm({ action, item }: { action: ActionHandler; item: ServerPublication }) {
  return <StageForm action={action}>{values => <>
    <input type="hidden" name="operation" value="edit" />
    <RevisionFields item={item} />
    <label className="field">Заголовок<input name="title" required maxLength={160} defaultValue={values.title ?? item.title} /></label>
    <FormatField value={values.format ?? item.format} />
    <label className="field">Текст<textarea name="body" rows={8} maxLength={20000} defaultValue={values.body ?? item.body} /></label>
    <p className="stage-hint">Разделяйте слайды карусели и сцены Reels пустыми строками. Перед согласованием сохраните текст.</p>
    <Submit>Сохранить текст</Submit>
  </>}</StageForm>;
}

export function WorkflowForm({ action, item, operations }: { action: ActionHandler; item: Revision; operations: Action[] }) {
  const rejection = operations.includes('reject');
  const scheduling = operations.includes('schedule');
  const other = operations.filter(operation => operation !== 'reject' && operation !== 'schedule');

  return <div className="stage-workflow">
    {other.length > 0 && <StageForm action={action}>{() => <>
      <RevisionFields item={item} />
      {other.includes('publish') && <p className="stage-hint">Отметьте публикацию после размещения материала вручную.</p>}
      <div className="action-row">{other.map(operation => <Submit key={operation} operation={operation}
        secondary={operation === 'revise'}>{workflowLabels[operation]}</Submit>)}</div>
    </>}</StageForm>}
    {rejection && <StageForm action={action}>{values => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="reject" />
      <label className="field">Причина отклонения<textarea name="note" rows={3} required maxLength={2000} defaultValue={values.note} /></label>
      <Submit secondary>{workflowLabels.reject}</Submit>
    </>}</StageForm>}
    {scheduling && <StageForm action={action}>{values => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="schedule" />
      <label className="field">Дата публикации<input type="date" name="date" required defaultValue={values.date} /></label>
      <Submit>{workflowLabels.schedule}</Submit>
    </>}</StageForm>}
  </div>;
}

export function DeletePublicationForm({ action, item }: { action: ActionHandler; item: Revision }) {
  return <details className="audit">
    <summary>Удалить идею или черновик</summary>
    <p>The publication will be removed from the workspace list. Audit history is retained.</p>
    <StageForm action={action}>{() => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="delete" />
      <Submit secondary>Confirm deletion</Submit>
    </>}</StageForm>
  </details>;
}

export function ManualDraftForm({ action, prompt }: { action: ActionHandler; prompt: string }) {
  return <details className="audit">
    <summary>Manual mode · ChatGPT export and import</summary>
    <p>Copy the prompt after checking what it contains. Paste the returned JSON to save a new draft revision.</p>
    <label className="field">Prompt<textarea readOnly value={prompt} rows={7} /></label>
    <StageForm action={action}>{() => <>
      <label className="field">Returned JSON<textarea name="manual" required maxLength={30000} rows={6} /></label>
      <Submit secondary>Import draft revision</Submit>
    </>}</StageForm>
  </details>;
}

export function StrategyForm({ action, strategy }: { action: ActionHandler; strategy: ProjectStrategy }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Аудитория<textarea name="audience" rows={2} required maxLength={1000} defaultValue={strategy.audience} /></label>
    <label className="field">Editorial voice<textarea name="voice" rows={2} required maxLength={1000} defaultValue={strategy.voice} /></label>
    <label className="field">Preferred hook<input name="hook" maxLength={250} defaultValue={strategy.hook} /></label>
    <label className="field">Call to action<input name="cta" maxLength={250} defaultValue={strategy.cta} /></label>
    <label className="field">Evidence and fact-check notes<textarea name="evidence" rows={2}
      maxLength={500} defaultValue={strategy.evidence_notes} /></label>
    <label className="field">Reviewed project reference<input name="source" type="url" maxLength={500}
      defaultValue={strategy.reviewed_source_url} /></label>
    <label><input name="sourceReviewed" type="checkbox" /> I checked this reference and may share its URL</label>
    <label className="field">Язык материала<select name="language" defaultValue={strategy.editorial_profile.language}>
      <option value="en">English</option><option value="ru">Русский</option>
    </select></label>
    <label className="field">Палитра бренда<select name="theme" defaultValue={strategy.editorial_profile.theme}>
      <option value="midnight">Midnight</option><option value="paper">Paper</option><option value="cobalt">Cobalt</option>
    </select></label>
    <fieldset><legend>Платформы</legend>
      {(['threads', 'instagram'] as const).map(platform => <label key={platform}>
        <input type="checkbox" name="platforms" value={platform} defaultChecked={strategy.editorial_profile.platforms.includes(platform)} />
        {platform}
      </label>)}
    </fieldset>
    <label className="field">Тематика<input name="topic" maxLength={250} defaultValue={strategy.editorial_profile.topic} /></label>
    <label className="field">Рубрики<textarea name="pillars" rows={2} maxLength={1500} defaultValue={strategy.editorial_profile.pillars} /></label>
    <label className="field">Варианты монетизации<textarea name="monetization" rows={2}
      maxLength={1000} defaultValue={strategy.editorial_profile.monetization} /></label>
    <Submit secondary>Save strategy</Submit>
  </>}</StageForm>;
}

export function EditorialIntentForm({ action, day }: { action: ActionHandler; day?: string | null }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Editorial plan date<input type="date" name="plannedDate" defaultValue={day ?? ''} /></label>
    <Submit secondary>Save plan date</Submit>
  </>}</StageForm>;
}

export function ProjectTemplateForm({ action }: { action: ActionHandler }) {
  return <details className="audit">
    <summary>Import a project starter template</summary>
    <p>Paste a starter JSON file. Import creates a project from its name and editorial strategy.</p>
    <StageForm action={action}>{() => <>
      <label className="field">Project template JSON<textarea name="template" rows={5} maxLength={16000} required /></label>
      <Submit secondary>Import project template</Submit>
    </>}</StageForm>
  </details>;
}

export function MetricsImportForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Daily metrics JSON<textarea name="metrics" maxLength={1024} rows={4} required
      placeholder='{"date":"2026-01-01","views":125,"reactions":12,"comments":2,"shares":1,"reach":100,"saves":2,"clicks":3,"follows":1}' /></label>
    <Submit secondary>Import daily metrics</Submit>
  </>}</StageForm>;
}

export function MockPublicationForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <Submit secondary>Симулировать публикацию</Submit>}</StageForm>;
}
