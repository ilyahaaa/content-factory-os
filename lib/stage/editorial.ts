import type { Format, Role, ServerPublication } from './database.ts';

export const formatNames: Record<Format, string> = {
  'Threads text': 'Текст для Threads', Carousel: 'Карусель', 'Reels storyboard': 'Сценарий Reels',
};

export const stageStatusLabels: Record<ServerPublication['status'], string> = {
  idea: 'Идея', draft: 'Черновик', in_review: 'На согласовании',
  approved: 'Согласовано', scheduled: 'Запланировано', published: 'Опубликовано',
};

export function editorialDay(zone: string, now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// The repository supplies the most recently updated versions first. Keep that order for ties.
export function nextMaterial(items: readonly ServerPublication[], role: Role, today: string) {
  const available = items.filter(item => !item.deleted_at && item.status !== 'published' &&
    (role !== 'reviewer' || item.status === 'in_review') && (role !== 'editor' || item.status !== 'in_review'));
  function priority(item: ServerPublication) {
    if (item.status === 'scheduled') return item.scheduled_on && item.scheduled_on <= today ? 0 : 6;
    if (item.planned_on && item.planned_on <= today) return 1;
    if (item.status === 'in_review') return 2;
    if (item.status === 'approved') return 3;
    return item.status === 'draft' ? 4 : 5;
  }
  return available.sort((a,b) => priority(a) - priority(b) ||
    (a.scheduled_on ?? a.planned_on ?? '9999').localeCompare(b.scheduled_on ?? b.planned_on ?? '9999'))[0];
}

export function perThousand(count: number | null | undefined, views: number) {
  if (count == null || views <= 0) return null;
  return Math.round(count * 10000 / views) / 10;
}

export function draftSections(body: string) {
  return body.split(/\r?\n\s*\r?\n/).map(x => x.trim()).filter(Boolean);
}

export function adaptationSource(
  target: ServerPublication | null, source: ServerPublication | undefined, revision: unknown, role: Role,
) {
  if (!target || target.status !== 'draft' || target.body || role === 'reviewer' || target.deleted_at ||
      !source || source.id === target.id || source.tenant_id !== target.tenant_id || source.project_id !== target.project_id ||
      source.deleted_at || source.status !== 'draft' || source.format === target.format ||
      String(source.revision) !== revision || !source.body.trim()) return;
  return { title: source.title, body: source.body, revision: source.revision, format: source.format };
}

export function enrichPrompt(raw: string, note: string, source?: ReturnType<typeof adaptationSource>) {
  const prompt = JSON.parse(raw);
  if (source) {
    prompt.input.original = source;
    prompt.instructions.push('Adapt the original into the requested format. Do not copy its layout blindly or invent evidence.');
  }
  if (note.trim()) {
    prompt.input.editorialObservation = note.trim();
    prompt.instructions.push('Use the observation only as inspiration for structure. Do not reproduce third-party text or claims.');
  }
  return JSON.stringify(prompt, null, 2);
}
