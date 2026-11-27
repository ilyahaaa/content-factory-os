import { roundRatio } from './storytelling.ts';

export type Currency = 'RUB' | 'USD';
export type CurrencyPolicy = {
  base_currency: Currency;
  reporting_currency: Currency | 'RUB/USD';
  public_currency: Currency;
  source: 'cbr' | 'manual';
  rate_date: string;
  rub_per_usd: string;
  source_url: string;
  public_step: number;
};
export type CurrencyVersion = CurrencyPolicy & {tenant_id:string;project_id:string;version:number;created_at:string};

export function isoDay(value: string) {
  if (!/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const time = new Date(value+'T00:00:00Z');
  return Number.isFinite(time.valueOf()) && time.toISOString().slice(0,10) === value;
}

export function cbrUrl(day: string) {
  if (!isoDay(day)) throw new Error('Укажите действительную дату курса.');
  return 'https://www.cbr.ru/scripts/XML_daily.asp?date_req='+day.split('-').reverse().join('/');
}

export function rateText(value: string) {
  const normalized = value.trim().replace(',', '.');
  if (!/^(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,8})?$/.test(normalized) || Number(normalized) <= 0) {
    throw new Error('Укажите положительный курс в рублях за 1 USD, до восьми знаков после запятой.');
  }
  return normalized.includes('.') ? normalized.replace(/0+$/, '').replace(/\.$/, '') : normalized;
}

export function parseCbrUsd(xml: string, requested: string) {
  const raw = /<ValCurs\s+[^>]*\bDate="([0-9.]{10})"/.exec(xml)?.[1];
  const entry = /<Valute\s+ID="R01235"\s*>([^]*?)<\/Valute>/.exec(xml)?.[1];
  const day = raw?.split('.').reverse().join('-') ?? '';
  if (!isoDay(day) || day > requested || !entry || !/<CharCode>USD<\/CharCode>/.test(entry) ||
      !/<Nominal>1<\/Nominal>/.test(entry)) throw new Error('ЦБ РФ не вернул проверяемый курс USD на эту дату.');
  const value = /<Value>([0-9,.]+)<\/Value>/.exec(entry)?.[1] ?? '';
  return { rate_date:day, rub_per_usd:rateText(value), source_url:cbrUrl(day) };
}

export function verifiedRateSource(value: string) {
  try {
    const url = new URL(value.trim());
    if (url.protocol==='https:' && !url.username && !url.password && url.hostname.includes('.') &&
        !url.hash && url.href.length<=350) return url.href;
  } catch {}
  throw new Error('Укажите HTTPS-ссылку на источник курса без учётных данных.');
}

export function convertMinor(amount: bigint, from: Currency, to: Currency, rubPerUsd: string) {
  if (from===to) return amount;
  const [whole,fraction='']=rateText(rubPerUsd).split('.');
  const scale=BigInt(10)**BigInt(fraction.length);
  const rate=BigInt(whole+fraction);
  return from==='RUB' ? roundRatio(amount*scale,rate) : roundRatio(amount*rate,scale);
}
