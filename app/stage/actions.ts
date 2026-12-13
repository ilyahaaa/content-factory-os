'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { manualImportState, manualProvider } from '../../lib/production/manual';
import type { Scope } from '../../lib/stage/database';
import { parseDailyMetrics } from '../../lib/stage/metrics';
import { parseProjectTemplate } from '../../lib/stage/project-template';
import { stagePath } from '../../lib/stage/paths';
import { RepositoryError, stageRepository } from '../../lib/stage/repository';
import { requestClient, stageSession } from '../../lib/stage/session';
import { isUuid, projectInput, publicationInput, strategyInput } from '../../lib/stage/validation';
import { validDate } from '../workflow';
import type { FormState } from './forms';

const unavailable = { error: 'The workspace service is unavailable. Try again shortly.' };

export async function signIn(_previous: FormState, form: FormData): Promise<FormState> {
  const client = await requestClient(true);
  if (!client) return { error: 'Staging authentication is disabled or missing configuration.' };
  const email = form.get('email');
  const password = form.get('password');
  if (typeof email !== 'string' || !email.trim() || email.length > 320 ||
      typeof password !== 'string' || !password || password.length > 1024) {
    return { error: 'Enter your email and password.' };
  }
  try {
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return error.status === 429
      ? { error: 'Too many sign-in attempts. Wait and try again.' }
      : error.status && error.status < 500
        ? { error: 'Sign-in failed. Check your credentials or contact your workspace administrator.' }
        : unavailable;
  } catch {
    return unavailable;
  }
  redirect('/stage');
}

export async function signOut(): Promise<FormState> {
  const client = await requestClient(true);
  if (!client) return unavailable;
  try {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) return { error: 'Sign-out failed. Try again.' };
  } catch {
    return unavailable;
  }
  redirect('/stage/login');
}

async function authorizedRepository() {
  const session = await stageSession(true);
  if (session.status === 'signed-out') redirect('/stage/login');
  if (session.status !== 'ready') return;
  return stageRepository(session.client, session.userId);
}

function actionError(value: unknown) {
  return value instanceof RepositoryError ? { error: value.message } : unavailable;
}

export async function createProject(tenant: string, _previous: FormState, form: FormData): Promise<FormState> {
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  const values = retain(form, { name: 100, audience: 1000, voice: 1000 });
  let args;
  try {
    args = projectInput(tenant, form);
  } catch (error) {
    return { error: error instanceof Error ? error.message : unavailable.error, values };
  }
  let project: string;
  try {
    project = await repo.createProject(args);
  } catch (error) {
    return { ...actionError(error), values };
  }
  redirect(stagePath(args.p_tenant, project));
}

function retain(form: FormData, limits: Record<string, number>) {
  return Object.fromEntries(Object.entries(limits).flatMap(([name, limit]) => {
    const value = form.get(name);
    return typeof value === 'string' && value.length <= limit ? [[name, value]] : [];
  }));
}

export async function applyPublication(scope: Scope, _previous: FormState, form: FormData): Promise<FormState> {
  const repo = await authorizedRepository();
  const values = retain(form, { title: 160, body: 20000, format: 50, initialStatus: 5, date: 10, note: 2000 });
  if (!repo) return { ...unavailable, values };
  let args;
  try {
    args = publicationInput(scope, form);
  } catch (error) {
    return { error: error instanceof Error ? error.message : unavailable.error, values };
  }
  let id: string;
  try {
    id = await repo.applyPublication(args);
  } catch (error) {
    return { ...actionError(error), values };
  }
  const destination = stagePath(args.p_tenant, args.p_project, args.p_action === 'delete' ? undefined : id);
  const source = form.get('source');
  const revision = form.get('fromRevision');
  if (args.p_action === 'create' && isUuid(source) && typeof revision === 'string' && /^[1-9]\d{0,9}$/.test(revision)) {
    redirect(destination + '&' + new URLSearchParams({ source, fromRevision: revision }));
  }
  redirect(destination);
}

export async function importManualDraft(binding: Parameters<typeof manualProvider.importResult>[0], _previous: FormState,
  form: FormData): Promise<FormState> {
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  let result;
  try {
    result = manualProvider.importResult(binding, form.get('manual'));
  } catch (error) {
    return { error: error instanceof Error ? error.message : unavailable.error };
  }
  const scope = { tenant: binding.tenant, project: binding.project };
  const conflict = new RepositoryError('conflict');
  const readState = async () => {
    const { role, selected } = await repo.workspace(scope, binding.id);
    if (!selected || (role !== 'owner' && role !== 'editor')) throw new RepositoryError('forbidden');
    return manualImportState(binding, selected, result);
  };
  try {
    const state = await readState();
    if (state === 'stale') throw conflict;
    if (state === 'ready') {
      try {
        await repo.applyPublication({
          p_tenant: scope.tenant, p_project: scope.project, p_publication: binding.id, p_revision: binding.revision,
          p_action: 'edit', p_title: result.title, p_body: result.body, p_format: binding.format,
        });
      } catch (error) {
        if (!(error instanceof RepositoryError && error.code === 'conflict') || await readState() !== 'replayed') throw error;
      }
    }
  } catch (error) {
    return actionError(error);
  }
  redirect(stagePath(scope.tenant, scope.project, binding.id));
}

export async function updateProjectStrategy(scope: Scope, revision: number, _state: FormState,
  form: FormData): Promise<FormState> {
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  let args;
  try { args = strategyInput(scope, revision, form); }
  catch (error) { return { error: error instanceof Error ? error.message : unavailable.error }; }
  try { await repo.updateStrategy(args); }
  catch (error) { return actionError(error); }
  redirect(stagePath(scope.tenant, scope.project, undefined, 'strategy'));
}

export async function saveMonth(scope: Scope, revision: number, start: string, _: FormState, form: FormData): Promise<FormState> {
  const raw = form.get('selection');
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || typeof raw !== 'string' || raw.length > 30000) {
    return {error:'Проверьте выбранные материалы.'};
  }
  const repo = await authorizedRepository();
  if (!repo) return {error:'Сессия недоступна. Войдите ещё раз.'};
  try {
    await repo.planDrafts(scope, revision, start, JSON.parse(raw));
  } catch (error) {
    if (error instanceof RepositoryError) {
      if (error.code === 'conflict') return {error:'Настройки или календарь изменились. Проверьте даты и обновите план.'};
      if (error.code === 'forbidden') return {error:'Нет прав на создание черновиков в проекте.'};
      if (error.code === 'unavailable') return {error:'Сохранение плана недоступно. Проверьте календарь перед повтором. Для функции нужна миграция планировщика.'};
    }
    return {error:'Проверьте даты, заголовки, первые фразы и доступные площадки.'};
  }
  revalidatePath('/stage');
  return {message:'Выбранные черновики добавлены в календарь.'};
}

export async function setEditorialIntent(scope: Scope, publication: string, revision: number,
  _state: FormState, form: FormData): Promise<FormState> {
  const day = form.get('plannedDate');
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || !isUuid(publication) ||
      !Number.isSafeInteger(revision) || revision < 1 || revision >= 2147483647 ||
      (day !== '' && (typeof day !== 'string' || !validDate(day)))) return { error: 'Enter a valid editorial plan date.' };
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  try { await repo.setEditorialIntent(scope, publication, revision, day || null); }
  catch (error) { return actionError(error); }
  redirect(stagePath(scope.tenant, scope.project, publication));
}

export async function importProjectTemplate(tenant: string, _state: FormState, form: FormData): Promise<FormState> {
  if (!isUuid(tenant)) return { error: 'Choose an organization before importing.' };
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  let template;
  try { template = parseProjectTemplate(form.get('template')); }
  catch (error) { return { error: error instanceof Error ? error.message : unavailable.error }; }
  let project: string;
  try { project = await repo.importProjectTemplate(tenant, template); }
  catch (error) { return actionError(error); }
  redirect(stagePath(tenant, project));
}

export async function importPublicationMetrics(scope: Scope, publication: string, _state: FormState,
  form: FormData): Promise<FormState> {
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || !isUuid(publication)) return { error: 'Choose a publication.' };
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  let daily;
  try { daily = parseDailyMetrics(form.get('metrics')); }
  catch (error) { return { error: error instanceof Error ? error.message : unavailable.error }; }
  try { await repo.importMetrics(scope, publication, daily); }
  catch (error) {
    if (error instanceof RepositoryError && error.code === 'conflict') return { error: 'Different metrics already exist for that date.' };
    return actionError(error);
  }
  redirect(stagePath(scope.tenant, scope.project, publication));
}

export async function simulatePublication(scope: Scope, publication: string, revision: number): Promise<FormState> {
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || !isUuid(publication) ||
      !Number.isSafeInteger(revision) || revision < 1 || revision > 2147483647) {
    return { error: 'Некорректная версия публикации.' };
  }
  const session = await stageSession(true);
  if (session.status !== 'ready') return unavailable;
  const { data, error } = await session.client.rpc('cfos_mock_publish', {
    p_tenant: scope.tenant, p_project: scope.project, p_publication: publication, p_revision: revision,
  });
  if (error || !data) return { error: 'Для симуляции нужна текущая версия из расписания.' };
  return { message: 'Симуляция сохранена: ' + data.channel + ' · ' + data.scheduledOn };
}
