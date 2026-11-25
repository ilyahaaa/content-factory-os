'use server';

import { redirect } from 'next/navigation';
import type { Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { stageSession } from '../../lib/stage/session';
import { discoverySteps, jsonFields, monitoringFields, parseStrategyRows, strategyFromBrand, type StrategyContent, type StrategyKind } from '../../lib/stage/strategy-center';
import { isUuid } from '../../lib/stage/validation';
import type { FormState } from './forms';

export async function writeStrategyCenter(scope: Scope, kind: StrategyKind, version: number, step: number,
  _previous: FormState, form: FormData): Promise<FormState> {
  const operation = form.get('operation');
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || !['strategy', 'week', 'accounts', 'monitor'].includes(kind) ||
    !Number.isSafeInteger(version) || version < 0 || !Number.isInteger(step) || !discoverySteps[step] ||
    typeof operation !== 'string' || !['save', 'submit', 'approve', 'return', 'archive'].includes(operation)) {
    return { error: 'Некорректное действие или версия.' };
  }
  const session = await stageSession(true);
  if (session.status !== 'ready') return { error: 'Войдите в редакцию снова.' };
  const client = session.client;
  let content: StrategyContent | undefined;
  const values: Record<string, string> = {};
  if (operation === 'save') {
    const { data: snapshot, error } = await client.from('strategy_center_versions').select('content')
      .eq('tenant_id', scope.tenant).eq('project_id', scope.project).eq('kind', kind).eq('version', version).maybeSingle();
    if (error || (version > 0 && !snapshot)) return { error: 'Не удалось прочитать выбранную версию.' };
    let draft: StrategyContent = { ...snapshot?.content };
    if (kind === 'strategy' && version === 0) {
      const { data: brand } = await client.from('brand_configurations').select('*')
        .eq('tenant_id', scope.tenant).eq('project_id', scope.project).maybeSingle();
      if (!brand) return { error: 'Настройки бренда недоступны.' };
      draft = strategyFromBrand(brand);
    }
    const fields = kind === 'week' ? ['week_start', 'strategy_version', 'entries']
      : kind === 'accounts' ? ['strategy_version', 'accounts']
        : kind === 'monitor' ? ['cadence', 'observed_on', ...Object.keys(monitoringFields)]
          : Object.keys(discoverySteps[step].fields);
    try {
      for (const field of fields) {
        const value = form.get(field);
        if (typeof value !== 'string' || value.length > 42000) throw new Error('Проверьте длину полей.');
        values[field] = value;
        const normalized = value.trim();
        draft[field] = normalized && Object.hasOwn(jsonFields, field)
          ? parseStrategyRows(field as keyof typeof jsonFields, normalized)
          : normalized;
      }
      content = draft;
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : 'Некорректные данные.', values };
    }
  }
  const note = form.get('note');
  const { error } = await client.rpc('cfos_strategy_center_write', {
    p_tenant: scope.tenant, p_project: scope.project, p_kind: kind, p_version: version,
    p_action: operation, p_content: content, p_note: typeof note === 'string' ? note.slice(0, 2001) : undefined,
  });
  if (error) {
    const message = error.code === '40001' ? 'Версия уже изменилась. Откройте актуальную версию перед повтором.'
      : error.code === '42501' ? 'Для этого действия недостаточно прав.'
        : 'Действие недоступно. Проверьте обязательные поля и актуальность утверждённой стратегии.';
    return { error: message, values };
  }
  const next = operation === 'save' && form.get('next') === 'on' ? Math.min(step + 1, discoverySteps.length - 1) : step;
  redirect(stagePath(scope.tenant, scope.project, undefined, 'strategy') + '&step=' + String(next + 1));
}
