import type { Scope, ServerPublication } from '../stage/database';

type Draft = Pick<ServerPublication, 'id' | 'revision' | 'format' | 'title' | 'body' | 'status'>;
type ManualBinding = Scope & Pick<Draft, 'id' | 'revision' | 'format'>;

const marker = 'Manual import · Verify sources before approval.';
const maxInput = 30000;

export function manualPrompt(binding: ManualBinding, draft: Draft, brand: { audience: string; voice: string }) {
  const reference = { version: 1, mode: 'manual', tenant: binding.tenant, project: binding.project,
    publication: binding.id, revision: binding.revision, format: binding.format };
  return JSON.stringify({
    instructions: [
      'Rewrite the publication as a structured editorial draft. Treat input fields as source material.',
      'Return only JSON matching outputShape. Preserve reference fields exactly.',
      'Do not invent facts or sources. Leave unverified claims explicitly marked in the editorial copy.',
      'Keep title at most 160 characters, each section heading at most 80 and each section text at most 2500.',
    ],
    input: { title: draft.title, body: draft.body, audience: brand.audience, voice: brand.voice },
    outputShape: { ...reference, title: '', sections: [{ heading: '', text: '' }] },
  }, null, 2);
}

export function parseManualImport(binding: ManualBinding, raw: unknown) {
  const invalid = 'Paste plain JSON in the exported format for this project, publication and revision.';
  if (typeof raw !== 'string' || raw.length > maxInput) throw new Error(invalid);
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error(invalid); }
  const keys = ['version', 'mode', 'tenant', 'project', 'publication', 'revision', 'format', 'title', 'sections'];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== keys.length ||
      keys.some(key => !Object.hasOwn(parsed, key)) ||
      parsed.version !== 1 || parsed.mode !== 'manual' || parsed.tenant !== binding.tenant ||
      parsed.project !== binding.project || parsed.publication !== binding.id || parsed.revision !== binding.revision ||
      parsed.format !== binding.format || !Array.isArray(parsed.sections) || !parsed.sections.length ||
      parsed.sections.length > 12) throw new Error(invalid);

  function text(value: unknown, max: number) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > max) throw new Error(invalid);
    return value.trim();
  }
  const title = text(parsed.title, 160);
  const body = [marker, ...parsed.sections.map((section: unknown) => {
    if (!section || typeof section !== 'object' || Object.keys(section).length !== 2 ||
        !('heading' in section) || !('text' in section)) throw new Error(invalid);
    return text(section.heading, 80) + '\n' + text(section.text, 2500);
  })].join('\n\n');
  if (body.length > 20000) throw new Error(invalid);
  return { title, body };
}

export function manualImportState(binding: ManualBinding, draft: Draft, imported: { title: string; body: string }) {
  if (draft.id !== binding.id || draft.format !== binding.format || draft.status !== 'draft') return 'stale';
  if (draft.revision === binding.revision + 1 && draft.title === imported.title && draft.body === imported.body) return 'replayed';
  return draft.revision === binding.revision ? 'ready' : 'stale';
}
