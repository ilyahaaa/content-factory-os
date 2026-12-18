'use client';

import type { CurrencyVersion } from '../../lib/stage/currency';
import type { Database, Scope } from '../../lib/stage/database';
import { StageForm, Submit } from './forms';
import { importBlueprint, saveCurrency, saveOwnerTime } from './release-actions';

type TimeEntry=Database['public']['Tables']['owner_editorial_time']['Row'];

export function ReleaseControls({scope,strategyVersion,blueprintCurrency,currency,history,today,openStep}:{
  scope:Scope;strategyVersion:number;blueprintCurrency?:Record<string,string>;currency?:CurrencyVersion;
  history:TimeEntry[];today:string;openStep:boolean;
}) {
  const todayEntry=history.find(row=>row.day===today);
  return <section aria-label="Подготовка пилота">
    <details className="audit"><summary>Импорт Business &amp; Media Blueprint</summary>
      <p>Импорт создаёт черновик. Текущая утверждённая стратегия действует до утверждения новой версии.</p>
      <StageForm action={importBlueprint.bind(null,scope,strategyVersion)}>{()=> <>
        <label className="field">Файл Blueprint v1<input name="blueprint_file" type="file" accept=".json,application/json" /></label>
        <label className="field">Или вставьте JSON Blueprint<textarea name="blueprint" rows={5} maxLength={55000} /></label>
        <Submit>Импортировать черновик стратегии</Submit>
      </>}</StageForm>
    </details>
    <details className="audit" id="pilot-settings" open={openStep || undefined}>
      <summary>Валюты и курс проекта</summary>
      {currency && <p>Настройки v{currency.version} · {currency.reporting_currency} во внутренних отчётах · {currency.public_currency} в публикациях.
        {' '}Курс на {currency.rate_date} — {currency.rub_per_usd} RUB за 1 USD.{' '}
        <a href={currency.source_url} target="_blank" rel="noreferrer">Источник курса</a></p>}
      {blueprintCurrency && <p>{blueprintCurrency.editorialRules}</p>}
      <StageForm key={currency?.version} action={saveCurrency.bind(null,scope,currency?.version??0)}>{values=><>
        <label className="field">Базовая валюта<select name="base_currency" defaultValue={values.base_currency??currency?.base_currency??blueprintCurrency?.baseCurrency??'RUB'}>
          <option>RUB</option><option>USD</option></select></label>
        <label className="field">Валюта внутреннего отчёта<select name="reporting_currency" defaultValue={values.reporting_currency??currency?.reporting_currency??blueprintCurrency?.reportingCurrency??'RUB/USD'}>
          <option>RUB/USD</option><option>RUB</option><option>USD</option></select></label>
        <label className="field">Валюта публикаций<select name="public_currency" defaultValue={values.public_currency??currency?.public_currency??blueprintCurrency?.publicCurrency??'USD'}>
          <option>USD</option><option>RUB</option></select></label>
        <label className="field">Источник курса<select name="source" defaultValue={values.source??currency?.source??blueprintCurrency?.exchangeRateSource??'cbr'}>
          <option value="cbr">Официальный курс ЦБ РФ</option><option value="manual">Проверенный ручной ввод</option></select></label>
        <label className="field">Дата курса<input type="date" name="rate_date" required min="1998-01-01" max={today} defaultValue={values.rate_date??currency?.rate_date} /></label>
        <label className="field">Шаг публичного округления в копейках или центах
          <input type="number" min={100} max={100000000} name="public_step" required
            defaultValue={values.public_step??currency?.public_step??blueprintCurrency?.publicRoundingMinor??100} /></label>
        <details className="audit" open={values.source==='manual' || undefined}><summary>Поля для ручного источника</summary>
          <label className="field">RUB за 1 USD<input name="rate" inputMode="decimal" maxLength={16} defaultValue={values.rate??currency?.rub_per_usd} /></label>
          <label className="field">Ссылка на источник<input name="source_url" type="url" maxLength={350} defaultValue={values.source_url??currency?.source_url} /></label>
          <label><input name="verified" type="checkbox" /> Я сверил курс и дату по этому источнику</label>
        </details>
        <Submit>Сохранить валюты и курс</Submit>
      </>}</StageForm>
    </details>
    <details className="audit" id="owner-time" open={openStep || undefined}><summary>Время владельца</summary>
      <p>Запишите итог дня. Цель — 30–60 минут. Повторное сохранение обновит этот день.</p>
      {history.length>0&&<ul>{history.slice(0,7).map(entry=><li key={entry.day}>{entry.day} · {entry.minutes} мин · {entry.operations} операций</li>)}</ul>}
      <StageForm action={saveOwnerTime.bind(null,scope)}>{values=><>
        <label className="field">День<input name="day" type="date" required max={today} defaultValue={values.day??today} /></label>
        <label className="field">Фактически, минут<input name="minutes" type="number" min={0} max={1440} required defaultValue={values.minutes??todayEntry?.minutes} /></label>
        <label className="field">Ручных операций<input name="operations" type="number" min={0} max={300} required defaultValue={values.operations??todayEntry?.operations} /></label>
        <Submit>Записать итог дня</Submit>
      </>}</StageForm>
    </details>
  </section>;
}
