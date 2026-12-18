import { createElement as h } from 'react';
import { ImageResponse } from 'next/og.js';

const maxSlides = 40;
const lineWidth = 24;
const bodyLines = 9;
// Use only characters covered by the bundled Geist font. Missing glyphs could trigger network font fallback.
const supportedCopy = /^[\u0020-\u007e\u00a0-\u00ac\u00ae-\u00ff\u0400-\u045f\u2013-\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u20bd\u2116\t\r\n]*$/u;

function wrap(text: string) {
  return text.trim().split(/\n+/u).flatMap(paragraph => {
    const lines: string[] = [];
    let line = '';
    for (const word of paragraph.trim().split(/\s+/u)) {
      const symbols = Array.from(word);
      if (symbols.length > lineWidth) {
        if (line) lines.push(line);
        for (let index = 0; index < symbols.length; index += lineWidth) {
          lines.push(symbols.slice(index, index + lineWidth).join(''));
        }
        line = '';
      } else {
        const combined = line ? line + ' ' + word : word;
        if (Array.from(combined).length > lineWidth) {
          lines.push(line);
          line = word;
        } else line = combined;
      }
    }
    if (line) lines.push(line);
    return lines;
  });
}

export function carouselSlides(title: string, body: string) {
  if (!supportedCopy.test(title) || !supportedCopy.test(body)) return null;
  const cover = wrap(title);
  const lines = wrap(body);
  const pages = Math.ceil(lines.length / bodyLines);
  if (!cover.length || cover.length > 8 || pages >= maxSlides) return null;
  return [cover, ...Array.from({ length: pages }, (_, index) => lines.slice(index * bodyLines, (index + 1) * bodyLines))];
}

const palettes = {
  midnight: { background: '#101c29', foreground: '#f7f6ee', accent: '#9ae8c0' },
  paper: { background: '#f8efe1', foreground: '#28231e', accent: '#884222' },
  cobalt: { background: '#172d76', foreground: '#ffffff', accent: '#ffdc7a' },
} as const;
export const visualThemes = ['midnight', 'paper', 'cobalt'] as const;
export type VisualTheme = typeof visualThemes[number];
export type VisualSize = 'square' | 'portrait' | 'story';
export type VisualOptions = { size?: VisualSize; theme?: VisualTheme; preview?: boolean };

export function visualOptions(size: string | null, theme: string | null, preview: string | null): VisualOptions | null {
  if (size !== null && size !== 'square' && size !== 'portrait' && size !== 'story') return null;
  const palette = visualThemes.find(name => name === theme);
  if ((theme !== null && !palette) || (preview !== null && preview !== '1')) return null;
  return { size: size ?? undefined, theme: palette, preview: preview === '1' };
}

export function carouselPng(slides: string[][], index: number, options: VisualOptions = {}) {
  const slide = slides[index];
  const size = options.size ?? (index === 0 ? 'square' : 'portrait');
  if (!slide || (size === 'story' && index !== 0)) return null;
  const height = size === 'portrait' ? 1350 : size === 'story' ? 1920 : 1080;
  const palette = palettes[options.theme ?? 'midnight'];
  return new ImageResponse(h('div', {
    style: {
      display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
      width: '100%', height: '100%', padding: '88px', backgroundColor: palette.background, color: palette.foreground,
    },
  }, [
    h('div', { key: 'label', style: { color: palette.accent, fontSize: 30 } }, index === 0 ? 'Cover' : 'Carousel'),
    h('div', { key: 'copy', style: { display: 'flex', flexDirection: 'column', fontSize: 33, lineHeight: 1.35 } },
      slide.map((line, lineIndex) => h('div', { key: lineIndex, style: { whiteSpace: 'pre' } }, line))),
    h('div', { key: 'page', style: { color: palette.accent, fontSize: 26 } }, `${index + 1} / ${slides.length}`),
  ]), {
    width: 1080, height,
    headers: {
      'content-disposition': `${options.preview ? 'inline' : 'attachment'}; filename="carousel-${index + 1}-${size}.png"`,
      'cache-control': 'private, no-store',
    },
  });
}

export function carouselPath(scope: { tenant: string; project: string }, id: string, revision: number, index: number, options: VisualOptions = {}) {
  const query = new URLSearchParams({
    ...scope, publication: id, revision: String(revision), slide: String(index),
  });
  if (options.preview) query.set('preview', '1');
  if (options.theme) query.set('theme', options.theme);
  if (options.size) query.set('size', options.size);
  return '/stage/carousel?' + query;
}
