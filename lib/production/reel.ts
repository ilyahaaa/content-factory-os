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

// Display cumulative positions even while a cut is too short or too long for export.
export function sceneRanges(shots: readonly Pick<Shot, 'frames'>[]) {
  let end = 0;
  return shots.map(({ frames }) => {
    const start = end;
    end += frames;
    return { start, end };
  });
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
function isShot(part: string) {
  return part !== 'Manual import · Verify sources before approval.' &&
    !/^\[Unverified (?:claim|reference)\]/u.test(part);
}

export function shootingList(body: string) {
  return draftSections(body).filter(isShot).map(p => {
    const explicit = p.match(/^(?:Caption|Титр):[ \t]*([^\r\n]*)/imu);
    return {
      caption: (explicit ? explicit[1] : p).replace(/\s+/gu, ' ').trim(),
      direction: explicit ? p.replace(explicit[0], '').trim() : '',
    };
  });
}

export function reelCaptions(body: string) {
  return shootingList(body).map(shot => shot.caption);
}

export function quickReel(title: unknown, text: unknown) {
  if (typeof title !== 'string' || !title.trim() || title.length > 160 || title.includes('\0')) {
    throw new Error('Добавьте короткий заголовок.');
  }
  if (typeof text !== 'string' || text.length > 20000 || text.includes('\0')) throw new Error('Проверьте текст сцен.');
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > maxShots) throw new Error('Введите от 2 до 10 титров, каждый с новой строки.');
  if (lines.some(s => [...s].length > 42 || !isShot(s) || /^(?:Caption|Титр):/iu.test(s))) {
    throw new Error('Для каждой сцены нужен сам титр до 42 символов, без служебных пометок.');
  }
  return {title: title.trim(), body: lines.join('\n\n')};
}

// Keep direction lines, manual-import warnings, blank lines and other scenes intact.
export function replaceCaption(body: string, scene: number, value: string, language: 'en' | 'ru') {
  const caption = value.trim();
  if (!caption || /[\r\n]/u.test(value) || !Number.isInteger(scene) || scene < 0) return null;
  let index = 0;
  let replaced = false;
  const updated = body.split(/(\r?\n\s*\r?\n)/u).map((part, i) => {
    if (i % 2 || !part.trim() || !isShot(part.trim())) return part;
    if (index++ !== scene) return part;
    replaced = true;
    const prefix = /^(\s*(?:Caption|Титр):[ \t]*)[^\r\n]*/imu;
    if (prefix.test(part)) return part.replace(prefix, (_, label: string) => label + caption);
    if (!/[\r\n]/u.test(part)) return caption;
    const label = language === 'ru' ? 'Титр: ' : 'Caption: ';
    return part + (part.includes('\r\n') ? '\r\n' : '\n') + label + caption;
  }).join('');
  if (!replaced || updated.length > 20000 || reelCaptions(updated)[scene] !== caption.replace(/\s+/gu,' ')) return null;
  return updated;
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

// Preserve every word. Only adapt a single plain-text draft, never shot directions,
// imported warnings, approved copy or an already structured script.
export function distributeCaption(body:string, count:number) {
  const text=body.trim();
  if(!Number.isInteger(count) || count<2 || count>maxShots || !text || /[\r\n]/u.test(text) ||
     !isShot(text) || /^(?:Caption|Титр):/iu.test(text) || text.length>count*85) return null;
  const words=text.split(/\s+/u);
  if(words.length<count) return null;
  const lines:string[]=[];
  for(let n=count;n>1;n--){
    const aim=words.join(' ').length/n;
    let best=0,score=Infinity;
    for(let i=1;i<=words.length-n+1;i++){
      const left=words.slice(0,i).join(' ');
      if([...left].length>42) break;
      if(/^[—–,.:;!?]$/u.test(words[i])) continue;
      const penalty=Math.abs(left.length-aim)+(/[.!?,:;»—–]$/u.test(left)?0:5);
      if(penalty<score){score=penalty;best=i;}
    }
    if(!best) return null;
    lines.push(words.splice(0,best).join(' '));
  }
  lines.push(words.join(' '));
  try {return quickReel('Reels',lines.join('\n')).body;} catch {return null;}
}
