'use client';

import Link from 'next/link';
import type { CurrencyVersion } from '../../lib/stage/currency';
import type { Database, ProjectStrategy, Role, Scope, StrategyEvent } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { compareCompetitors, discoverySteps, jsonFields, monitoringFields, nextMonitorDate, researchPrompt, strategyFromBrand, strategyStatus, type StrategyContent,
  type StrategyVersion } from '../../lib/stage/strategy-center';
import { StageForm, Submit } from './forms';
import { writeStrategyCenter } from './strategy-center-action';
import { ReleaseControls } from './release-controls';

function valueFor(content: StrategyContent, field: string) {
  const value = content[field];
  return Array.isArray(value) ? JSON.stringify(value, null, 2) : typeof value === 'string' ? value : '';
}

function VersionActions({ scope, item, step, role }: { scope: Scope; item: StrategyVersion; step: number; role: Role }) {
  if (role === 'reviewer' || item.status === 'archived') return null;
  const action = writeStrategyCenter.bind(null, scope, item.kind, item.version, step);
  return <>
    <StageForm action={action}>{() => <div className="action-row">
      {item.status === 'draft' && <Submit operation="submit">Отправить на согласование</Submit>}
      {role === 'owner' && item.status === 'review' && <Submit operation="approve">Утвердить версию {item.version}</Submit>}
      {role === 'owner' && item.status !== 'review' && <Submit secondary operation="archive">Архивировать</Submit>}
    </div>}</StageForm>
    {role === 'owner' && item.status === 'review' && <StageForm action={action}>{values => <>
      <label className="field">Комментарий к доработке
        <textarea name="note" rows={2} required maxLength={2000} defaultValue={values.note} />
      </label>
      <Submit secondary operation="return">Вернуть на доработку</Submit>
    </>}</StageForm>}
  </>;
}

export function StrategyCenterView({ strategies, weeks, events, accounts, monitor, approved, active, scope, role, brand, requestedStep, currency, ownerTime, today }: {
  strategies: StrategyVersion[]; weeks: StrategyVersion[]; events: StrategyEvent[];
  accounts?: StrategyVersion; active?: StrategyVersion; monitor: StrategyVersion[]; approved: StrategyVersion[]; scope: Scope; role: Role; brand: ProjectStrategy; requestedStep: unknown;
  currency?:CurrencyVersion;ownerTime:Database['public']['Tables']['owner_editorial_time']['Row'][];today:string;
}) {
  const strategy = strategies[0];
  const week = weeks[0];
  const approvedWeek = approved.find(item => item.kind === 'week' && item.content.strategy_version === String(active?.version));
  const content = strategy?.content ?? strategyFromBrand(brand);
  const missing = discoverySteps.flatMap(step => Object.entries(step.fields)).filter(([key]) => {
    const value = content[key];
    return Object.hasOwn(jsonFields, key) ? !Array.isArray(value) || value.length === 0 : !valueFor(content, key).trim();
  });
  const suggested = discoverySteps.findIndex(step => Object.keys(step.fields).some(field => missing.some(([key]) => key === field)));
  const requested = typeof requestedStep === 'string' && /^[1-9]$/.test(requestedStep) ? Number(requestedStep) - 1 : null;
  const step = requested ?? (suggested >= 0 ? suggested : !active ? 6 : !approvedWeek ? 7 : 8);
  const section = discoverySteps[step];
  const navigation = stagePath(scope.tenant, scope.project, undefined, 'strategy');
  const writeStrategy = writeStrategyCenter.bind(null, scope, 'strategy', strategy?.version ?? 0, step);
  const writeWeek = writeStrategyCenter.bind(null, scope, 'week', week?.version ?? 0, step);
  const accountsReady = active && accounts?.content.strategy_version === String(active.version);
  const writeAccounts = writeStrategyCenter.bind(null, scope, 'accounts', accounts?.version ?? 0, step);
  const canEdit = role !== 'reviewer';
  const stagedWeek=active && week?.content.strategy_version!==String(active.version) &&
    typeof active.content.blueprint_week_start==='string'?active.content:undefined;
  const currencyRows=active?.content.blueprint_currency;
  const blueprintCurrency=Array.isArray(currencyRows)?currencyRows[0]:undefined;
  return <section className="panel detail-panel stage-project">
    <h2>Стратегический центр</h2>
    <nav aria-label="Этапы запуска" className="stage-project-nav">
      {discoverySteps.map(({ title }, index) => <Link key={title} href={navigation + '&step=' + String(index + 1)}
        className="button secondary" aria-current={step === index ? 'step' : undefined}>{title}</Link>)}
    </nav>
    {role==='owner'&&<ReleaseControls scope={scope} strategyVersion={strategy?.version??0} currency={currency}
      blueprintCurrency={blueprintCurrency} history={ownerTime} today={today} openStep={step===8} />}
    <h3>{section.title}</h3>
    {strategy && <p>Стратегия · версия {strategy.version} · {strategyStatus[strategy.status]}
      {active && active.version !== strategy.version && <> · Действует утверждённая версия {active.version}</>}</p>}

    {step === 1 && <details className="audit">
      <summary>Промпт для ChatGPT · ручной импорт JSON v1</summary>
      <label className="field">Промпт для копирования<textarea readOnly rows={10} value={researchPrompt + '\n\n' +
        Object.entries(discoverySteps[0].fields).filter(([key]) => valueFor(content, key)).map(([key, label]) =>
          label + ' — ' + valueFor(content, key)).join('\n')} /></label>
      <p>Выполните исследование в ChatGPT и проверьте источники перед вставкой JSON. Данные интервью передаются только при ручном копировании.</p>
    </details>}
    {Object.keys(section.fields).length > 0 && (canEdit && strategy?.status !== 'review'
      ? <StageForm key={step + '/' + strategy?.version} action={writeStrategy}>{values => <>
          {Object.entries(section.fields).map(([field, label]) => <label className="field" key={field}>{label}
            {Object.hasOwn(jsonFields, field) && <small>Поля записи — {jsonFields[field as keyof typeof jsonFields].join(', ')}</small>}
            {field === 'daily_target' ? <input name={field} type="number" min="1" max="99"
              defaultValue={values[field] ?? valueFor(content, field)} />
              : <textarea name={field} rows={Object.hasOwn(jsonFields, field) ? 8 : 2}
                maxLength={42000} defaultValue={values[field] ?? valueFor(content, field)} />}
          </label>)}
          <label><input type="checkbox" name="next" defaultChecked /> Перейти к следующему этапу</label>
          <Submit operation="save">Сохранить этап</Submit>
        </>}</StageForm>
      : <dl>{Object.entries(section.fields).map(([field, label]) => <div key={field}>
          <dt>{label}</dt><dd style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{valueFor(content, field) || '—'}</dd>
        </div>)}</dl>)}
    {step === 6 && <>
      {content.blueprint_schema==='1'&&<details className="audit"><summary>Проверить импортированный Blueprint v1</summary>
        <p>Режим роста — {valueFor(content,'growth')}. Проверьте редакционные границы, план, валюты и язык карточек.</p>
        {(['blueprint_author_dna','blueprint_brand','blueprint_series','blueprint_growth','blueprint_currency'] as const).map((key,index)=>
          <details key={key} className="audit"><summary>{['Author DNA','Brand Book','Постоянные сериалы','Режимы роста','Правила валют'][index]}</summary>
            <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{valueFor(content,key)}</pre></details>)}
      </details>}
      {missing.length > 0 && <p>Осталось заполнить: {missing.map(([, label]) => label).join(', ')}.</p>}
      {strategy && <VersionActions scope={scope} item={strategy} step={step} role={role} />}
    </>}
    {step === 7 && <>
      {week && <p>Недельный план · версия {week.version} · {strategyStatus[week.status]}</p>}
      {!active ? <p>Сначала утвердите стратегию на 90 дней.</p> : canEdit && week?.status !== 'review' &&
        <StageForm key={week?.version + '/' + String(active.version)} action={writeWeek}>{values => <>
          <input name="strategy_version" type="hidden" value={active.version} />
          <p>Стратегия версии {active.version}</p>
          <p>Цель по объёму — {valueFor(active.content, 'daily_target')} публикаций в день по всем площадкам.</p>
          <label className="field">Начало недели<input name="week_start" type="date" required defaultValue={values.week_start ?? valueFor(stagedWeek??week?.content??{},stagedWeek?'blueprint_week_start':'week_start')} /></label>
          <label className="field">Материалы недели · JSON
            <small>Поля записи — {jsonFields.entries.join(', ')}. Необязательное поле — experiment.</small>
            <textarea name="entries" rows={10} required defaultValue={values.entries ?? valueFor(stagedWeek??week?.content??{},stagedWeek?'blueprint_week':'entries')} />
          </label>
          <Submit operation="save">Сохранить недельный план</Submit>
        </>}</StageForm>}
      {week && <VersionActions scope={scope} item={week} step={step} role={role} />}
    </>}
    {step === 8 && <>
      <ul>
        <li>{active ? 'Утверждена стратегия версии ' + active.version : 'Требуется утверждённая стратегия'}</li>
        <li>{approvedWeek ? 'Утверждён недельный план версии ' + approvedWeek.version : 'Требуется недельный план на основе утверждённой стратегии'}</li>
        <li>{accountsReady ? 'Владелец подтвердил готовность аккаунтов' : 'Требуется подтверждение готовности аккаунтов'}</li>
        <li>Для регистрации первой публикации требуется согласованная версия материала и дата в утверждённой неделе.</li>
        {!active && missing.map(([key, label]) => <li key={key}>Требуется заполнить: {label}</li>)}
      </ul>
      {active && role === 'owner' && <StageForm key={accounts?.version + '/' + String(active.version)} action={writeAccounts}>{values => <>
        <input name="strategy_version" type="hidden" value={active.version} />
        <label className="field">Какие аккаунты готовы к работе
          <textarea name="accounts" required rows={3} maxLength={4000} defaultValue={values.accounts ?? valueFor(accounts?.content ?? {}, 'accounts')} />
        </label>
        <Submit operation="save">Подтвердить готовность аккаунтов</Submit>
      </>}</StageForm>}
    </>}
    {step === 2 && Array.isArray(content.competitors) && <div style={{ overflowX: 'auto' }}>
      <table><caption>Сравнение конкурентов</caption><thead><tr><th>Название</th><th>Ниша</th><th>Аудитория</th><th>Рубрики</th><th>Сильные стороны</th><th>Слабые стороны</th></tr></thead>
        <tbody>{content.competitors.map((row, index) => <tr key={index}>
          <th scope="row">{row.name}</th><td>{row.niche}</td><td>{row.audience}</td><td>{row.pillars}</td>
          <td>{row.strengths}</td><td>{row.weaknesses}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {step === 2 && <MarketMonitoring scope={scope} canEdit={canEdit} monitor={monitor} strategies={strategies} />}

    <details className="audit">
      <summary>История версий и решений</summary>
      {[...strategies, ...weeks].map(item => <details className="audit" key={item.kind + item.version}>
        <summary>{item.kind === 'strategy' ? 'Стратегия' : 'Неделя'} · {item.version} · {strategyStatus[item.status]}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(item.content, null, 2)}</pre>
      </details>)}
      <ul>{events.map(event => <li key={event.id}>{event.created_at.slice(0, 10)} · {event.kind} · {event.version}
        {' · '}{event.action}{event.note && <> · {event.note}</>}</li>)}</ul>
    </details>
  </section>;
}

function MarketMonitoring({ scope, canEdit, monitor, strategies }: {
  scope: Scope; canEdit: boolean; monitor: StrategyVersion[]; strategies: StrategyVersion[];
}) {
  const latest = monitor[0];
  const current = strategies[0]?.content.competitors;
  const previous = strategies.find(item => Array.isArray(item.content.competitors) &&
    JSON.stringify(item.content.competitors) !== JSON.stringify(current))?.content.competitors;
  const changes = Array.isArray(current) && Array.isArray(previous) ? compareCompetitors(current, previous) : null;
  const action = writeStrategyCenter.bind(null, scope, 'monitor', latest?.version ?? 0, 2);
  return <section aria-labelledby="monitoring-title">
    <h3 id="monitoring-title">Мониторинг рынка</h3>
    <p>Задания выполняются вручную. Указывайте источник и дату наблюдения. Отмечайте гипотезы и пробелы в данных.</p>
    <ul>{(['weekly', 'monthly'] as const).map(cadence => {
      const last = monitor.find(item => item.content.cadence === cadence);
      const day = last && valueFor(last.content, 'observed_on');
      return <li key={cadence}>{cadence === 'weekly' ? 'Еженедельное задание' : 'Ежемесячное задание'}
        {' · '}{day ? 'Следующая проверка ' + nextMonitorDate(day, cadence) : 'Ожидается первый отчёт'}</li>;
    })}</ul>
    {changes && <details className="audit"><summary>Изменения с предыдущей версии карточек</summary>
      <ul>
        {changes.added.map(name => <li key={'add-' + name}>Добавлен · {name}</li>)}
        {changes.removed.map(name => <li key={'remove-' + name}>Убран · {name}</li>)}
        {changes.changed.map(({ name, fields }) => <li key={'edit-' + name}>{name} · {fields.join(', ')}</li>)}
        {!changes.added.length && !changes.removed.length && !changes.changed.length &&
          <li>Изменились только даты или ссылки на источники.</li>}
      </ul>
    </details>}
    {canEdit && <details className="audit"><summary>Записать отчёт мониторинга</summary>
      <StageForm action={action} key={latest?.version}>{values => <>
        <label className="field">Периодичность
          <select name="cadence" defaultValue={values.cadence ?? 'weekly'}>
            <option value="weekly">Неделя</option><option value="monthly">Месяц</option>
          </select>
        </label>
        <label className="field">Дата наблюдения<input type="date" name="observed_on" required defaultValue={values.observed_on} /></label>
        {Object.entries(monitoringFields).map(([field, label]) => <label className="field" key={field}>{label}
          <textarea name={field} rows={2} required maxLength={4000} defaultValue={values[field]} />
        </label>)}
        <Submit operation="save">Сохранить отчёт</Submit>
      </>}</StageForm>
    </details>}
    {monitor.map(report => <details className="audit" key={report.version}>
      <summary>{report.content.cadence === 'weekly' ? 'Неделя' : 'Месяц'} · {valueFor(report.content, 'observed_on')}</summary>
      <dl>{Object.entries(monitoringFields).map(([field, label]) => <div key={field}>
        <dt>{label}</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{valueFor(report.content, field)}</dd>
      </div>)}</dl>
    </details>)}
  </section>;
}
