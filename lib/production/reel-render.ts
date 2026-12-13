import {
  AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource,
  Input, MP4, Mp4OutputFormat, Output, QTFF, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { captionLines, checkSources, cropRect, fps, height, shotDefaults, timeline, width,
  type CaptionPosition, type Shot } from './reel';

export type Clip = Shot & { file: File; thumb: string; sound: boolean; id: string };
export type FrameStyle = { position: CaptionPosition; captions: string[]; draft: boolean; language: 'en' | 'ru' };
const bitrate = 7_000_000;
const audioRate = 48_000;

async function withVideo<T>(file: File, work: (video: CanvasSink, first: number, defaults: Shot, input: Input) => Promise<T>,
  shot?: Shot, size = width) {
  const input = new Input({ formats: [MP4, QTFF], source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !await track.canDecode()) throw new Error('Браузер не читает этот кодек. Выберите совместимое видео H.264.');
    const first = await track.getFirstTimestamp();
    const [w, h] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()]);
    const defaults = shotDefaults(await track.computeDuration() - first, w, h);
    const sink = new CanvasSink(track, { width: size, height: size * 16 / 9,
      crop: cropRect(w, h, shot ?? defaults), fit: 'fill', poolSize: 1 });
    return await work(sink, first, defaults, input);
  } finally { input.dispose(); }
}

function surface(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size * 16 / 9;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Недостаточно памяти для видео. Закройте лишние вкладки.');
  return ctx;
}

export async function inspectClip(file: File): Promise<Clip> {
  checkSources([file]);
  return withVideo(file, async (sink, first, defaults, input) => {
    const frame = await sink.getCanvas(first);
    if (!frame) throw new Error('Первый кадр недоступен.');
    const ctx = surface(90);
    ctx.drawImage(frame.canvas, 0, 0);
    return { ...defaults, file, sound: !!await input.getPrimaryAudioTrack(),
      thumb: ctx.canvas.toDataURL('image/jpeg', .75), id: crypto.randomUUID() };
  }, undefined, 90);
}

// All type is laid out in output pixels. The same painter drives the still and the encoded frames.
function lettering(ctx: CanvasRenderingContext2D, style: FrameStyle, scene: number) {
  const first = scene === 0;
  ctx.font = first ? 'bold 82px Georgia, serif' : '600 65px system-ui, sans-serif';
  const lines = style.position === 'off' ? [] : captionLines(style.captions[scene] ?? '', s => ctx.measureText(s).width);
  const step = first ? 94 : 80;
  const top = style.position === 'top';
  const start = top ? 295 : 1450 - step * (lines.length - 1);
  if (lines.length) {
    const gradient = ctx.createLinearGradient(0, top ? 0 : height, 0, top ? start + lines.length * step + 180 : start - 300);
    gradient.addColorStop(0, 'rgba(0,0,0,.76)');
    gradient.addColorStop(.68, 'rgba(0,0,0,.62)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#fffdf5';
    ctx.shadowColor = '#0008';
    ctx.shadowBlur = 9;
    lines.forEach((line, i) => ctx.fillText(line, 78, start + step * i));
    ctx.shadowBlur = 0;
  }
  if (style.draft) {
    const y = top ? 1440 : 266;
    ctx.font = 'bold 34px system-ui, sans-serif';
    const mark = style.language === 'ru' ? 'ЧЕРНОВИК' : 'DRAFT';
    ctx.fillStyle = '#142433dd';
    ctx.fillRect(78, y - 45, ctx.measureText(mark).width + 44, 64);
    ctx.fillStyle = '#fff';
    ctx.fillText(mark, 100, y);
  }
}

export async function clipThumbnail(clip: Clip) {
  if (clip.start === 0 && clip.zoom === 1 && clip.focus === .5) return clip.thumb;
  return withVideo(clip.file, async (sink, first) => {
    const frame = await sink.getCanvas(first + clip.start / fps);
    if (!frame) return clip.thumb;
    const ctx = surface(90);
    ctx.drawImage(frame.canvas, 0, 0);
    return ctx.canvas.toDataURL('image/jpeg', .8);
  }, clip, 90);
}

// Decode only this interval and paint at display resolution, without encoding an MP4.
export async function playScene(canvas: HTMLCanvasElement, clip: Clip, style: FrameStyle,
  scene: number, signal: AbortSignal, onFirstFrame: () => void) {
  const ctx = canvas.getContext('2d', {alpha:false});
  if (!ctx) throw new Error('Не удалось открыть просмотр.');
  await withVideo(clip.file, async (sink, first) => {
    const times = Array.from({length:clip.frames}, (_, i) => first + (clip.start + i) / fps);
    let frame = 0, origin = 0;
    for await (const picture of sink.canvasesAtTimestamps(times)) {
      signal.throwIfAborted();
      if (!picture) throw new Error('Не удалось прочитать кадр.');
      if (frame === 0) origin = performance.now();
      const delay = origin + frame * 1000 / fps - performance.now();
      if (delay > 0) await new Promise(resolve => setTimeout(resolve,delay));
      signal.throwIfAborted();
      ctx.drawImage(picture.canvas,0,0);
      ctx.save();
      ctx.scale(canvas.width / width, canvas.height / height);
      lettering(ctx, style, scene);
      ctx.restore();
      if (frame === 0) onFirstFrame();
      frame++;
    }
    await new Promise(resolve => setTimeout(resolve,1000/fps));
  }, clip, canvas.width);
}

export async function poster(clip: Clip) {
  return withVideo(clip.file, async (sink, first) => {
    const frame = await sink.getCanvas(first + clip.start / fps);
    if (!frame) throw new Error('Не удалось показать кадр.');
    const base = surface(540);
    base.drawImage(frame.canvas, 0, 0);
    return (style: FrameStyle, scene: number) => {
      const ctx = surface(540);
      ctx.drawImage(base.canvas, 0, 0);
      ctx.scale(.5, .5);
      lettering(ctx, style, scene);
      return ctx.canvas.toDataURL('image/jpeg', .89);
    };
  }, clip, 540);
}

async function sceneAudio(input: Input, from: number, duration: number, signal: AbortSignal) {
  const length = Math.round(duration * audioRate);
  const track = await input.getPrimaryAudioTrack();
  if (!track) return new AudioBuffer({ numberOfChannels: 2, sampleRate: audioRate, length });
  if (!await track.canDecode()) throw new Error('Не удалось прочитать звук. Попробуйте монтаж без него.');
  // Place decoded packets on the video clock, including partial packets at the cut.
  const context = new OfflineAudioContext(2, length, audioRate);
  const gain = context.createGain();
  gain.connect(context.destination);
  gain.gain.setValueAtTime(0, 0).linearRampToValueAtTime(1, .008)
    .setValueAtTime(1, duration - .008).linearRampToValueAtTime(0, duration);
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(from, from + duration)) {
    signal.throwIfAborted();
    const offset = timestamp - from;
    if (offset >= duration || offset + buffer.duration <= 0) continue;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start(Math.max(0, offset), Math.max(0, -offset));
  }
  return context.startRendering();
}

export async function renderReel(clips: Clip[], style: FrameStyle, sound: boolean, signal: AbortSignal,
  onProgress: (progress: number) => void) {
  checkSources(clips.map(c => c.file));
  const { cuts, total } = timeline(clips);
  const ctx = surface(width);
  if (style.position !== 'off' && style.captions.length !== clips.length) {
    throw new Error('Нужен один абзац на каждую сцену. Можно выключить титры.');
  }
  clips.forEach((_, i) => lettering(ctx, style, i));
  if (!await canEncodeVideo('avc', { width, height, bitrate })) {
    throw new Error('В этом браузере нет записи MP4 H.264. Попробуйте обновить браузер.');
  }
  const includeAudio = sound && clips.some(c => c.sound);
  if (includeAudio && !await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: audioRate })) {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    registerAacEncoder();
  }
  signal.throwIfAborted();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const video = new CanvasSource(ctx.canvas, { codec: 'avc', bitrate, keyFrameInterval: 2 });
  const audio = includeAudio ? new AudioBufferSource({ codec: 'aac', bitrate: 128000 }) : null;
  output.addVideoTrack(video, { frameRate: fps });
  if (audio) output.addAudioTrack(audio);
  try {
    await output.start();
    for (const [index, clip] of clips.entries()) {
      signal.throwIfAborted();
      const cut = cuts[index];
      await withVideo(clip.file, async (sink, first, _, input) => {
        const from = first + cut.start / fps;
        if (audio) await audio.add(await sceneAudio(input, from, cut.frames / fps, signal));
        const times = Array.from({ length: cut.frames }, (_, i) => from + i / fps);
        let frame = 0;
        for await (const picture of sink.canvasesAtTimestamps(times)) {
          signal.throwIfAborted();
          if (!picture) throw new Error('Пропущен кадр. Проверьте начало фрагмента.');
          ctx.drawImage(picture.canvas, 0, 0);
          lettering(ctx, style, index);
          await video.add((cut.offset + frame) / fps, 1 / fps, { keyFrame: frame === 0 });
          frame++;
          if (frame % 4 === 0) onProgress(Math.floor((cut.offset + frame) * 99 / total));
        }
        if (frame !== cut.frames) throw new Error('Прерывание видео. Проверьте длину фрагмента.');
      }, clip);
    }
    await output.finalize();
    signal.throwIfAborted();
    if (!output.target.buffer?.byteLength) throw new Error('Не удалось собрать MP4.');
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    ctx.canvas.width = ctx.canvas.height = 0;
  }
}
