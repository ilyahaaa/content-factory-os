#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
output=$(realpath -m "$1")
mkdir -p "$output"
scratch=$(mktemp -d)
mock_pid=
web_pid=
browser_pid=
cleanup() {
  if [[ -n "$browser_pid" ]]; then kill "$browser_pid" 2>/dev/null || true; wait "$browser_pid" 2>/dev/null || true; fi
  if [[ -n "$web_pid" ]]; then kill "$web_pid" 2>/dev/null || true; wait "$web_pid" 2>/dev/null || true; fi
  if [[ -n "$mock_pid" ]]; then kill "$mock_pid" 2>/dev/null || true; wait "$mock_pid" 2>/dev/null || true; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
browser=$(command -v chromium || command -v chromium-browser || command -v google-chrome)

node tests/fixtures/staging-screenshot.mjs > "$scratch/mock.log" 2>&1 &
mock_pid=$!
CFOS_MODE=staging CFOS_STAGE_ORIGIN=http://127.0.0.1:38221 CFOS_SUPABASE_URL=http://127.0.0.1:38222 \
CFOS_SUPABASE_PUBLISHABLE_KEY=sb_publishable_synthetic TELEGRAM_BOT_ID=314 NEXT_TELEMETRY_DISABLED=1 \
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 38221 > "$scratch/web.log" 2>&1 &
web_pid=$!
for ((attempt = 0; attempt < 30; attempt++)); do
  if curl --noproxy '*' -fsS http://127.0.0.1:38221/stage/login >/dev/null 2>&1; then break; fi
  sleep 1
done

fixture=http://127.0.0.1:38222/fixture-login
curl --noproxy '*' -fsSL -c "$scratch/cookies" -b "$scratch/cookies" "$fixture" > "$scratch/page.html"
for text in 'Recent jobs' 'Editorial pilot' 'lease expired'; do
  if ! grep -Fq "$text" "$scratch/page.html"; then
    printf 'Synthetic dashboard did not render expected text: %s\n' "$text" >&2
    exit 1
  fi
done

mkdir -p "$scratch/chrome"
"$browser" --headless --no-sandbox --disable-gpu --disable-background-networking --no-proxy-server \
  --host-resolver-rules='MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' --user-data-dir="$scratch/chrome" \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=0 about:blank > "$scratch/browser.log" 2>&1 &
browser_pid=$!
NO_PROXY=127.0.0.1 timeout 30s node tests/fixtures/capture-dashboard.mjs "$scratch/chrome/DevToolsActivePort" "$fixture" "$output"

node --input-type=module - "$output" "$scratch" <<'JS'
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { carouselPng, carouselSlides } from './lib/production/carousel.ts';

const [output, scratch] = process.argv.slice(2);
const slides = carouselSlides('Синтетическая обложка',
  'Scene 1 - Opening shot\nScene 2 - Detail and closing caption');
assert.equal(slides?.length, 2);
for (const [index, name] of ['cover', 'slide'].entries()) {
  const image = carouselPng(slides, index);
  assert.ok(image);
  const bytes = Buffer.from(await image.arrayBuffer());
  await writeFile(output + '/carousel-' + name + '.png', bytes);
  await writeFile(scratch + '/card-' + index + '.png', bytes);
}
JS

if command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null; then
  ffmpeg -hide_banner -loglevel error -framerate 1 -i "$scratch/card-%d.png" \
    -vf 'scale=540:540,fps=12,format=yuv420p' -threads 1 -y -c:v libx264 -movflags +faststart -y "$output/storyboard-smoke.mp4"
  ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames:format=duration \
    -of json "$output/storyboard-smoke.mp4" > "$output/storyboard-smoke.json"
fi
