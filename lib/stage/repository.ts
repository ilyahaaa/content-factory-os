import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DailyMetrics } from './metrics';
import type { ProjectTemplate } from './project-template';
import { enabledFormats, evidenceForMonth, offsetDate, validateMonth } from './month';
import { trialsForMonth } from './insights';
import { editorialDay } from './editorial';
import { editorialWeek } from './calendar';
import type { Database, ProjectArgs, PublicationArgs, Scope, StrategyArgs } from './database';
import { canRun, type PublicationOperation } from './validation';

export class RepositoryError extends Error {
  constructor(readonly code: 'forbidden' | 'conflict' | 'invalid' | 'unavailable') {
    super({
      forbidden: 'Нет доступа к проекту или действию.',
      conflict: 'Материал изменился. Обновите страницу и проверьте новую версию.',
      invalid: 'Проверьте статус материала и обязательные поля.',
      unavailable: 'Не удалось загрузить или обновить проект. Попробуйте ещё раз.',
    }[code]);
  }
}

export function result<T>(response: { data: T; error: { code: string } | null }): NonNullable<T> {
  if (response.error) {
    const code = response.error.code;
    if (code === '42501' || code === 'PGRST301' || code === 'PGRST303') throw new RepositoryError('forbidden');
    if (code === '40001') throw new RepositoryError('conflict');
    if (code.startsWith('22') || code === '23514') throw new RepositoryError('invalid');
    throw new RepositoryError('unavailable');
  }
  if (response.data === null || response.data === undefined) throw new RepositoryError('forbidden');
  return response.data;
}

export function stageRepository(client: SupabaseClient<Database>, userId: string) {
  async function membership(tenant: string) {
    return result(await client.from('memberships').select('role').eq('tenant_id', tenant).eq('user_id', userId).maybeSingle());
  }

  async function project(scope: Scope) {
    return result(await client.from('projects').select('id, name, editorial_timezone')
      .eq('tenant_id', scope.tenant).eq('id', scope.project).maybeSingle());
  }

  return {
    async organizations() {
      const [tenants, memberships] = await Promise.all([
        client.from('tenants').select('id, name').order('name').order('id'),
        client.from('memberships').select('tenant_id, role').eq('user_id', userId),
      ]);
      const roles = new Map(result(memberships).map(row => [row.tenant_id, row.role]));
      return result(tenants).flatMap(tenant => {
        const role = roles.get(tenant.id);
        return role ? [{ ...tenant, role }] : [];
      });
    },
    async projects(tenant: string) {
      await membership(tenant);
      return result(await client.from('projects').select('id, name').eq('tenant_id', tenant).order('name').order('id'));
    },
    async workspace(scope: Scope, publication?: string) {
      const { role } = await membership(scope.tenant);
      const selectedProject = await project(scope);
      const { tenant, project: projectId } = scope;
      const publications = () => client.from('publications').select('*')
        .eq('tenant_id', tenant).eq('project_id', projectId).is('deleted_at', null);
      const [brand, items, events, selected] = await Promise.all([
        client.from('brand_configurations').select('audience, voice, strategy_revision, hook, cta, evidence_notes, reviewed_source_url, reviewed_source_at, editorial_profile')
          .eq('tenant_id', tenant).eq('project_id', projectId).maybeSingle(),
        publications().order('updated_at', { ascending: false }).order('id').limit(100),
        client.from('audit_events').select('*').eq('tenant_id', tenant).eq('project_id', projectId)
          .order('created_at', { ascending: false }).order('id').limit(100),
        publication ? publications().eq('id', publication).maybeSingle() : null,
      ]);
      const item = selected ? result(selected) : null;
      const metrics = item?.status === 'published' ? result(await client.from('publication_metrics')
        .select('measured_on, views, reactions, comments, shares, reach, saves, clicks, follows')
        .eq('tenant_id', tenant).eq('project_id', projectId).eq('publication_id', item.id)
        .order('measured_on', { ascending: false }).limit(14)) : [];
      return { role, project: selectedProject, brand: result(brand), items: result(items),
        events: result(events), selected: item, metrics };
    },
    async draftByTitle(scope: Scope, title:string, format:'Reels storyboard'|'Carousel') {
      await membership(scope.tenant);
      const rows=result(await client.from('publications').select('id,body,planned_on,status')
        .eq('tenant_id',scope.tenant).eq('project_id',scope.project).eq('format',format)
        .eq('title',title).is('deleted_at',null).limit(1));
      return rows[0];
    },
    async queue(scope: Scope) {
      const { role } = await membership(scope.tenant);
      if (role !== 'owner' && role !== 'editor') throw new RepositoryError('forbidden');
      await project(scope);
      return result(await client.from('content_jobs').select('id, format, status, attempt, failure, publication_id')
        .eq('tenant_id', scope.tenant).eq('project_id', scope.project).order('created_at', { ascending: false }).limit(25));
    },
    async monthlySignals(scope: Scope, day: string, formats: ReturnType<typeof enabledFormats>, seeds:string[]=[]) {
      const {role} = await membership(scope.tenant);
      if (!canRun(role, 'create')) throw new RepositoryError('forbidden');
      const [published, measurements] = await Promise.all([
        client.from('publications').select('id,format,scheduled_on,status,deleted_at,title,body')
          .eq('tenant_id',scope.tenant).eq('project_id',scope.project).eq('status','published').is('deleted_at',null)
          .gte('scheduled_on',offsetDate(day,-29)).lt('scheduled_on',day).limit(1000),
        client.from('publication_metrics').select('publication_id,measured_on,views,shares,saves,follows')
          .eq('tenant_id',scope.tenant).eq('project_id',scope.project)
          .gte('measured_on',offsetDate(day,-28)).lt('measured_on',day).limit(1000),
      ]);
      const posts = result(published);
      const metrics = result(measurements);
      // Incomplete windows should never silently change a recommendation.
      if (posts.length >= 1000 || metrics.length >= 1000) return null;
      return {...evidenceForMonth(day, formats, posts, metrics),trials:trialsForMonth(day,formats,posts,metrics,seeds)};
    },
    async planDrafts(scope: Scope, revision: number, start: string, rows: unknown) {
      const {role} = await membership(scope.tenant);
      if (!canRun(role, 'create')) throw new RepositoryError('forbidden');
      const settings = await project(scope);
      const brand = result(await client.from('brand_configurations').select('strategy_revision,editorial_profile')
        .eq('tenant_id',scope.tenant).eq('project_id',scope.project).maybeSingle());
      if (revision !== brand.strategy_revision || start !== editorialDay(settings.editorial_timezone)) {
        throw new RepositoryError('conflict');
      }
      const items = validateMonth(rows, start, enabledFormats(brand.editorial_profile.platforms));
      const response = await client.rpc('cfos_plan_drafts', { p_tenant: scope.tenant, p_project: scope.project,
        p_revision: revision, p_start: start, p_items: items });
      // Only a missing procedure permits the legacy path. Never replay a timeout or
      // split an atomic batch into multiple writes on older installations.
      if (response.error?.code === 'PGRST202') return {singleOnly:true, items} as const;
      result(response);
      return {singleOnly:false} as const;
    },
    async calendar(scope: Scope, weeks: 1 | 4 = 1, rolling = false) {
      await membership(scope.tenant);
      const selection = result(await client.from('projects').select('editorial_timezone')
        .eq('tenant_id', scope.tenant).eq('id', scope.project).maybeSingle());
      const timeZone = selection.editorial_timezone;
      const from = rolling ? editorialDay(timeZone) : editorialWeek(timeZone, new Date(), weeks).from;
      const until = offsetDate(from, weeks * 7);
      const items = result(await client.from('publications').select('id, title, status, scheduled_on')
        .eq('tenant_id', scope.tenant).eq('project_id', scope.project).is('deleted_at', null)
        .in('status', ['scheduled', 'published']).gte('scheduled_on', from).lt('scheduled_on', until)
        .order('scheduled_on').order('id').limit(100));
      const planned = result(await client.from('publications').select('id, title, status, planned_on')
        .eq('tenant_id', scope.tenant).eq('project_id', scope.project).is('deleted_at', null)
        .in('status', ['idea', 'draft', 'in_review', 'approved']).gte('planned_on', from).lt('planned_on', until)
        .order('planned_on').order('id').limit(100));
      return { timeZone, from, items, planned };
    },
    async setEditorialIntent(scope: Scope, publication: string, revision: number, day: string | null) {
      const { role } = await membership(scope.tenant);
      if (role !== 'owner' && role !== 'editor') throw new RepositoryError('forbidden');
      await project(scope);
      return result(await client.rpc('cfos_set_editorial_intent', { p_tenant: scope.tenant, p_project: scope.project,
        p_publication: publication, p_revision: revision, p_day: day }));
    },
    async importMetrics(scope: Scope, publication: string, daily: DailyMetrics) {
      const { role } = await membership(scope.tenant);
      if (role !== 'owner' && role !== 'editor') throw new RepositoryError('forbidden');
      return result(await client.rpc('cfos_import_extended_metrics', {
        p_tenant: scope.tenant, p_project: scope.project, p_publication: publication, p_day: daily.measured_on,
        p_views: daily.views, p_reactions: daily.reactions, p_comments: daily.comments, p_shares: daily.shares,
        p_reach: daily.reach ?? null, p_saves: daily.saves ?? null, p_clicks: daily.clicks ?? null, p_follows: daily.follows ?? null,
      }));
    },
    async importProjectTemplate(tenant: string, template: ProjectTemplate) {
      const { role } = await membership(tenant);
      if (role !== 'owner') throw new RepositoryError('forbidden');
      return result(await client.rpc('cfos_import_project_template', { p_tenant: tenant, p_template: template }));
    },
    async updateStrategy(args: StrategyArgs) {
      const { role } = await membership(args.p_tenant);
      if (role !== 'owner') throw new RepositoryError('forbidden');
      await project({ tenant: args.p_tenant, project: args.p_project });
      return result(await client.rpc('cfos_update_project_profile', args));
    },
    async createProject(args: ProjectArgs) {
      const member = await membership(args.p_tenant);
      if (member.role !== 'owner') throw new RepositoryError('forbidden');
      return result(await client.rpc('cfos_create_project', args));
    },
    async applyPublication(args: PublicationArgs) {
      const member = await membership(args.p_tenant);
      if (!canRun(member.role, args.p_action as PublicationOperation)) throw new RepositoryError('forbidden');
      await project({ tenant: args.p_tenant, project: args.p_project });
      return result(await client.rpc('cfos_apply_publication', args));
    },
  };
}
