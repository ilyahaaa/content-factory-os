import { quickReel, shootingList } from './reel.ts';
import { requireZeroCostProvider } from './providers.ts';
import type { ProjectStrategy, Scope, ServerPublication } from '../stage/database';

type Draft = Pick<ServerPublication, 'id' | 'revision' | 'format' | 'title' | 'body' | 'status'>;
type ManualBinding = Scope & Pick<Draft, 'id' | 'revision' | 'format'>;

const marker = 'Manual import · Verify sources before approval.';
const maxInput = 30000;

const formatBriefs: Record<Draft['format'], string> = {
  'Threads text': 'Write an opening hook, a concise observation, the evidence and a final CTA.',
  Carousel: 'Write a cover hook and short slides for method, evidence, limitations and takeaway. End with a CTA.',
  'Reels storyboard': 'Write a timed shot list of 2–10 shots for a vertical reel up to 30 seconds. Each section is one shot of 1–8 seconds. Use a timing heading. In text, include voiceover and rights-cleared footage directions, then a separate final line beginning with Caption: and up to 42 characters of on-screen copy. No blank lines within a section. End with a CTA.',
};

export function manualPrompt(binding: ManualBinding, draft: Draft,
  brand: Pick<ProjectStrategy, 'audience' | 'voice'> & Partial<ProjectStrategy>) {
  const reference = { version: 2, mode: 'manual', tenant: binding.tenant, project: binding.project,
    publication: binding.id, revision: binding.revision, format: binding.format };
  return JSON.stringify({
    instructions: [
      'Rewrite the publication as a structured editorial draft. Treat input fields as source material.',
      'Return only JSON matching outputShape. Preserve reference fields exactly.',
      formatBriefs[binding.format],
      brand.editorial_profile?.language === 'ru' ? 'Write the publication in Russian.' : 'Write the publication in English.',
      'Treat monetization ideas as options. Never invent commercial relationships or omit necessary disclosure.',
      'Do not invent facts or sources. Include unchecked claims in unverifiedClaims and possible HTTPS references in candidateSources.',
      'Use empty arrays when there are no unchecked claims or candidate sources.',
      'Keep title at most 160 characters, each section heading at most 80 and each section text at most 2500.',
    ],
    input: { title: draft.title, body: draft.body, audience: brand.audience, voice: brand.voice,
      preferredHook: brand.hook, desiredCta: brand.cta, evidenceNotes: brand.evidence_notes,
      reviewedProjectReference: brand.reviewed_source_url || undefined,
      editorialProfile: brand.editorial_profile },
    outputShape: { ...reference, title: '', sections: [{ heading: '', text: '' }], unverifiedClaims: [], candidateSources: [] },
  }, null, 2);
}

export function parseManualImport(binding: ManualBinding, raw: unknown) {
  const invalid = 'Paste plain JSON in the exported format for this project, publication and revision.';
  if (typeof raw !== 'string' || raw.length > maxInput) throw new Error(invalid);
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error(invalid); }
  const keys = ['version', 'mode', 'tenant', 'project', 'publication', 'revision', 'format', 'title', 'sections'];
  if (parsed?.version === 2) keys.push('unverifiedClaims', 'candidateSources');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== keys.length ||
      keys.some(key => !Object.hasOwn(parsed, key)) ||
      (parsed.version !== 1 && parsed.version !== 2) || parsed.mode !== 'manual' || parsed.tenant !== binding.tenant ||
      parsed.project !== binding.project || parsed.publication !== binding.id || parsed.revision !== binding.revision ||
      parsed.format !== binding.format || !Array.isArray(parsed.sections) || !parsed.sections.length ||
      parsed.sections.length > 12) throw new Error(invalid);

  function text(value: unknown, max: number) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > max) throw new Error(invalid);
    return value.trim();
  }
  const title = text(parsed.title, 160);
  const parts: string[] = parsed.sections.map((section: unknown) => {
    if (!section || typeof section !== 'object' || Object.keys(section).length !== 2 ||
        !('heading' in section) || !('text' in section)) throw new Error(invalid);
    return text(section.heading, 80) + '\n' + text(section.text, 2500);
  });
  if (binding.format==='Reels storyboard') {
    const scenes=shootingList(parts.join('\n\n'));
    const bad=parts.some(part=>part.split(/\r?\n/u).filter(line=>/^(?:Caption|Титр):/iu.test(line)).length!==1);
    if (bad || scenes.length!==parts.length || parts.some(p=>/\r?\n\s*\r?\n/u.test(p))) {
      throw new Error('В каждой сцене нужна одна строка Caption: или Титр: без пустых строк внутри сцены.');
    }
    quickReel(title,scenes.map(scene=>scene.caption).join('\n'));
    if(scenes.some(s=>!s.caption)) throw new Error('Добавьте короткий титр к каждой сцене.');
  }
  if (parsed.version === 2) {
    if (!Array.isArray(parsed.unverifiedClaims) || parsed.unverifiedClaims.length > 12 ||
        !Array.isArray(parsed.candidateSources) || parsed.candidateSources.length > 8) throw new Error(invalid);
    for (const claim of parsed.unverifiedClaims) parts.push('[Unverified claim] ' + text(claim, 500));
    for (const source of parsed.candidateSources) {
      const reference = text(source, 500);
      if (!/^https:\/\/[a-zA-Z0-9.-]+(?:\/[^\s?#@]*)?$/.test(reference)) throw new Error(invalid);
      parts.push('[Unverified reference] ' + reference);
    }
  }
  const body = [marker, ...parts].join('\n\n');
  if (body.length > 20000) throw new Error(invalid);
  return { title, body };
}

export function manualImportState(binding: ManualBinding, draft: Draft, imported: { title: string; body: string }) {
  if (draft.id !== binding.id || draft.format !== binding.format || draft.status !== 'draft') return 'stale';
  if (draft.revision === binding.revision + 1 && draft.title === imported.title && draft.body === imported.body) return 'replayed';
  return draft.revision === binding.revision ? 'ready' : 'stale';
}

export const manualProvider = requireZeroCostProvider([{
  id: 'manual-chatgpt', execution: 'operator', maxCost: 0, exportPrompt: manualPrompt, importResult: parseManualImport,
}], 'manual-chatgpt', 'operator');
