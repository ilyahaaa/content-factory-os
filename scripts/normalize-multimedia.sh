#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 5 || ( "$3" != portrait && "$3" != vertical ) || ( "$5" != keep && "$5" != mute ) ]]; then
  echo 'Usage: bash scripts/normalize-multimedia.sh input output.mp4 portrait|vertical seconds keep|mute' >&2
  exit 2
fi
if [[ ! "$4" =~ ^[1-8]([.][0-9]{1,3})?$ ]] || ! awk -v t="$4" 'BEGIN { exit !(t >= 1 && t <= 8) }'; then
  echo 'Duration must be between one and eight seconds.' >&2
  exit 2
fi
input=$(realpath -- "$1")
output=$(realpath -m -- "$2")
if [[ "$input" == "$output" || "$output" != *.mp4 ]]; then
  echo 'Choose a separate MP4 output path.' >&2
  exit 2
fi
height=1350
if [[ "$3" == vertical ]]; then height=1920; fi
source_format=$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_type -of csv=p=0 "$input")
if [[ "$source_format" != video ]]; then
  echo 'Input must contain a readable video or still frame.' >&2
  exit 2
fi
input_options=()
if [[ "$input" == *.png || "$input" == *.jpg || "$input" == *.jpeg ]]; then input_options=(-loop 1 -framerate 24); fi
audio=(-an)
if [[ "$5" == keep ]]; then audio=(-map '0:a:0?' -c:a aac -b:a 128k); fi
temporary=$(mktemp --tmpdir="$(dirname "$output")" --suffix=.mp4)
trap 'rm -f -- "$temporary"' EXIT
ffmpeg -hide_banner -loglevel error -nostdin -filter_threads 1 -y "${input_options[@]}" -i "$input" \
  -t "$4" -map 0:v:0 "${audio[@]}" -vf "scale=1080:$height:force_original_aspect_ratio=decrease:out_range=tv,pad=1080:$height:(ow-iw)/2:(oh-ih)/2:color=0x142433,setsar=1,fps=24" \
  -threads 2 -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p -color_range tv -movflags +faststart "$temporary"
expected="h264,1080,$height,yuv420p"
actual=$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,pix_fmt -of csv=p=0 "$temporary")
if [[ "$actual" != "$expected" ]]; then
  echo "Unexpected MP4 parameters: $actual" >&2
  exit 1
fi
mv -- "$temporary" "$output"
