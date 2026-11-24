'use client';

import { useActionState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import type { ServerPublication } from '../../lib/stage/database';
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
  return <label className="field">Format
    <select aria-label="Format" name="format" defaultValue={value ?? 'Threads text'}>
      {Object.keys(formats).map(format => <option key={format}>{format}</option>)}
    </select>
  </label>;
}

export function SignInForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Email<input type="email" name="email" autoComplete="username" required maxLength={320} /></label>
    <label className="field">Password<input type="password" name="password" autoComplete="current-password" required maxLength={1024} /></label>
    <Submit>Sign in</Submit>
  </>}</StageForm>;
}

export function SignOutForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <Submit secondary>Sign out</Submit>}</StageForm>;
}

export function ProjectForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{values => <>
    <label className="field">Project name<input name="name" required maxLength={100} defaultValue={values.name} /></label>
    <label className="field">Audience<textarea name="audience" rows={3} required maxLength={1000} defaultValue={values.audience} /></label>
    <label className="field">Brand voice<textarea name="voice" rows={3} required maxLength={1000} defaultValue={values.voice} /></label>
    <Submit>Create project</Submit>
  </>}</StageForm>;
}

const workflowLabels: Record<Action, string> = {
  start: 'Start draft', submit: 'Request review', approve: 'Approve copy', reject: 'Reject with note',
  revise: 'Return to draft', schedule: 'Schedule', publish: 'Record manual publication',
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
    <label className="field">Title<input name="title" required maxLength={160} defaultValue={values.title} /></label>
    <FormatField value={values.format} />
    <label className="field">Start as<select aria-label="Start as" name="initialStatus" defaultValue={values.initialStatus ?? 'draft'}>
      <option value="draft">Draft</option><option value="idea">Idea</option>
    </select></label>
    <Submit>Create publication</Submit>
  </>}</StageForm>;
}

export function EditPublicationForm({ action, item }: { action: ActionHandler; item: ServerPublication }) {
  return <StageForm action={action}>{values => <>
    <input type="hidden" name="operation" value="edit" />
    <RevisionFields item={item} />
    <label className="field">Title<input name="title" required maxLength={160} defaultValue={values.title ?? item.title} /></label>
    <FormatField value={values.format ?? item.format} />
    <label className="field">Copy<textarea name="body" rows={8} maxLength={20000} defaultValue={values.body ?? item.body} /></label>
    <p className="stage-hint">Separate carousel slides or Reels scenes with blank lines. Save copy before requesting review.</p>
    <Submit>Save copy</Submit>
  </>}</StageForm>;
}

export function WorkflowForm({ action, item, operations }: { action: ActionHandler; item: Revision; operations: Action[] }) {
  const rejection = operations.includes('reject');
  const scheduling = operations.includes('schedule');
  const other = operations.filter(operation => operation !== 'reject' && operation !== 'schedule');

  return <div className="stage-workflow">
    {other.length > 0 && <StageForm action={action}>{() => <>
      <RevisionFields item={item} />
      {other.includes('publish') && <p className="stage-hint">Use this after posting manually. The workspace does not send content to external channels.</p>}
      <div className="action-row">{other.map(operation => <Submit key={operation} operation={operation}
        secondary={operation === 'revise'}>{workflowLabels[operation]}</Submit>)}</div>
    </>}</StageForm>}
    {rejection && <StageForm action={action}>{values => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="reject" />
      <label className="field">Rejection note<textarea name="note" rows={3} required maxLength={2000} defaultValue={values.note} /></label>
      <Submit secondary>{workflowLabels.reject}</Submit>
    </>}</StageForm>}
    {scheduling && <StageForm action={action}>{values => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="schedule" />
      <label className="field">Publication date<input type="date" name="date" required defaultValue={values.date} /></label>
      <Submit>{workflowLabels.schedule}</Submit>
    </>}</StageForm>}
  </div>;
}

export function DeletePublicationForm({ action, item }: { action: ActionHandler; item: Revision }) {
  return <details className="audit">
    <summary>Delete idea or draft</summary>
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
