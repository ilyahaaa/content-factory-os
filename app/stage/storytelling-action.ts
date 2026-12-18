'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import type { Scope } from '../../lib/stage/database';
import { stageSession } from '../../lib/stage/session';
import { stagePath } from '../../lib/stage/paths';
import { isUuid } from '../../lib/stage/validation';
import { parseMetricsCsv, parsePublicLayout, storyLabels, type StoryKind } from '../../lib/stage/storytelling';
import type { FormState } from './forms';

export async function writeStory(scope: Scope, kind: StoryKind, stream: string | null, revision: number,
  _state: FormState, form: FormData): Promise<FormState> {
  if (!isUuid(scope.tenant) || !isUuid(scope.project) || (stream && !isUuid(stream)) ||
    !Object.hasOwn(storyLabels, kind) || !Number.isInteger(revision) || revision < 0) return { error: 'Некорректная версия.' };
  const session = await stageSession(true);
  if (session.status !== 'ready') return { error: 'Требуется вход в редакцию.' };
  const operation = form.get('operation');
  const id = stream ?? randomUUID();
  const args = { p_tenant: scope.tenant, p_project: scope.project, p_stream: id, p_revision: revision };
  let error;
  let values: Record<string,string>|undefined;
  if (operation === 'save') {
    const raw = form.get('content');
    if (typeof raw !== 'string' || raw.length > 48000) return { error: 'Документ слишком большой.' };
    values = { content: raw };
    try {
      const content = JSON.parse(raw);
      if (!content || typeof content !== 'object' || Array.isArray(content)) throw new Error();
      const csv = form.get('metrics_csv');
      if (kind === 'report' && typeof csv === 'string' && csv.trim()) {
        values = { ...values, metrics_csv: csv };
        content.metrics = parseMetricsCsv(csv);
      }
      const selected=form.get('currency_version');
      if (kind==='report'&&typeof selected==='string'&&selected) {
        if (!/^[1-9]\d{0,8}$/.test(selected)) throw new Error('Выберите сохранённую версию курса.');
        values={...values,currency_version:selected};
      }
      ({ error } = await session.client.rpc('cfos_storytelling_save', { ...args, p_kind: kind, p_content: content,
        ...(values.currency_version?{p_currency_version:Number(values.currency_version)}:{}) }));
    } catch (cause) {
      return { error: cause instanceof SyntaxError ? 'Введите корректный объект JSON.'
        : cause instanceof Error && cause.message ? cause.message : 'Введите корректный объект JSON.', values };
    }
  } else if (operation === 'approve' && kind === 'report' && stream) {
    ({ error } = await session.client.rpc('cfos_storytelling_approve', args));
  } else if (operation === 'produce' && kind === 'report' && stream) {
    const format = form.get('format');
    if (typeof format !== 'string') return { error: 'Выберите формат.' };
    const layout = form.get('layout');
    let order: number[] | undefined;
    if (typeof layout === 'string' && layout.trim()) {
      try {
        if (layout.length > 2000) throw new Error();
        order = parsePublicLayout(layout, revision);
      } catch {
        return { error: 'Проверьте формат JSON, порядок карточек и версию отчёта.', values: { layout, format } };
      }
    }
    const result = await session.client.rpc('cfos_story_produce', { ...args, p_format: format, p_order: order });
    if (result.data) redirect(stagePath(scope.tenant, scope.project, result.data));
    error = result.error;
  } else {
    return { error: 'Действие недоступно.' };
  }
  if (error) return { values, error: error.code === '40001' ? 'Откройте актуальную версию.'
    : error.code === '42501' ? 'Недостаточно прав.'
      : error.code === '23514' ? 'Проверьте утверждённую стратегию, план на дату отчёта и публичные показатели.'
        : 'Проверьте поля документа.' };
  redirect(stagePath(scope.tenant, scope.project, undefined, 'storytelling') + '&tab=' + kind + '&item=' + id);
}
