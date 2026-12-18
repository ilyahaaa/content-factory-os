#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

directory=$(mktemp -d)
trap 'rm -rf "$directory"' EXIT
ffmpeg -hide_banner -loglevel error -nostdin -filter_threads 1 \
  -f lavfi -i 'testsrc2=size=3840x2160:rate=24' -f lavfi -i 'sine=frequency=220:sample_rate=48000' \
  -t 14 -c:v libx265 -threads 2 -preset ultrafast -x265-params 'pools=2:frame-threads=1:log-level=error' \
  -tag:v hvc1 -c:a aac -movflags +faststart "$directory/iphone.MOV"

node --input-type=module - "$directory" <<'JS'
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { statSync, writeFileSync } from 'node:fs';
import { inspectVideo, prepareMedia } from './scripts/prepare-private-media.mjs';

const directory = process.argv[2];
const source = join(directory, 'iphone.MOV');
const preview = join(directory, 'preview.mp4');
assert.deepEqual(inspectVideo(source), { width: 3840, height: 2160, seconds: 14 });
assert(statSync(source).size > 6 * 1024 * 1024);
assert.deepEqual(prepareMedia(source, preview, 'video/quicktime'),
  { width: 720, height: 406, seconds: 14, mime: 'video/mp4' });
assert(statSync(preview).size < 8_000_000);
const misleading = join(directory, 'misleading.MOV');
writeFileSync(misleading, 'This is not a video.');
assert.throws(() => prepareMedia(misleading, preview, 'video/quicktime'), /Invalid video signature/);
process.stdout.write('Verified a 14-second 4K HEVC upload, its bounded H.264 preview and rejection of an invalid signature.\n');
JS
