import type { ProjectStrategy } from './database';

export const discoverySteps = [
  { title: 'Интервью с владельцем', fields: {
    topic: 'Тематика', geography: 'География', objectives: 'Цели проекта',
    resources: 'Доступные ресурсы', constraints: 'Ограничения', owner_role: 'Участие владельца',
    audience: 'Предполагаемая аудитория', advantages: 'Конкурентные преимущества',
    budget: 'Бюджет', channels: 'Доступные площадки', cadence: 'Желаемая частота публикаций',
    revenue_methods: 'Способы монетизации', brand_limits: 'Ограничения бренда',
  } },
  { title: 'Исследование рынка', fields: { market: 'Исследование рынка · JSON' } },
  { title: 'Анализ конкурентов', fields: { competitors: 'Карточки конкурентов · JSON' } },
  { title: 'Сегментация аудитории', fields: { segments: 'Сегменты аудитории · JSON' } },
  { title: 'Позиционирование', fields: {
    positioning: 'Позиционирование', mission: 'Миссия', value: 'Ценностное предложение',
    difference: 'Конкурентное отличие', promise: 'Обещание аудитории',
  } },
  { title: 'Стратегия на 90 дней', fields: {
    voice: 'Тон общения', visual: 'Визуальный стиль', standards: 'Редакционные стандарты',
    fact_check: 'Правила проверки фактов', sources: 'Допустимые источники',
    growth: 'Стратегия роста', monetization: 'Гипотезы монетизации', pillars: 'Контентные рубрики',
    business_goals: 'Бизнес-цели', audience_goals: 'Цели роста аудитории',
    revenue_goals: 'Цели монетизации', kpis: 'KPI', milestones: 'Этапы развития',
    hypotheses: 'Ключевые гипотезы', priorities: 'Приоритетные каналы', risks: 'Риски',
    strategy_resources: 'Ресурсы на 90 дней', success: 'Критерии успеха',
    daily_target: 'Публикаций в день по всем площадкам', monthly: 'Месячный план',
  } },
  { title: 'Утверждение владельцем', fields: {} },
  { title: 'Недельный контент-план', fields: {} },
  { title: 'Готовность к запуску', fields: {} },
] as const;

export type StrategyKind = 'strategy' | 'week' | 'accounts' | 'monitor';
export type StrategyContent = { [key: string]: string | Record<string, string>[] | undefined };
export type StrategyVersion = {
  tenant_id: string; project_id: string; kind: StrategyKind; version: number; content: StrategyContent;
  status: 'draft' | 'review' | 'approved' | 'returned' | 'archived'; created_at: string; created_by: string;
};

export const strategyStatus = {
  draft: 'Черновик', review: 'На согласовании', approved: 'Утверждено',
  returned: 'На доработке', archived: 'Архив',
};

export const jsonFields = {
  market: ['finding', 'source', 'date', 'status'],
  competitors: ['name', 'accounts', 'niche', 'positioning', 'audience', 'platforms', 'pillars', 'cadence',
    'engagement', 'hooks', 'strengths', 'weaknesses', 'promotion', 'monetization', 'date', 'source'],
  segments: ['name', 'needs', 'motivation', 'barriers'],
  entries: ['topic', 'format', 'channel', 'date', 'hook', 'cta', 'segment', 'goal', 'materials', 'sources'],
} as const;

export const researchPrompt = `Исследуй рынок проекта по ответам владельца:
Используй подтверждаемые источники с прямыми HTTPS-ссылками. У каждой записи рынка укажи
finding, source, date (ГГГГ-ММ-ДД), status (candidate или hypothesis).
Верни массив записей JSON. Не выдумывай показатели и не выдавай гипотезы за наблюдения.
Если данных нет, верни пустой массив. Владелец проверит каждый источник вручную.`;

export function parseStrategyRows(key: keyof typeof jsonFields, input: string): Record<string, string>[] {
  const rows: unknown = JSON.parse(input);
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('Нужен массив JSON до 100 записей.');
  const required: readonly string[] = jsonFields[key];
  const allowed = key === 'entries' ? [...required, 'experiment'] : required;
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
      !required.every(field => typeof row[field] === 'string' && row[field].trim() && row[field].length <= 2000) ||
      Object.keys(row).some(field => !allowed.includes(field) || typeof row[field] !== 'string' || row[field].length > 2000)) {
      throw new Error('Проверьте поля и длину значений в каждой записи JSON.');
    }
    if (key === 'market' || key === 'competitors') {
      const url = new URL(row.source);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Укажите HTTPS-источник без учётных данных.');
      if (key === 'market' && !['hypothesis', 'candidate'].includes(row.status)) throw new Error('Укажите статус candidate или hypothesis.');
    }
    if (key !== 'segments') {
      const date = new Date(row.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== row.date) {
        throw new Error('Укажите действительную дату в формате ГГГГ-ММ-ДД.');
      }
    }
  }
  return rows;
}

export function strategyFromBrand(brand: ProjectStrategy): StrategyContent {
  return {
    topic: brand.editorial_profile.topic, voice: brand.voice, pillars: brand.editorial_profile.pillars,
    audience: brand.audience, fact_check: brand.evidence_notes, sources: brand.reviewed_source_url,
    content_language: brand.editorial_profile.language, daily_target: '3',
  };
}

export const monitoringFields = {
  changes: 'Изменения рынка',
  gaps: 'Незанятые темы и пробелы в наблюдениях',
  patterns: 'Повторяющиеся форматы и признаки результата',
  hypotheses: 'Гипотезы для проверки',
  sources: 'Источники и примечания о доступности данных',
} as const;

export function nextMonitorDate(day: string, cadence: 'weekly' | 'monthly') {
  const date = new Date(day + 'T00:00:00Z');
  if (cadence === 'weekly') date.setUTCDate(date.getUTCDate() + 7);
  else {
    const originalDay = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + 1);
    const daysInMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(originalDay, daysInMonth));
  }
  return date.toISOString().slice(0, 10);
}

export function compareCompetitors(current: Record<string, string>[], previous: Record<string, string>[]) {
  const key = (row: Record<string, string>) => row.name.trim().toLocaleLowerCase('ru');
  const before = new Map(previous.map(row => [key(row), row]));
  const after = new Map(current.map(row => [key(row), row]));
  return {
    added: [...after].filter(([name]) => !before.has(name)).map(([, row]) => row.name),
    removed: [...before].filter(([name]) => !after.has(name)).map(([, row]) => row.name),
    changed: [...after].flatMap(([name, row]) => {
      const old = before.get(name);
      if (!old) return [];
      const fields = jsonFields.competitors.filter(field => !['date', 'source'].includes(field) && old[field] !== row[field]);
      return fields.length ? [{ name: row.name, fields }] : [];
    }),
  };
}
