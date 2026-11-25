import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, ProjectStrategy, Role, Scope } from '../../lib/stage/database';
import { StrategyCenterView } from './strategy-center-view';

export async function StrategyCenter({ client, scope, role, brand, requestedStep }: {
  client: SupabaseClient<Database>; scope: Scope; role: Role; brand: ProjectStrategy; requestedStep: unknown;
}) {
  const [strategies, weeks, accounts, monitor, approved, active, events] = await Promise.all([
    client.from('strategy_center_versions').select('*').eq('tenant_id', scope.tenant).eq('project_id', scope.project)
      .eq('kind', 'strategy').order('version', { ascending: false }).limit(30),
    client.from('strategy_center_versions').select('*').eq('tenant_id', scope.tenant).eq('project_id', scope.project)
      .eq('kind', 'week').order('version', { ascending: false }).limit(30),
    client.from('strategy_center_versions').select('*').eq('tenant_id', scope.tenant).eq('project_id', scope.project)
      .eq('kind', 'accounts').order('version', { ascending: false }).limit(1),
    client.from('strategy_center_versions').select('*').eq('tenant_id', scope.tenant).eq('project_id', scope.project)
      .eq('kind', 'monitor').order('version', { ascending: false }).limit(30),
    client.from('strategy_center_versions').select('*').eq('tenant_id', scope.tenant).eq('project_id', scope.project)
      .eq('kind', 'week').eq('status', 'approved').order('version', { ascending: false }).limit(100),
    client.from('strategy_center_versions').select('*').eq('tenant_id', scope.tenant).eq('project_id', scope.project)
      .eq('kind', 'strategy').eq('status', 'approved').maybeSingle(),
    client.from('strategy_center_events').select('*').eq('tenant_id', scope.tenant).eq('project_id', scope.project)
      .order('id', { ascending: false }).limit(30),
  ]);
  if (strategies.error || weeks.error || accounts.error || monitor.error || approved.error || active.error || events.error) {
    return <section className="panel detail-panel stage-project"><h2>Стратегический центр</h2>
      <p role="alert">Данные стратегического центра недоступны.</p></section>;
  }
  return <StrategyCenterView strategies={strategies.data} weeks={weeks.data} events={events.data}
    accounts={accounts.data[0]} monitor={monitor.data} approved={approved.data} active={active.data ?? undefined} scope={scope} role={role} brand={brand} requestedStep={requestedStep} />;
}
