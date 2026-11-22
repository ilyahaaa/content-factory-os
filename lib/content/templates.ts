/**
 * Portable content contracts (Phase 4).
 * Pure and tenant-agnostic. NEVER place client data in this module.
 * Generation output here is a deterministic SAMPLE, not an AI response.
 */
export const channels = ['threads', 'instagram'] as const;
export const formats = ['threads-post', 'instagram-carousel', 'reels-storyboard'] as const;
export type Format = typeof formats[number];

export type BrandBlueprint = {
  schemaVersion: 1;
  brandName: string;
  audience: string;
  voice: string;
  editorialRules: readonly string[];
  restrictedClaims: readonly string[];
  defaultCta: string;
};

export type TemplateDefinition = {
  id: string;
  version: 1;
  format: Format;
  title: string;
  description: string;
  instructions: readonly string[];
};

export type GenerationRequest = {
  tenantId: string;
  projectId: string;
  idea: string;
  blueprintVersion: string;
  templateId: string;
  templateVersion: number;
};

export type SampleDraft = {
  mode: 'sample-only';
  format: Format;
  templateId: string;
  templateVersion: number;
  blueprintVersion: string;
  title: string;
  parts: readonly { type: 'text' | 'slide' | 'shot'; label: string; copy: string }[];
  reviewChecklist: readonly string[];
  provenance: { source: 'deterministic-sample'; factCheckingRequired: true };
};

export const templateLibrary: readonly TemplateDefinition[] = [
  {
    id: 'threads-explainer',
    version: 1,
    format: 'threads-post',
    title: 'Threads: observation + insight',
    description: 'Concise observation with a measured takeaway and CTA.',
    instructions: ['Open with a specific observation', 'Separate facts from estimates', 'End with an open question'],
  },
  {
    id: 'carousel-cost-breakdown',
    version: 1,
    format: 'instagram-carousel',
    title: 'Carousel: transparent cost breakdown',
    description: 'Five editable slides with evidence placeholders.',
    instructions: ['Define location and date', 'Show units and methods', 'Name sources for every number'],
  },
  {
    id: 'reels-field-note',
    version: 1,
    format: 'reels-storyboard',
    title: 'Reels: field note and B-roll',
    description: 'Four-shot script using footage the creator owns or licenses.',
    instructions: ['Keep shot list feasible', 'Use rights-cleared media', 'Caption material claims'],
  },
] as const;

export function validateBlueprint(value: BrandBlueprint): void {
  if (value.schemaVersion !== 1 || !value.brandName.trim() || !value.audience.trim() ||
      !value.voice.trim() || !value.defaultCta.trim()) throw new Error('Invalid brand blueprint');
  if (!Array.isArray(value.editorialRules) || !Array.isArray(value.restrictedClaims) ||
      [...value.editorialRules, ...value.restrictedClaims].some(rule => typeof rule !== 'string' || rule.length > 500)) {
    throw new Error('Invalid blueprint rules');
  }
}

export function resolveTemplate(id: string, version: number): TemplateDefinition {
  const template = templateLibrary.find(item => item.id === id && item.version === version);
  if (!template) throw new Error('Unknown template or version');
  return template;
}

export function createSampleDraft(request: GenerationRequest, blueprint: BrandBlueprint): SampleDraft {
  validateBlueprint(blueprint);
  if (!request.tenantId.trim() || !request.projectId.trim() ||
      !request.blueprintVersion.trim() || !request.idea.trim() || [...request.idea].length > 2000) {
    throw new Error('Invalid generation request');
  }
  const template = resolveTemplate(request.templateId, request.templateVersion);
  const idea = request.idea.trim();
  const note = '[Add a verified, dated source before publication]';
  const parts: SampleDraft['parts'] = template.format === 'threads-post'
    ? [
      { type: 'text', label: 'Draft hook', copy: `What should we know about ${idea}?` },
      { type: 'text', label: 'Draft body', copy: `${note}. Explain the method and avoid unsupported claims.` },
      { type: 'text', label: 'CTA', copy: blueprint.defaultCta },
    ]
    : template.format === 'instagram-carousel'
      ? ['Question', 'Method', 'Evidence', 'Limitations', 'Takeaway'].map((label, index) => ({
        type: 'slide' as const, label: `Slide ${index + 1}: ${label}`,
        copy: index === 0 ? idea : `${label}: ${note}`,
      }))
      : ['Hook', 'Context', 'Evidence', 'CTA'].map((label, index) => ({
        type: 'shot' as const, label: `Shot ${index + 1}: ${label}`,
        copy: index === 0 ? idea : `${label}: ${note}. Use rights-cleared footage.`,
      }));

  return {
    mode: 'sample-only',
    format: template.format,
    templateId: template.id,
    templateVersion: template.version,
    blueprintVersion: request.blueprintVersion,
    title: idea,
    parts,
    reviewChecklist: [
      'Verify every material factual statement and capture dated evidence.',
      'Review tone against the selected brand blueprint.',
      'Confirm image/video/music usage rights and necessary disclosures.',
      'Human approval is required before scheduling or publishing.',
    ],
    provenance: { source: 'deterministic-sample', factCheckingRequired: true },
  };
}
