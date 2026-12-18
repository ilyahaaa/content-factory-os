import { createHash } from 'node:crypto';
import { createSampleDraft, type BrandBlueprint } from '../content/templates.ts';

const templates = {
  threads: 'threads-explainer',
  carousel: 'carousel-cost-breakdown',
  reels: 'reels-field-note',
} as const;

type Format = keyof typeof templates;
type Lease = {
  tenant: string; project: string; id: string; lease: string; format: Format;
  idea: string; version: 1; config: {
    name: string; audience: string; voice: string; hook?: string; cta?: string; evidenceNotes?: string;
    source?: string; strategyRevision?: number;
  };
};

function object(input: unknown): Record<string, unknown> {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input as Record<string, unknown>;
  throw new Error('Expected a job object');
}

function bounded(input: unknown, max: number) {
  if (typeof input === 'string' && input.trim() && !input.includes('\0') && [...input].length <= max) return input;
  throw new Error('Invalid job text');
}

function optionalText(input: unknown, max: number) {
  return input === undefined || input === '' ? undefined : bounded(input, max);
}

function uuid(input: unknown) {
  if (typeof input === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(input)) return input;
  throw new Error('Invalid job identity');
}

export type LeaseIdentity = Pick<Lease, 'tenant' | 'project' | 'id' | 'lease'>;

export function parseLeaseIdentity(input: unknown): LeaseIdentity {
  const job = object(input);
  return { tenant: uuid(job.tenant), project: uuid(job.project), id: uuid(job.id), lease: uuid(job.lease) };
}

export function parseLease(input: unknown): Lease {
  const job = object(input);
  const config = object(job.config);
  if (job.version !== 1 || typeof job.format !== 'string' || !Object.hasOwn(templates, job.format)) {
    throw new Error('Unknown pipeline or format');
  }
  return {
    ...parseLeaseIdentity(job),
    idea: bounded(job.idea, 2000), version: 1, format: job.format as Format,
    config: {
      name: bounded(config.name, 100), audience: bounded(config.audience, 1000), voice: bounded(config.voice, 1000),
      hook: optionalText(config.hook, 250), cta: optionalText(config.cta, 250),
      evidenceNotes: optionalText(config.evidenceNotes, 500), source: optionalText(config.source, 500),
      strategyRevision: Number.isInteger(config.strategyRevision) ? config.strategyRevision as number : undefined,
    },
  };
}

export function generateSample(job: Lease) {
  const brand: BrandBlueprint = {
    schemaVersion: 1,
    brandName: job.config.name,
    audience: job.config.audience,
    voice: job.config.voice,
    defaultCta: job.config.cta ?? 'What else should we look into?',
    editorialRules: ['Separate observations from estimates.', ...(job.config.evidenceNotes ? [job.config.evidenceNotes] : [])],
    restrictedClaims: ['Do not add factual claims until sources have been verified.'],
  };
  const blueprintVersion = createHash('sha256').update(JSON.stringify(brand)).digest('hex');
  const draft = createSampleDraft({
    tenantId: job.tenant, projectId: job.project, idea: job.idea, blueprintVersion,
    templateId: templates[job.format], templateVersion: 1,
  }, brand);

  const title = [...draft.title.replace(/\s+/g, ' ')].slice(0, 160).join('').trim();
  const parts = draft.parts.map((part, index) => index === 0 && job.config.hook
    ? { ...part, copy: job.config.hook + '\n' + part.copy }
    : index === draft.parts.length - 1 && job.config.cta && job.format !== 'threads'
      ? { ...part, copy: part.copy + '\nCTA: ' + job.config.cta }
      : part);
  const body = [
    'Sample draft · Verify sources before approval.',
    ...parts.map(part => part.label + '\n' + part.copy),
    ...(job.config.source ? ['Project source, relevance still to verify: ' + job.config.source] : []),
  ].join('\n\n');
  bounded(title, 160);
  bounded(body, 20000);

  return {
    mode: draft.mode, version: job.version, format: job.format, title, body,
    strategy: { brandVersion: blueprintVersion, audience: brand.audience, voice: brand.voice, strategyRevision: job.config.strategyRevision },
    research: { source: 'operator-idea', externalSources: job.config.source ? [job.config.source] : [], factCheckingRequired: true },
    copy: { templateId: draft.templateId, templateVersion: draft.templateVersion, parts },
    qa: { humanReviewRequired: true, checklist: draft.reviewChecklist },
  };
}
