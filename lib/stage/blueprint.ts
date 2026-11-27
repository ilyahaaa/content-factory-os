import Ajv from 'ajv';
import schema from '../../docs/schemas/business-media-blueprint-v1.schema.json' with { type: 'json' };
import { isoDay } from './currency.ts';
import { parseStrategyRows, type StrategyContent } from './strategy-center.ts';

type Row = Record<string,string>;
type Blueprint = {
  schemaVersion: 1;
  contentLanguage: 'en'|'ru';
  authorDNA: Row;
  strategy: StrategyContent;
  brandBook: Row & {palette:Row};
  series: Row[];
  weeklyPlan: {start:string;entries:Row[]};
  growth: Row;
  currency: {baseCurrency:string;reportingCurrency:string;publicCurrency:string;exchangeRateSource:string;
    publicRoundingMinor:number;editorialRules:string};
};

const validate = new Ajv({strict:false}).compile<Blueprint>(schema);

export function parseBlueprint(input: string): StrategyContent {
  if (!input || new TextEncoder().encode(input).length > 55000) throw new Error('Загрузите Blueprint v1 размером до 55 КБ.');
  const value: unknown = JSON.parse(input);
  if (!validate(value)) throw new Error('Проверьте JSON Schema Blueprint v1. Поле: '+(validate.errors?.[0]?.instancePath || '/'));
  const { strategy, authorDNA, brandBook, series, weeklyPlan, growth, currency } = value;
  const { palette, ...brand } = brandBook;
  const market = parseStrategyRows('market', JSON.stringify(strategy.market));
  const competitors = parseStrategyRows('competitors', JSON.stringify(strategy.competitors));
  const segments = parseStrategyRows('segments', JSON.stringify(strategy.segments));
  const entries = parseStrategyRows('entries', JSON.stringify(weeklyPlan.entries));
  if (!isoDay(weeklyPlan.start)) throw new Error('Проверьте дату начала недели.');
  const end = new Date(weeklyPlan.start+'T00:00:00Z');
  end.setUTCDate(end.getUTCDate()+6);
  const names = new Set(segments.map(row=>row.name));
  if (names.size !== segments.length || new Set(series.map(row=>row.id)).size !== series.length ||
    entries.some(row=>row.date < weeklyPlan.start || row.date > end.toISOString().slice(0,10) ||
      !names.has(row.segment) || (row.channel==='threads') !== (row.format==='Threads text')) ||
    series.some(row=>!names.has(row.audience))) throw new Error('Проверьте уникальность сегментов и сериалов, связи, даты и площадки материалов.');
  return {
    ...strategy, market, competitors, segments,
    content_language:value.contentLanguage, brand_limits:brand.editorialBoundaries, voice:brand.toneOfVoice,
    visual:brand.visuals, growth:growth[growth.activeMode],
    blueprint_schema:'1', blueprint_author_dna:[authorDNA], blueprint_brand:[{...brand,...palette}],
    blueprint_series:series, blueprint_growth:[growth], blueprint_currency:[{
      ...currency,publicRoundingMinor:String(currency.publicRoundingMinor),
    }], blueprint_week_start:weeklyPlan.start, blueprint_week:entries,
  };
}
