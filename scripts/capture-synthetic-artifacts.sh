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
  # Chrome subprocesses may still be closing files after the main process exits.
  for ((attempt = 0; attempt < 3; attempt++)); do
    if rm -rf -- "$scratch" 2>/dev/null; then return; fi
    sleep 1
  done
  rm -rf -- "$scratch" || printf 'Unable to remove the temporary capture directory.\n' >&2
}
trap cleanup EXIT
browser=$(command -v google-chrome || command -v chromium || command -v chromium-browser)

node tests/fixtures/staging-screenshot.mjs > "$scratch/mock.log" 2>&1 &
mock_pid=$!
CFOS_MODE=staging CFOS_STAGE_ORIGIN=http://127.0.0.1:38221 CFOS_SUPABASE_URL=http://127.0.0.1:38222 \
CFOS_SUPABASE_PUBLISHABLE_KEY=sb_publishable_synthetic TELEGRAM_BOT_ID=314 NEXT_TELEMETRY_DISABLED=1 \
node --import ./tests/fixtures/press-offline.mjs node_modules/next/dist/bin/next start -H 127.0.0.1 -p 38221 > "$scratch/web.log" 2>&1 &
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

image_url='http://127.0.0.1:38221/stage/carousel?tenant=10000000-0000-0000-0000-000000000001&project=20000000-0000-0000-0000-000000000001&publication=40000000-0000-0000-0000-000000000001'
test "$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' "$image_url&revision=1&slide=0")" = 404
test "$(curl --noproxy '*' -sS -b "$scratch/cookies" -o /dev/null -w '%{http_code}' "$image_url&revision=2&slide=0")" = 404
curl --noproxy '*' -fsS -b "$scratch/cookies" "$image_url&revision=1&slide=0" > "$output/carousel-cover.png"
curl --noproxy '*' -fsS -b "$scratch/cookies" "$image_url&revision=1&slide=1" > "$output/carousel-slide.png"
curl --noproxy '*' -fsS -b "$scratch/cookies" "$image_url&revision=1&slide=0&size=story&preview=1" > "$output/story-cover.png"

"$browser" --version
mkdir -p "$scratch/chrome"
"$browser" --headless --no-sandbox --disable-dev-shm-usage --disable-gpu --disable-background-networking --no-proxy-server \
  --host-resolver-rules='MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' --user-data-dir="$scratch/chrome" \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=0 about:blank > "$scratch/browser.log" 2>&1 &
browser_pid=$!
reel_args=()
if command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null; then reel_args=("$scratch"); fi
if ! NO_PROXY=127.0.0.1 timeout 145s node tests/fixtures/capture-dashboard.mjs \
    "$scratch/chrome/DevToolsActivePort" "$fixture" "$output" "${reel_args[@]}"; then
  for log in browser web mock; do
    printf '\nLast lines of %s.log\n' "$log" >&2
    tail -n 50 "$scratch/$log.log" >&2
  done
  exit 1
fi

node --input-type=module - "$output" "$scratch" <<'JS'
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { carouselPng, carouselSlides } from './lib/production/carousel.ts';

const [output, scratch] = process.argv.slice(2);
for (const [name, height] of [['carousel-cover', 1080], ['carousel-slide', 1350], ['story-cover', 1920]]) {
  const png = await readFile(output + '/' + name + '.png');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, height]);
}
const slides = carouselSlides('Synthetic cover',
  'Scene 1 - Opening shot\nScene 2 - Detail and closing caption');
assert.equal(slides?.length, 2);
for (const index of slides.keys()) {
  const frame = carouselPng(slides, index, { size: 'square' });
  assert.ok(frame);
  await writeFile(scratch + '/card-' + index + '.png', Buffer.from(await frame.arrayBuffer()));
}
JS

if command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null; then
  ffmpeg -hide_banner -loglevel error -framerate 1 -i "$scratch/card-%d.png" \
    -f lavfi -i sine=frequency=440:sample_rate=48000 -t 2 -c:a aac \
    -vf 'scale=540:540,pad=540:960:0:210:color=0x101c29,fps=12,setsar=4/3,format=yuv420p,setparams=range=full' -threads 1 -y -c:v libx264 -color_range pc -movflags +faststart -y "$output/storyboard-smoke.mp4"
  ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames:format=duration \
    -of json "$output/storyboard-smoke.mp4" > "$output/storyboard-smoke.json"
  node --input-type=module - "$output/storyboard-smoke.json" <<'JS'
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const result = JSON.parse(await readFile(process.argv[2], 'utf8'));
const [video] = result.streams;
assert.equal(video.codec_name, 'h264');
assert.deepEqual([video.width, video.height, Number(video.nb_frames)], [540, 960, 24]);
assert.equal(Number(result.format.duration), 2);
JS
  bash scripts/normalize-multimedia.sh "$output/storyboard-smoke.mp4" "$output/multimedia-portrait.mp4" portrait 2 mute
  bash scripts/normalize-multimedia.sh "$output/storyboard-smoke.mp4" "$output/multimedia-vertical.mp4" vertical 2 keep
  test -z "$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$output/multimedia-portrait.mp4")"
  test "$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$output/multimedia-vertical.mp4")" = aac
  ffmpeg -hide_banner -loglevel error -f lavfi -i 'color=color=black@0.0:size=1080x1350,format=rgba' \
    -frames:v 1 -threads 1 "$scratch/motion-overlay.png"
  printf '%s\n' '{"version":1,"rectangle":[165,518,845,662],"x":0.5,"y":0.5,"zoom":1,"start":0,"duration":2,"sound":true}' \
    > "$scratch/motion.json"
  node scripts/render-multimedia.mjs "$output/storyboard-smoke.mp4" "$scratch/motion-overlay.png" \
    "$scratch/motion.json" "$output/multimedia-composite.mp4"
  test "$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$output/multimedia-composite.mp4")" = aac
fi
