import { validDate } from '../../app/workflow.ts';

export type DailyMetrics = { measured_on: string; views: number; reactions: number; comments: number; shares: number;
  reach?: number | null; saves?: number | null; clicks?: number | null; follows?: number | null };

export function parseDailyMetrics(raw: unknown): DailyMetrics {
  const invalid = 'Paste daily metrics JSON with date, views, reactions, comments and shares.';
  if (typeof raw !== 'string' || raw.length > 1024) throw new Error(invalid);
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error(invalid); }
  const keys = ['date', 'views', 'reactions', 'comments', 'shares'];
  const extendedKeys = ['reach', 'saves', 'clicks', 'follows'] as const;
  const extended = data && typeof data === 'object' && extendedKeys.some(key => Object.hasOwn(data, key));
  if (extended) keys.push(...extendedKeys);
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== keys.length ||
      keys.some(key => !Object.hasOwn(data, key)) || typeof data.date !== 'string' || !validDate(data.date) ||
      !Number.isInteger(data.views) || data.views < 0 || data.views > 1000000000 ||
      [data.reactions, data.comments, data.shares].some(count => !Number.isInteger(count) || count < 0 || count > data.views) ||
      (extended && extendedKeys.some(key => !Number.isInteger(data[key]) || data[key] < 0 || data[key] > 1000000000))) {
    throw new Error(invalid);
  }
  return { measured_on: data.date, views: data.views, reactions: data.reactions, comments: data.comments, shares: data.shares,
    ...(extended ? { reach: data.reach, saves: data.saves, clicks: data.clicks, follows: data.follows } : {}) };
}

export function metricRecommendation(rows: readonly DailyMetrics[]) {
  const [latest, previous] = rows;
  if (!latest || !previous || latest.views < 100 || previous.views < 100) {
    return 'Collect two daily measurements with at least 100 views each before comparing.';
  }
  const rate = (row: DailyMetrics) => (row.reactions + row.comments + row.shares) / row.views;
  const shift = rate(latest) - rate(previous);
  if (latest.reach != null && latest.reach >= 100 && latest.clicks === 0 && latest.follows === 0) {
    return 'The post reached at least 100 accounts without recorded clicks or follows. Try one specific next step in the CTA.';
  }
  if (shift < -0.01) return 'Interactions per view fell. Try a clearer hook or CTA in a future draft.';
  if (shift > 0.01) return 'Interactions per view rose. Compare this hook and CTA with the next draft.';
  return 'Interactions per view were similar. Collect another day before adjusting the format.';
}
