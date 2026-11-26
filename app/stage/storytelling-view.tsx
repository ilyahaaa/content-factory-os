'use client';

import { useState } from 'react';
import type { Role, Scope } from '../../lib/stage/database';
import { goalProgress, investmentResult, debtPayment, payoffMonths, cashResult, storyLabels, storyTemplates,
  type PublicReport, type StoryKind, type StoryVersion } from '../../lib/stage/storytelling';
import { StageForm, Submit } from './forms';
import { writeStory } from './storytelling-action';

export function StoryEditor({ scope, kind, item, projection, role }: {
  scope: Scope; kind: StoryKind; item?: StoryVersion; projection?: PublicReport | null; role: Role;
}) {
  const action = writeStory.bind(null, scope, kind, item?.stream ?? null, item?.revision ?? 0);
  const progress = kind === 'goal' && item ? goalProgress(item.content) : null;
  return <>
    {item && <p>Версия {item.revision} · стратегия {item.strategy_version}
      {kind === 'report' && (item.approved_at ? ' · Утверждено' : ' · Черновик')}</p>}
    {progress && <p>Последний факт — {progress.actual}
      {progress.percent !== null && <> · {progress.percent}% пути к цели{' '}
        <progress max={100} value={Math.min(100, Math.max(0, progress.percent))} aria-label="Прогресс к цели" /></>}</p>}
    {kind === 'series' && <a className="button secondary" download="series-template.json"
      href={'data:application/json,' + encodeURIComponent(JSON.stringify(storyTemplates.series,null,2))}>Скачать пустой шаблон сериала</a>}
    <StageForm key={item?.stream + '/' + String(item?.revision)} action={action}>{values => <>
      <label className="field">{storyLabels[kind]} · JSON
        <textarea name="content" rows={16} required maxLength={48000}
          defaultValue={values.content ?? JSON.stringify(item?.content ?? storyTemplates[kind], null, 2)} />
      </label>
      {kind === 'report' && <label className="field">Показатели CSV · необязательно
        <textarea name="metrics_csv" rows={4} maxLength={16000} defaultValue={values.metrics_csv}
          placeholder="code,currency,amount,mode,rounding,baseline" />
      </label>}
      {kind === 'report' && <p>Суммы вводятся целыми строками в минимальных единицах валюты. Для rounded укажите rounding,
        для percentage — baseline. По умолчанию шаблон использует private. Даже округлённое значение может раскрывать чувствительный факт.</p>}
      <Submit operation="save">Сохранить версию</Submit>
    </>}</StageForm>
    {kind === 'report' && item && !item.approved_at && role === 'owner' && <StageForm action={action}>{() =>
      <Submit operation="approve">Утвердить версию {item.revision}</Submit>}</StageForm>}
    {projection && <>
      <h3>Публичная проекция</h3>
      <textarea aria-label="Публичная проекция" rows={8} readOnly value={JSON.stringify(projection, null, 2)} />
      {projection.metrics.length > 0 && <StageForm action={action}>{values => <>
        <details className="audit"><summary>Порядок карточек · ручной импорт ChatGPT</summary>
          <label className="field">Промпт для копирования
            <textarea rows={6} readOnly value={JSON.stringify({
              instruction: 'Предложи порядок карточек. Верни только объект outputShape с переставленными номерами. Не добавляй текст или цифры.',
              publicMetrics: projection.metrics,
              outputShape: { version: 1, reportRevision: projection.version, order: projection.metrics.map((_, index) => index + 1) },
            }, null, 2)} />
          </label>
          <label className="field">Ответ ChatGPT · JSON
            <textarea name="layout" rows={4} maxLength={2000} defaultValue={values.layout} />
          </label>
        </details>
        <label className="field">Формат материала<select name="format" defaultValue={values.format}>
          <option value="Carousel">Карусель Instagram</option><option value="Threads text">Threads</option>
          <option value="Reels storyboard">Раскадровка Reels</option>
        </select></label>
        <Submit operation="produce">Создать защищённый черновик</Submit>
      </>}</StageForm>}
    </>}
    {kind === 'report' && <FinancialCalculator />}
  </>;
}

const calculatorFields = {
  balance: 'Остаток задолженности', rate: 'Годовая ставка в базисных пунктах',
  payment: 'Обязательный платёж', extra: 'Досрочный платёж',
  initial: 'Начальный капитал', final: 'Текущий капитал', contributions: 'Собственные взносы', withdrawals: 'Вывод средств',
  revenue: 'Доходы', expenses: 'Расходы', fees: 'Комиссии', taxes: 'Налоги',
};

function FinancialCalculator() {
  const [result, setResult] = useState<string>();
  return <details className="audit"><summary>Финансовый калькулятор</summary>
    <p>Используйте одну валюту на расчёт. Вводите суммы в минимальных единицах. Долговой прогноз использует фиксированную ставку и равные ежемесячные платежи.</p>
    <form action={form => {
      try {
        const get = (key: string) => BigInt(String(form.get(key) || '0'));
        const debt = [get('balance'), get('rate'), get('payment'), get('extra')] as const;
        const step = debtPayment(...debt);
        const months = payoffMonths(...debt);
        const cash = cashResult(get('revenue'), get('expenses'), get('fees'), get('taxes'));
        const investment = investmentResult(get('initial'), get('final'), get('contributions'), get('withdrawals'));
        setResult('Проценты за месяц — ' + step.interest + '. Основной долг — ' + step.principal + '. Остаток — ' +
          step.remaining + '. Месяцев до погашения — ' + (months ?? 'нет прогноза') +
          '. Инвестиционный результат — ' + investment + '. Денежный результат — ' + cash + '.');
      } catch {
        setResult('Проверьте суммы и ставку.');
      }
    }}>
      {Object.entries(calculatorFields).map(([key, label]) => <label className="field" key={key}>{label}
        <input name={key} inputMode="numeric" pattern="-?[0-9]{1,15}" maxLength={16} />
      </label>)}
      <button type="submit" className="button secondary">Рассчитать</button>
    </form>
    {result && <p role="status">{result}</p>}
  </details>;
}
