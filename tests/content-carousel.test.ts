import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carouselPng, carouselSlides, visualOptions } from '../lib/production/carousel.ts';

test('carousel preserves overflowing text across pages and caps oversized artifacts', () => {
  const word = 'Ж'.repeat(25);
  const slides = carouselSlides('Обложка', Array(12).fill(word).join('\n'));
  assert.ok(slides);
  assert.equal(slides.length, 4);
  assert.equal(slides.slice(1).flat().join(''), word.repeat(12));
  assert.ok(slides.slice(1).every(slide => slide.length <= 9));
  assert.equal(carouselSlides('Cover', 'Long line\n'.repeat(365)), null);
  assert.equal(carouselSlides('Cover', 'External glyph 🌍'), null);
});

test('cover renders a deterministic downloadable PNG at the declared size', async () => {
  const slides = carouselSlides('Обложка', 'Первая строка');
  assert.ok(slides);
  const png = carouselPng(slides, 0);
  assert.ok(png);
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert.equal(png.headers.get('cache-control'), 'private, no-store');
  assert.match(png.headers.get('content-disposition') ?? '', /attachment/);
  const originalFetch = globalThis.fetch;
  let networkRequests = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith('data:')) return originalFetch(input, init);
    networkRequests++;
    throw new Error('Unexpected network');
  };
  let data: Buffer;
  try {
    data = Buffer.from(await png.arrayBuffer());
    assert.deepEqual(Buffer.from(await carouselPng(slides, 0)!.arrayBuffer()), data);
  } finally { globalThis.fetch = originalFetch; }
  assert.equal(networkRequests, 0);
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [1080, 1080]);
  assert.equal(carouselPng(slides, 99), null);
});

test('renders portrait slides and vertical covers with allowlisted palettes', async () => {
  const slides = carouselSlides('Cover', 'An editorial slide')!;
  const slide = Buffer.from(await carouselPng(slides, 1)!.arrayBuffer());
  const cover = carouselPng(slides, 0, { size: 'story', theme: 'paper', preview: true })!;
  const vertical = Buffer.from(await cover.arrayBuffer());
  assert.equal(slide.readUInt32BE(20), 1350);
  assert.equal(vertical.readUInt32BE(20), 1920);
  assert.match(cover.headers.get('content-disposition') ?? '', /^inline/);
  assert.equal(carouselPng(slides, 1, { size: 'story' }), null);
  assert.equal(visualOptions('invalid', null, null), null);
  assert.equal(visualOptions('square', 'untrusted', '1'), null);
});
