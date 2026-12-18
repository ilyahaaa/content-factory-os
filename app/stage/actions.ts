'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { manualImportState, manualProvider } from '../../lib/production/manual';
import type { Scope } from '../../lib/stage/database';
import { parseDailyMetrics } from '../../lib/stage/metrics';
import { experimentProfile, experimentReel, experimentTemplate, parseProjectTemplate } from '../../lib/stage/project-template';
import { readReelPack, storyBody } from '../../lib/production/reel-pack';
import { offsetDate, type Measure } from '../../lib/stage/month';
import { editorialDay } from '../../lib/stage/editorial';
import { collect } from '../../lib/production/press';
import { issue, shortlist } from '../../lib/production/dispatch';
import { quickReel } from '../../lib/production/reel';
import { stagePath } from '../../lib/stage/paths';
import { RepositoryError, stageRepository } from '../../lib/stage/repository';
import { requestClient, stageSession } from '../../lib/stage/session';
import { isUuid, projectInput, publicationInput, strategyInput } from '../../lib/stage/validation';
import { validDate } from '../workflow';
import type { FormState } from './forms';

const unavailable = { error: 'Пока нет связи с редакцией. Попробуйте ещё раз.' };

export async function signIn(_previous: FormState, form: FormData): Promise<FormState> {
  const client = await requestClient(true);
  if (!client) return { error: 'Вход в редакцию пока не настроен.' };
  const email = form.get('email');
  const password = form.get('password');
  if (typeof email !== 'string' || !email.trim() || email.length > 320 ||
      typeof password !== 'string' || !password || password.length > 1024) {
    return { error: 'Введите почту и пароль.' };
  }
  try {
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return error.status === 429
      ? { error: 'Слишком много попыток. Подождите и войдите снова.' }
      : error.status && error.status < 500
        ? { error: 'Не удалось войти. Проверьте почту и пароль от редакции.' }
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
    if (error) return { error: 'Не удалось выйти. Попробуйте снова.' };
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

// Use the same versioned writes as the editor. Never retry a create
// automatically if a write fails. A saved empty draft can be recovered by ID.
async function openReel(repo: ReturnType<typeof stageRepository>, scope: Scope, script: typeof experimentReel): Promise<FormState> {
  const draft = {p_tenant:scope.tenant, p_project:scope.project, p_title:script.title, p_format:'Reels storyboard' as const};
  let id: string | undefined;
  try {
    id = await repo.applyPublication({...draft, p_action:'create', p_initial_status:'draft'});
    await repo.applyPublication({...draft, p_action:'edit', p_publication:id, p_revision:1, p_body:script.body});
  } catch {
    return {
      error: id ? 'Проверьте сохранённый текст в черновике. Не создавайте его повторно.' :
        'Не удалось подтвердить создание ролика. Проверьте список материалов перед повтором.',
      values: {body:script.body}, recover: stagePath(scope.tenant, scope.project, id),
    };
  }
  redirect(stagePath(scope.tenant,scope.project,id) + '&step=mount');
}

export async function startReel(scope: Scope, _: FormState, form: FormData): Promise<FormState> {
  if (!isUuid(scope.tenant) || !isUuid(scope.project)) return unavailable;
  let script;
  try { script = quickReel(form.get('title'),form.get('captions')); }
  catch (error) {
    return {error:(error as Error).message, values:retain(form, {title:160,captions:20000})};
  }
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  return openReel(repo,scope,script);
}

export async function startExperiment(tenant: string, _: FormState, form: FormData): Promise<FormState> {
  const values = retain(form, {name:100});
  if (!isUuid(tenant) || !values.name?.trim() || values.name.includes('\0')) {
    return {error:'Введите название проекта до 100 символов.',values};
  }
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  const template = experimentTemplate(values.name);
  let project: string | undefined;
  try {
    const projects = await repo.projects(tenant);
    if (projects.some(p=>p.name.trim().toLowerCase()===template.name.toLowerCase())) {
      return {error:'Это название уже занято. Откройте проект из списка или выберите другое имя.',values};
    }
    project = await repo.importProjectTemplate(tenant, template);
    // Re-importing after a rename can return an existing project.
    if (projects.some(p=>p.id===project)) return {error:'Этот шаблон уже использован.',recover:stagePath(tenant,project)};
    const {audience,voice,hook,cta,evidenceNotes} = template.strategy;
    // Only one concurrent request can advance revision 1. Never overwrite later edits.
    await repo.updateStrategy({p_tenant:tenant,p_project:project,p_revision:1,p_audience:audience,p_voice:voice,
      p_hook:hook,p_cta:cta,p_evidence_notes:evidenceNotes,p_reviewed_source_url:'',p_profile:experimentProfile});
  } catch {
    return project ? {error:'Проверьте язык и настройки созданного проекта в стратегическом центре.',
      recover:stagePath(tenant,project)} : {error:'Не удалось открыть новый проект. Проверьте список проектов и права владельца.',values};
  }
  return openReel(repo,{tenant,project},experimentReel);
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
    const result = await repo.planDrafts(scope, revision, start, JSON.parse(raw));
    if (result.singleOnly) {
      if (result.items.length !== 1) return {error:'Пока можно сохранить только по одному черновику. Выберите один материал. Остальные останутся в плане.',singleOnly:true};
      const calendar = await repo.calendar(scope,4,true);
      const [row] = result.items;
      if (calendar.from !== start || calendar.items.length>=100 || calendar.planned.length>=100 ||
          calendar.planned.some(p=>p.planned_on===row.day) || calendar.items.some(p=>p.scheduled_on===row.day)) {
        throw new RepositoryError('conflict');
      }
      const fields = {p_tenant:scope.tenant,p_project:scope.project,p_title:row.title,p_format:row.format};
      let id: string | undefined;
      try {
        id = await repo.applyPublication({...fields,p_action:'create',p_initial_status:'draft'});
        await repo.applyPublication({...fields,p_action:'edit',p_publication:id,p_revision:1,p_body:row.hook});
        await repo.setEditorialIntent(scope,id,2,row.day);
      } catch {
        return {error:'Не удалось подтвердить все шаги. Проверьте текст и дату в проекте перед повтором.',
          recover:stagePath(scope.tenant,scope.project,id)};
      }
      revalidatePath('/stage');
      return {message:'Черновик добавлен в календарь.',singleOnly:true};
    }
  } catch (error) {
    if (error instanceof RepositoryError) {
      if (error.code === 'conflict') return {error:'Настройки или календарь изменились. Проверьте даты и обновите план.'};
      if (error.code === 'forbidden') return {error:'Нет прав на создание черновиков в проекте.'};
      if (error.code === 'unavailable') return {error:'Сохранение плана недоступно. Проверьте календарь перед повтором.'};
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

// One acknowledged draft per request. A lost response stops the client loop.
// Re-opening a packet only reuses identical drafts, never rewrites a matching title.
export async function planStory(scope:Scope, revision:number, start:string, day:string, raw:string):
  Promise<{id:string} | {error:string; recover?:string}> {
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || !validDate(start) || !validDate(day)) return unavailable;
  const repo = await authorizedRepository();
  if (!repo) return unavailable;
  try {
    const {role,brand} = await repo.workspace(scope);
    if ((role!=='owner' && role!=='editor') || !brand.editorial_profile.platforms.includes('instagram')) {
      return {error:'Для съёмки нужны права редактора и подключённый в настройках формат Reels.'};
    }
    if (revision!==brand.strategy_revision) return {error:'Настройки проекта изменились. Обновите страницу.'};
    const pack=readReelPack(raw,brand.editorial_profile.language);
    if(pack.stories.length!==1) return unavailable;
    const story=pack.stories[0];
    const body=storyBody(story,pack.language);
    return savePrepared(repo,scope,start,day,story.title,body,'Reels storyboard');
  }catch(error){return actionError(error);}
}

async function savePrepared(repo:Repo,scope:Scope,start:string,day:string,title:string,body:string,format:'Reels storyboard'|'Carousel'){
  let id:string|undefined;
  try{
    const match=await repo.draftByTitle(scope,title,format);
    if (match) {
      if (match.body===body && match.planned_on && match.status==='draft') return {id:match.id};
      return {error:'Материал с таким названием уже есть. Проверьте его перед продолжением.',
        recover:stagePath(scope.tenant,scope.project,match.id)};
    }
    const calendar=await repo.calendar(scope,4,true);
    if (calendar.from!==start || day<start || day>=offsetDate(start,28) || calendar.planned.length>=100 ||
        calendar.items.length>=100 || calendar.planned.some(r=>r.planned_on===day) ||
        calendar.items.some(r=>r.scheduled_on===day)) return {error:'Дата занята или план изменился. Обновите календарь.'};
    const fields = {p_tenant:scope.tenant,p_project:scope.project,p_title:title,p_format:format};
    id=await repo.applyPublication({...fields,p_action:'create',p_initial_status:'draft'});
    await repo.applyPublication({...fields,p_action:'edit',p_publication:id,p_revision:1,p_body:body});
    await repo.setEditorialIntent(scope,id,2,day);
    return {id};
  } catch {
    return {error:'Сохранение остановлено. Проверьте текст и дату в проекте перед повтором.',
      recover:stagePath(scope.tenant,scope.project,id)};
  }
}

type Repo=ReturnType<typeof stageRepository>;
async function pressRoom(repo:Repo,scope:Scope,revision:number) {
  const {brand,role,project}=await repo.workspace(scope);
  const profile=brand.editorial_profile;
  if((role!=='editor'&&role!=='owner')||!profile.platforms.includes('instagram'))throw new RepositoryError('forbidden');
  if(brand.strategy_revision!==revision)throw new RepositoryError('conflict');
  return {profile,today:editorialDay(project.editorial_timezone)};
}

export async function discoverStories(scope:Scope,revision:number,measure:Measure){
  if(!isUuid(scope.tenant)||!isUuid(scope.project)||!['saves','follows','shares'].includes(measure))return unavailable;
  const repo=await authorizedRepository();
  if(!repo)return unavailable;
  try{
    const {profile,today}=await pressRoom(repo,scope,revision);
    const seeds=[profile.topic,...profile.pillars.split(/\r?\n/u)].map(s=>s.trim()).filter(Boolean).slice(0,4);
    const [feed,summary,calendar]=await Promise.all([
      collect(profile.language,today),
      repo.monthlySignals(scope,today,['Carousel'],seeds).catch(()=>null),
      repo.calendar(scope,4,true),
    ]);
    if(!feed.items.length)return {error:'Не нашли свежих материалов в официальных лентах. Попробуйте позже.'};
    const trials=summary?.trials[measure]??[];
    const topic=trials.find(t=>t.dimension==='topic');
    const opening=trials.find(t=>t.dimension==='opening');
    const used=new Set([...calendar.planned,...calendar.items].map(r=>r.title));
    const picks=shortlist(feed.items,profile.language,seeds,topic?.value)
      .filter(({source})=>!(['question','statement'] as const).some(o=>used.has(issue(source,profile.language,o).title)));
    if(!picks.length)return {error:'Подходящие истории уже в плане. Дождитесь новых записей в лентах.'};
    const days=Array.from({length:28},(_,i)=>offsetDate(today,i)).filter(day=>
      !calendar.planned.some(r=>r.planned_on===day)&&!calendar.items.some(r=>r.scheduled_on===day));
    return {picks,topic,opening,days,today,missing:feed.missing,available:!!summary};
  }catch(error){return actionError(error);}
}

export async function planIssue(scope:Scope,revision:number,start:string,day:string,title:string,body:string){
  if(!isUuid(scope.tenant)||!isUuid(scope.project)||!validDate(start)||!validDate(day)||
    typeof title!=='string'||title.length>160||typeof body!=='string'||body.length>4000)return unavailable;
  const repo=await authorizedRepository();
  if(!repo)return unavailable;
  try{
    const {profile,today}=await pressRoom(repo,scope,revision);
    if(start!==today)throw new RepositoryError('conflict');
    // Never trust a client-supplied link, figure, language or news headline. Re-read only fixed feeds.
    const {items}=await collect(profile.language,today);
    for(const source of items){
      for(const opening of ['question','statement'] as const){
        const copy=issue(source,profile.language,opening);
        if(copy.title===title&&copy.body===body){
          await pressRoom(repo,scope,revision);
          return savePrepared(repo,scope,start,day,copy.title,copy.body,'Carousel');
        }
      }
    }
    return {error:'Первоисточник изменился или недоступен. Обновите подборку и проверьте выпуск.'};
  }catch(error){return actionError(error);}
}
