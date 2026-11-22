import assert from 'node:assert/strict';
import test from 'node:test';
import { contentDatabaseUrl, runSampleJob } from '../lib/production/runner.ts';
import { generateSample, parseLease } from '../lib/production/sample.ts';

const fixture = {
  tenant: 'aaaaaaaa-0000-0000-0000-000000000001',
  project: 'aaaaaaaa-0000-0000-0000-000000000002',
  id: 'aaaaaaaa-0000-0000-0000-000000000003',
  lease: 'aaaaaaaa-0000-0000-0000-000000000004',
  version: 1, idea: 'Synthetic cost comparison', format: 'threads',
  config: { name: 'Test pilot', audience: 'Test audience', voice: 'Plain language' },
};

for (const [format, parts] of [['threads', 3], ['carousel', 5], ['reels', 4]] as const) {
  test(`generates deterministic, clearly marked ${format} copy with provenance`, () => {
    const job = parseLease({ ...fixture, format });
    const sample = generateSample(job);
    assert.deepEqual(generateSample(job), sample);
    assert.equal(sample.copy.parts.length, parts);
    assert.equal(sample.copy.templateVersion, 1);
    assert.match(sample.body, /^Sample draft/);
    assert.deepEqual(sample.research.externalSources, []);
    assert.equal(sample.qa.humanReviewRequired, true);
    assert.notEqual(generateSample({ ...job, config: { ...job.config, voice: 'Different' } }).strategy.brandVersion,
      sample.strategy.brandVersion);
  });
}

test('validates lease schema and counts Unicode characters consistently with PostgreSQL', () => {
  for (const patch of [{ format: 'unknown' }, { project: 'bad' }, { version: 2 }, { idea: ' ' }, { idea: '🎬'.repeat(2001) }]) {
    assert.throws(() => parseLease({ ...fixture, ...patch }));
  }
  const sample = generateSample(parseLease({ ...fixture, idea: '🎬'.repeat(2000) }));
  assert.equal([...sample.title].length, 160);
});

test('runner uses a dedicated login with a TLS configuration that cannot be overridden in the URL', () => {
  const url = 'postgresql://cfos_content_login.example:fixture@db.example.test:5432/postgres';
  assert.equal(contentDatabaseUrl(url), url);
  for (const dsn of [undefined, url + '?sslmode=disable', url.replace('cfos_content_login', 'postgres'),
    url.replace('postgresql', 'http')]) {
    assert.throws(() => contentDatabaseUrl(dsn), /restricted runner account/);
  }
});

test('runner does not complete missing or expired leases', async () => {
  assert.equal(await runSampleJob({ claim: async () => null, finish: async () => assert.fail() }), 'idle');
  assert.equal(await runSampleJob({ claim: async () => fixture, finish: async () => null }), 'lease-lost');
});
