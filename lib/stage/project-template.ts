export type ProjectTemplate = {
  version: 1;
  name: string;
  strategy: { audience: string; voice: string; hook: string; cta: string; evidenceNotes: string };
};

export function parseProjectTemplate(raw: unknown): ProjectTemplate {
  const invalid = 'Paste a version 1 starter template with a project name and strategy.';
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > 16000) throw new Error(invalid);
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error(invalid); }
  function record(object: unknown, keys: string[]): Record<string, unknown> {
    if (!object || typeof object !== 'object' || Array.isArray(object) || Object.keys(object).length !== keys.length ||
        keys.some(key => !Object.hasOwn(object, key))) throw new Error(invalid);
    return object as Record<string, unknown>;
  }
  function text(field: unknown, max: number, required = false) {
    if (typeof field !== 'string' || field.includes('\0') || field.length > max || (required && !field.trim())) {
      throw new Error(invalid);
    }
    return field.trim();
  }

  const template = record(value, ['version', 'name', 'strategy']);
  if (template.version !== 1) throw new Error(invalid);
  const strategy = record(template.strategy, ['audience', 'voice', 'hook', 'cta', 'evidenceNotes']);
  return { version: 1, name: text(template.name, 100, true), strategy: {
    audience: text(strategy.audience, 1000, true), voice: text(strategy.voice, 1000, true),
    hook: text(strategy.hook, 250), cta: text(strategy.cta, 250), evidenceNotes: text(strategy.evidenceNotes, 500),
  } };
}
