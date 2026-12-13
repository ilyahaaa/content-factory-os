import { draftSections } from '../stage/editorial.ts';
import { maxPrivateSource, sourceMime } from './private-media.ts';

export const fps = 24;
export const width = 1080;
export const height = 1920;
export const maxShots = 10;
export const maxFrames = fps * 30;
export const maxShot = fps * 8;

export type Shot = {
  sourceFrames: number;
  start: number;
  frames: number;
  focus: number;
  zoom: number;
};
export type CaptionPosition = 'top' | 'bottom' | 'off';

export function checkSources(files: { name: string; type: string; size: number }[]) {
  if (files.length > maxShots) throw new Error('В ролике может быть до 10 сцен.');
  for (const file of files) {
    if (!sourceMime(file.name, file.type)?.startsWith('video/')) throw new Error('Выберите видео MP4 или MOV.');
    if (file.size < 1 || file.size > maxPrivateSource) throw new Error('Выберите видео до 48 МБ каждое.');
  }
  if (files.reduce((sum, f) => sum + f.size, 0) > 180_000_000) throw new Error('Для одного монтажа выберите до 180 МБ.');
}

export function shotDefaults(seconds: number, w: number, h: number): Shot {
  const sourceFrames = Math.floor(seconds * fps + 1e-5);
  if (!Number.isFinite(seconds) || sourceFrames < fps || seconds > 180 ||
    ![w,h].every(n => Number.isSafeInteger(n) && n >= 64 && n <= 4096) || w * h > 4096 * 2160) {
    throw new Error('Нужно видео от 1 секунды до 3 минут, разрешение до 4K.');
  }
  return { sourceFrames, start: 0, frames: Math.min(3 * fps, sourceFrames), focus: .5, zoom: 1 };
}

export function timeline(shots: readonly Shot[]) {
  if (shots.length < 2 || shots.length > maxShots) throw new Error('Выберите от 2 до 10 сцен.');
  let total = 0;
  const cuts = shots.map(shot => {
    const { sourceFrames, start, frames, focus, zoom } = shot;
    if (![sourceFrames, start, frames].every(Number.isSafeInteger) || start < 0 || frames < fps ||
      frames > maxShot || start + frames > sourceFrames || !(focus >= 0 && focus <= 1 && zoom >= 1 && zoom <= 2)) {
      throw new Error('Проверьте границы и кадрирование каждой сцены.');
    }
    const offset = total;
    total += frames;
    return { offset, start, frames };
  });
  if (total > maxFrames) throw new Error('Сократите монтаж до 30 секунд.');
  return { cuts, total };
}

// Keep captions in script order when the editor swaps footage under them.
export function reelCaptions(body: string) {
  const paragraphs = draftSections(body).filter(s => s !== 'Manual import · Verify sources before approval.');
  return paragraphs.map(p => {
    const explicit = p.match(/^(?:Caption|Титр):[ \t]*([^\r\n]*)/imu);
    return (explicit ? explicit[1] : p).replace(/\s+/gu, ' ').trim();
  });
}

export function captionLines(caption: string, measure: (text: string) => number) {
  const lines: string[] = [];
  let line = '';
  for (const word of caption.split(' ')) {
    const candidate = line ? line + ' ' + word : word;
    if (line && measure(candidate) > 850) {
      lines.push(line);
      line = word;
    } else line = candidate;
    if (measure(line) > 850 || lines.length >= 3) throw new Error('Титр не помещается в три строки. Сократите текст или выключите титры.');
  }
  if (line) lines.push(line);
  return lines;
}

export function cropRect(w: number, h: number, shot: Shot) {
  const scale = Math.min(w / width, h / height) / shot.zoom;
  const cw = Math.round(width * scale);
  const ch = Math.round(height * scale);
  return { left: Math.round((w - cw) * shot.focus), top: Math.round((h - ch) * .5), width: cw, height: ch };
}

export async function verifyReelRelease(url: string, body: string, signal?: AbortSignal) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/plain') ||
    !body.trim() || await response.text() !== body) {
    throw new Error('Версия недоступна. Обновите страницу и проверьте согласование и готовность проекта.');
  }
}
