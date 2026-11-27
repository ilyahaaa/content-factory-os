import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const fps = 24;

function probe(path, entries) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-select_streams', 'v:0', '-show_entries', entries, '-of', 'json', path], { encoding: 'utf8', timeout: 10000 }));
}

function run([inputPath, layerPath, planPath, outputPath, ...extra]) {
  if (!inputPath || !layerPath || !planPath || !outputPath || extra.length || !outputPath.endsWith('.mp4')) {
    throw new Error('Usage: node scripts/render-multimedia.mjs source.mp4 overlay.png motion.json output.mp4');
  }
  const [input, layer, planFile, output] = [inputPath, layerPath, planPath, outputPath].map(path => resolve(path));
  if (new Set([input, layer, planFile, output]).size !== 4 || statSync(planFile).size > 4096) {
    throw new Error('Use four separate paths and a small motion plan.');
  }
  const { version, rectangle, x, y, zoom, start, duration, sound } = JSON.parse(readFileSync(planFile, 'utf8'));
  if (version !== 1 || !Array.isArray(rectangle) || rectangle.length !== 4 ||
    !rectangle.every(value => Number.isSafeInteger(value) && value >= 0) ||
    ![x, y, zoom, start, duration].every(Number.isFinite) ||
    x < 0 || x > 1 || y < 0 || y > 1 || zoom < 1 || zoom > 2.5 || start < 0 || start > 30 ||
    duration < 1 || duration > 8 || typeof sound !== 'boolean') {
    throw new Error('Invalid motion plan.');
  }
  const [left, top, width, height] = rectangle;
  if (width < 1 || height < 1 || left + width > 1080 || top + height > 1350) throw new Error('Media rectangle is out of bounds.');

  const source = probe(input, 'stream=width,height,duration,sample_aspect_ratio:stream_side_data=rotation:format=duration');
  const video = source.streams?.[0];
  const overlay = probe(layer, 'stream=codec_name,width,height,pix_fmt').streams?.[0];
  const videoDuration = Number(video?.duration ?? source.format?.duration);
  const rawAspect = video?.sample_aspect_ratio;
  const [aspectWidth, aspectHeight] = rawAspect && rawAspect !== 'N/A' ? rawAspect.split(':').map(Number) : [1, 1];
  const pixelAspect = aspectWidth / aspectHeight;
  if (!video || video.width < 1 || video.height < 1 || video.width > 4096 || video.height > 4096 ||
    (!Number.isFinite(pixelAspect) || pixelAspect < 0.25 || pixelAspect > 4) ||
    !Number.isFinite(videoDuration) || videoDuration + 0.0001 < start + duration) {
    throw new Error('Source resolution, aspect ratio or clip bounds are unsupported.');
  }
  if (overlay?.codec_name !== 'png' || overlay.width !== 1080 || overlay.height !== 1350 || overlay.pix_fmt !== 'rgba') {
    throw new Error('Export a transparent 1080 × 1350 PNG layer from the editor.');
  }

  const rotation = video.side_data_list?.find(item => item.rotation !== undefined)?.rotation ?? 0;
  const displayWidth = video.width * pixelAspect;
  const [sourceWidth, sourceHeight] = Math.abs(rotation) % 180 === 90 ? [video.height, displayWidth] : [displayWidth, video.height];
  const scale = Math.max(width / sourceWidth, height / sourceHeight) * zoom;
  const scaledWidth = Math.ceil(sourceWidth * scale);
  const scaledHeight = Math.ceil(sourceHeight * scale);
  const cropX = Math.round((scaledWidth - width) * x);
  const cropY = Math.round((scaledHeight - height) * y);
  const frames = Math.round(duration * fps);
  const filters = [
    '[0:v]fps=' + fps + ',format=rgb24,scale=' + scaledWidth + ':' + scaledHeight + ':flags=lanczos,' +
      'crop=' + width + ':' + height + ':' + cropX + ':' + cropY + ':exact=1,setsar=1,' +
      'pad=1080:1350:' + left + ':' + top + ':color=black[plate]',
    '[plate][1:v]overlay=format=rgb:eof_action=repeat,' +
      'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p[composite]',
  ].join(';');
  const temp = mkdtempSync(join(dirname(output), '.cfos-render-'));
  const encoded = join(temp, basename(output));
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-filter_complex_threads', '1',
      '-ss', String(start), '-protocol_whitelist', 'file,pipe', '-i', input,
      '-protocol_whitelist', 'file,pipe', '-i', layer, '-filter_complex', filters,
      '-map', '[composite]', ...(sound ? ['-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k'] : ['-an']),
      '-t', String(frames / fps), '-frames:v', String(frames), '-threads', '2',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '19', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-movflags', '+faststart', encoded], { stdio: 'inherit', timeout: 90000 });
    const rendered = probe(encoded, 'stream=codec_name,width,height,avg_frame_rate,pix_fmt,nb_frames').streams?.[0];
    if (rendered?.codec_name !== 'h264' || rendered.width !== 1080 || rendered.height !== 1350 ||
      rendered.pix_fmt !== 'yuv420p' || rendered.avg_frame_rate !== fps + '/1' || Number(rendered.nb_frames) !== frames) {
      throw new Error('Rendered clip does not match the requested size, frame count or codec.');
    }
    renameSync(encoded, output);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  run(process.argv.slice(2));
} catch (error) {
  process.stderr.write(String(error instanceof Error ? error.message : error) + '\n');
  process.exitCode = 1;
}
