import { actions, availableActions, canEdit, channelFor, validDate, type Action } from '../../app/workflow.ts';
import type { Format, ProjectArgs, PublicationArgs, Role, Scope, ServerPublication, StrategyArgs } from './database.ts';

export type PublicationOperation = Action | 'create' | 'edit' | 'delete';
export const reviewActions = ['approve', 'reject'] as const;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function canRun(role: Role, operation: PublicationOperation) {
  if (role === 'owner') return true;
  const review = reviewActions.some(action => action === operation);
  return review ? role === 'reviewer' : role === 'editor';
}

function field(form: FormData, name: string, max: number, trim = true) {
  const raw = form.get(name);
  if (typeof raw !== 'string' || raw.includes('\0') || raw.length > max || (trim && !raw.trim())) {
    throw new Error(`Check the ${name} field.`);
  }
  return trim ? raw.trim() : raw;
}

export function projectInput(tenant: string, form: FormData): ProjectArgs {
  if (!isUuid(tenant)) throw new Error('Select an organization.');
  return {
    p_tenant: tenant,
    p_name: field(form, 'name', 100),
    p_audience: field(form, 'audience', 1000),
    p_voice: field(form, 'voice', 1000),
  };
}

export function publicationInput(scope: Scope, form: FormData): PublicationArgs {
  if (!scope || !isUuid(scope.tenant) || !isUuid(scope.project)) throw new Error('Select an organization and project.');
  const action = form.get('operation');
  if (typeof action !== 'string' || ![...actions, 'create', 'edit', 'delete'].includes(action)) {
    throw new Error('Choose a publication action.');
  }
  const args: PublicationArgs = { p_tenant: scope.tenant, p_project: scope.project, p_action: action };
  if (action === 'create' || action === 'edit') {
    args.p_title = field(form, 'title', 160);
    const format = field(form, 'format', 50);
    if (!channelFor(format)) throw new Error('Choose a supported format.');
    args.p_format = format as Format;
  }
  if (action === 'create') {
    const status = form.get('initialStatus');
    if (status !== 'idea' && status !== 'draft') throw new Error('Start with an idea or draft.');
    args.p_initial_status = status;
    return args;
  }
  const id = form.get('publication');
  const revision = form.get('revision');
  if (!isUuid(id) || typeof revision !== 'string' || !/^[1-9]\d{0,9}$/.test(revision) || Number(revision) > 2147483647) {
    throw new Error('Reload to use the current publication revision.');
  }
  args.p_publication = id;
  args.p_revision = Number(revision);
  if (action === 'edit') args.p_body = field(form, 'body', 20000, false);
  if (action === 'reject') args.p_note = field(form, 'note', 2000);
  if (action === 'schedule') {
    const date = field(form, 'date', 10);
    if (!validDate(date) || date.startsWith('0000')) throw new Error('Choose a valid publication date.');
    args.p_date = date;
  }
  return args;
}

export function allowedActions(role: Role, item: ServerPublication) {
  return availableActions(item).filter(action => canRun(role, action));
}

export function allowEdit(role: Role, item: ServerPublication) {
  return canEdit(item) && canRun(role, 'edit');
}

export function strategyInput(scope: Scope, revision: number, form: FormData): StrategyArgs {
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || !Number.isSafeInteger(revision) || revision < 1 ||
      revision >= 2147483647) throw new Error('Reload the strategy before saving.');
  function text(name: string, max: number, required = false) {
    const value = form.get(name);
    if (typeof value !== 'string' || value.length > max || value.includes('\0') || (required && !value.trim())) {
      throw new Error('Check the strategy fields and their length limits.');
    }
    return value.trim();
  }
  const source = text('source', 500);
  if (source && (!/^https:\/\/[a-zA-Z0-9.-]+(?:\/[^\s?#@]*)?$/.test(source) || form.get('sourceReviewed') !== 'on')) {
    throw new Error('Enter a clean HTTPS source URL and confirm you reviewed it.');
  }
  const language = form.get('language');
  const theme = form.get('theme');
  const platforms = (['threads', 'instagram'] as const).filter(platform => form.getAll('platforms').includes(platform));
  if ((language !== 'en' && language !== 'ru') || !platforms.length || platforms.length !== form.getAll('platforms').length) {
    throw new Error('Choose a supported language and at least one platform.');
  }
  if (theme !== 'midnight' && theme !== 'paper' && theme !== 'cobalt') throw new Error('Choose a supported palette.');
  return {
    p_tenant: scope.tenant, p_project: scope.project, p_revision: revision,
    p_audience: text('audience', 1000, true), p_voice: text('voice', 1000, true), p_hook: text('hook', 250),
    p_cta: text('cta', 250), p_evidence_notes: text('evidence', 500), p_reviewed_source_url: source,
    p_profile: { language, theme, platforms, topic: text('topic', 250), pillars: text('pillars', 1500),
      monetization: text('monetization', 1000) },
  };
}
