import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSampleDraft, resolveTemplate, templateLibrary, type BrandBlueprint } from '../lib/content/templates.ts';

const brand: BrandBlueprint = {
  schemaVersion: 1,
  brandName: 'Russia: The Real Cost',
  audience: 'International travellers',
  voice: 'Precise and curious',
  editorialRules: ['Cite dated receipts'],
  restrictedClaims: ['Never fabricate prices'],
  defaultCta: 'Which city should we cover next?',
};

for (const template of templateLibrary) {
  test(`creates a clearly labeled sample for ${template.format}`, () => {
    const sample = createSampleDraft({
      tenantId: 'tenant-A',
      projectId: 'project-A',
      idea: 'The cost of groceries in Kazan',
      blueprintVersion: 'brand-v1',
      templateId: template.id,
      templateVersion: template.version,
    }, brand);
    assert.equal(sample.mode, 'sample-only');
    assert.equal(sample.provenance.factCheckingRequired, true);
    assert.equal(sample.templateVersion, 1);
    assert.equal(sample.blueprintVersion, 'brand-v1');
    assert.ok(sample.parts.length > 0);
    assert.ok(sample.reviewChecklist.some(value => value.includes('Human approval')));
    assert.equal(JSON.stringify(sample).includes('tenant-A'), false);
  });
}
test('unknown template versions fail closed', () => {
  assert.throws(() => resolveTemplate('threads-explainer', 2), /Unknown template/);
});
test('empty tenant or idea is rejected', () => {
  assert.throws(() => createSampleDraft({
    tenantId: '', projectId: 'p', idea: 'idea', blueprintVersion: '1',
    templateId: 'threads-explainer', templateVersion: 1,
  }, brand), /Invalid generation request/);
});
test('invalid blueprint is rejected', () => {
  assert.throws(() => createSampleDraft({
    tenantId: 't', projectId: 'p', idea: 'idea', blueprintVersion: '1',
    templateId: 'threads-explainer', templateVersion: 1,
  }, { ...brand, brandName: '' }), /Invalid brand blueprint/);
});
