import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceMime, tusEndpoint } from '../lib/production/private-media.ts';

test('signed TUS uses Supabase’s signed route and dedicated hosted Storage origin', () => {
  assert.equal(tusEndpoint('https://alpha.supabase.co'),
    'https://alpha.storage.supabase.co/storage/v1/upload/resumable/sign');
  assert.equal(tusEndpoint('http://127.0.0.1:54321'),
    'http://127.0.0.1:54321/storage/v1/upload/resumable/sign');
});

test('iPhone formats use a known MIME or a recognized extension when the browser omits it', () => {
  assert.equal(sourceMime('IMG_0104.MOV',''), 'video/quicktime');
  assert.equal(sourceMime('IMG_0104.HEIC','application/octet-stream'), 'image/heic');
  assert.equal(sourceMime('IMG_0104.HEIF','image/heif-sequence'), 'image/heif');
  assert.equal(sourceMime('IMG_0104.MOV','text/html'), null);
});
