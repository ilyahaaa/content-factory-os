import { execFileSync } from 'node:child_process';
import { openSync, readSync, closeSync, statSync } from 'node:fs';

const limits = ['-limit', 'thread', '2', '-limit', 'memory', '192MiB', '-limit', 'map', '256MiB', '-limit', 'disk', '0'];
const options = { encoding: 'utf8', timeout: 60000, maxBuffer: 65536 };
const probeOptions = { ...options, timeout: 10000 };
const videoTypes = new Set(['video/mp4', 'video/quicktime']);
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/heic', 'image/heif']);

function prefix(input) {
  const header = Buffer.alloc(64);
  const fd = openSync(input, 'r');
  try { return header.subarray(0, readSync(fd, header, 0, header.length, 0)); }
  finally { closeSync(fd); }
}

function isoMedia(header) {
  return header.length >= 16 && header.toString('ascii', 4, 8) === 'ftyp';
}

const heifBrand = /heic|heix|hevc|hevx|mif1|msf1/i;

function validImage(header, mime) {
  if (mime === 'image/jpeg') return header.subarray(0, 3).toString('hex') === 'ffd8ff';
  if (mime === 'image/png') return header.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  return isoMedia(header) && heifBrand.test(header.toString('ascii', 8));
}

export function inspectVideo(path) {
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-show_entries', 'stream=codec_type,codec_name,width,height,duration:format=duration', '-of', 'json', path], probeOptions));
  const stream = info.streams?.find(item => item.codec_type === 'video');
  const seconds = Number(stream?.duration ?? info.format?.duration);
  if (!stream || !['h264','hevc','av1','vp9','mjpeg'].includes(stream.codec_name) ||
    stream.width < 1 || stream.height < 1 || stream.width > 4096 || stream.height > 4096 ||
    !Number.isFinite(seconds) || seconds < 0.25 || seconds > 240) throw new Error('Invalid video');
  return { width: stream.width, height: stream.height, seconds };
}

export function prepareMedia(input, output, mime) {
  const header = prefix(input);
  if (videoTypes.has(mime)) {
    if (!isoMedia(header) || heifBrand.test(header.toString('ascii', 8))) throw new Error('Invalid video signature');
    inspectVideo(input);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-filter_threads', '1',
      '-threads', '2', '-protocol_whitelist', 'file,pipe', '-i', input, '-t', '39.9',
      '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
      '-vf', 'scale=720:720:force_original_aspect_ratio=decrease:force_divisible_by=2:out_range=tv,setsar=1,fps=24',
      '-threads', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '1000k', '-bufsize', '2000k',
      '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', output], options);
    const geometry = inspectVideo(output);
    if (geometry.seconds > 40 || statSync(output).size > 8000000) throw new Error('Video exceeds preview capacity');
    return { ...geometry, mime: 'video/mp4' };
  }
  if (!imageTypes.has(mime) || !validImage(header, mime)) throw new Error('Invalid image signature');
  const decoder = mime==='image/jpeg'?'jpeg':mime==='image/png'?'png':'heic';
  const source = decoder + ':' + input + '[0]';
  const size = execFileSync('magick', ['identify', ...limits, '-ping', '-format', '%w %h', source], probeOptions).trim();
  const [width, height] = size.split(' ').map(Number);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 9000 || height > 9000 || width * height > 52000000) throw new Error('Image pixel limit exceeded');
  execFileSync('magick', [...limits, source, '-auto-orient', '-strip', '-resize', '1620x1620>', '-quality', '85', output], options);
  const geometry = execFileSync('magick', ['identify', ...limits, '-ping', '-format', '%w %h', output], probeOptions).trim().split(' ').map(Number);
  if (statSync(output).size > 8000000) throw new Error('Image exceeds preview capacity');
  return { width: geometry[0], height: geometry[1], seconds: 0, mime: 'image/jpeg' };
}
