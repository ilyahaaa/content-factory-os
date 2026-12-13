'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Clapperboard, Film, Trash2 } from 'lucide-react';
import { checkSources, fps, maxFrames, maxShot, maxShots, reelCaptions, timeline,
  verifyReelRelease, type CaptionPosition, type Shot } from '../../lib/production/reel';
import type { Clip, FrameStyle } from '../../lib/production/reel-render';

type Props = { revision: number; body: string; language: 'en' | 'ru'; release: string | null };
const seconds = (f: number) => (f / fps).toFixed(2).replace('.', ',');
const explain = (err: unknown) => err instanceof Error && /^[А-ЯЁ]/u.test(err.message)
  ? err.message : 'Не удалось обработать видео. Попробуйте короткий MP4 H.264 без звука.';

// Preserve files across workflow transitions within this publication only.
// Every new revision discards the old render, confirmations and any in-flight work.
export function ReelStudio(props: Props) {
  const [clips, setClips] = useState<Clip[]>([]);
  return <details className="audit reel">
    <summary><Clapperboard size={18} aria-hidden /> Смонтировать Reels</summary>
    <Cut key={props.revision} {...props} clips={clips} setClips={setClips} />
  </details>;
}

function Cut({ body, revision, language, release, clips, setClips }: Props & {
  clips: Clip[]; setClips: (items: Clip[]) => void;
}) {
  const [index, select] = useState(0);
  const [position, setPosition] = useState<CaptionPosition>('bottom');
  const [sound, setSound] = useState(false);
  const [checked, check] = useState(false);
  const [reviewed, review] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, fail] = useState('');
  const [ready, setReady] = useState('');
  const [busy, setBusy] = useState(false);
  const task = useRef<AbortController | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const clip = clips[index];
  const frames = clips.reduce((n, c) => n + c.frames, 0);
  const hasAudio = clips.some(c => c.sound);
  const style = useMemo<FrameStyle>(() => ({
    captions: reelCaptions(body), position, draft: !release, language,
  }), [position, body, release, language]);
  const mismatch = position !== 'off' && clips.length !== style.captions.length;
  const [still, show] = useState<{ clip: Clip; style: FrameStyle; index: number; src?: string; issue?: string }>();
  const current = still && still.clip === clip && still.style === style && still.index === index ? still : undefined;

  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready); }, [ready]);
  useEffect(() => {
    if (!clip || ready || busy) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const { poster } = await import('../../lib/production/reel-render');
        const src = await poster(clip, style, index);
        if (active) show({ clip, style, index, src });
      } catch (e) {
        if (active) show({ clip, style, index, issue: explain(e) });
      }
    }, 140);
    return () => { active = false; clearTimeout(timer); };
  }, [clip, style, index, busy, ready]);

  function invalidate() {
    setReady(''); review(false); fail('');
  }

  function adjust(changes: Partial<Shot>) {
    invalidate();
    setClips(clips.map((c, i) => i === index ? { ...c, ...changes } : c));
  }

  function move(delta: number) {
    invalidate();
    const next = clips.slice();
    next.splice(index, 1);
    const target = Math.max(0, Math.min(next.length, index + delta));
    if (delta) next.splice(target, 0, clip);
    else check(false);
    setClips(next);
    select(Math.min(target, Math.max(next.length - 1, 0)));
  }

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setBusy(true); fail('');
    const timeout = setTimeout(() => controller.abort('timeout'), 180000);
    try {
      await work(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) fail(explain(err));
    } finally {
      clearTimeout(timeout);
      if (controller.signal.reason === 'timeout') fail('Обработка заняла больше трёх минут. Попробуйте более короткие клипы.');
      task.current = null;
      setBusy(false); setProgress(null);
    }
  }

  function add(files: File[]) {
    if (!files.length) return;
    void run(async signal => {
      checkSources([...clips.map(c => c.file), ...files]);
      const { inspectClip } = await import('../../lib/production/reel-render');
      const added: Clip[] = [];
      for (const file of files) {
        signal.throwIfAborted();
        added.push(await inspectClip(file));
      }
      signal.throwIfAborted();
      invalidate(); check(false); select(clips.length);
      setClips([...clips, ...added]);
    });
  }

  function render() {
    void run(async signal => {
      invalidate();
      timeline(clips);
      setProgress(0);
      if (release) await verifyReelRelease(release, body, signal);
      const { renderReel } = await import('../../lib/production/reel-render');
      const blob = await renderReel(clips, style, sound, signal, setProgress);
      signal.throwIfAborted();
      setReady(URL.createObjectURL(blob));
      stage.current?.scrollIntoView({ block: 'center' });
    });
  }

  function download() {
    void run(async signal => {
      if (release) await verifyReelRelease(release, body, signal);
      signal.throwIfAborted();
      const a = document.createElement('a');
      a.href = ready;
      a.download = 'reel-' + (release ? '' : 'draft-') + 'v' + revision + '.mp4';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
  }

  return <div className="reel-body">
    <p className="stage-hint">9:16 · 1080 × 1920 · до 30 с · {release ? 'Версия ' + revision : 'Проба с пометкой черновика'}</p>
    {!clips.length && <>
      <p>Выберите от 2 до 10 видео. Каждый абзац сценария станет титром одной сцены. Для сценария с указаниями выделите внутри абзаца строку «Титр: …».</p>
      <p className="stage-hint">MP4 или MOV до 48 МБ каждый. Сборка идёт в браузере. Исходники остаются на устройстве. После закрытия страницы видео нужно выбрать заново.</p>
    </>}
    {clip && <div ref={stage} className="reel-stage">
      {ready ? <video key={ready} controls playsInline src={ready} preload="metadata" aria-label="Готовый монтаж" /> :
        <div className="reel-still" role="img" aria-label={'Начало сцены ' + (index + 1)}
          style={{ backgroundImage: 'url(' + (current?.src || clip.thumb) + ')' }}>
          {!current?.src && <small>{current?.issue || (progress !== null ? 'Сборка…' : 'Загружаем кадр…')}</small>}
        </div>}
      <div className="reel-time"><span>{ready ? 'Предпросмотр MP4' : 'Сцена ' + (index + 1) + ' из ' + clips.length}</span>
        <span>{seconds(frames)} с</span></div>
    </div>}
    {ready && <>
      <label className="reel-check"><input type="checkbox" checked={reviewed} onChange={e => review(e.target.checked)} />
        Я проверил кадры, звук и титры этого монтажа</label>
      <button type="button" className="button primary" disabled={!reviewed || busy} onClick={download}>
        {release ? 'Скачать MP4' : 'Скачать пробный MP4'}</button>
      <button type="button" className="button secondary" disabled={busy} onClick={invalidate}>Вернуться к монтажу</button>
    </>}
    {!ready && <fieldset disabled={busy}>
      {clip && <>
        <div className="reel-strip" aria-label="Порядок сцен">{clips.map((item, i) =>
          <button type="button" key={item.id} aria-label={'Сцена ' + (i + 1)} aria-pressed={i === index}
            style={{ backgroundImage: 'url(' + item.thumb + ')' }} onClick={() => {select(i); fail('');}}>
            <span>{i + 1}</span></button>)}</div>
        <div className="reel-tools">
          <button className="button secondary" type="button" aria-label="Переместить раньше" disabled={!index} onClick={() => move(-1)}><ArrowLeft size={18} /></button>
          <button className="button secondary" type="button" aria-label="Переместить позже" disabled={index === clips.length - 1} onClick={() => move(1)}><ArrowRight size={18} /></button>
          <button className="button secondary" type="button" aria-label="Убрать сцену" onClick={() => move(0)}><Trash2 size={17} /></button>
        </div>
        <label>Начало · {seconds(clip.start)} с
          <input type="range" min={0} max={clip.sourceFrames - fps} value={clip.start}
            onChange={e => {const start = Number(e.target.value); adjust({ start, frames: Math.min(clip.frames, clip.sourceFrames - start) });}} /></label>
        <label>Длительность · {seconds(clip.frames)} с
          <input type="range" min={fps} max={Math.min(maxShot, clip.sourceFrames - clip.start)} value={clip.frames}
            onChange={e => adjust({ frames: Number(e.target.value) })} /></label>
        <details><summary>Кадрирование и титры</summary>
          <label>Масштаб · {clip.zoom.toFixed(2)}×
            <input type="range" min="1" max="2" step=".01" value={clip.zoom} onChange={e => adjust({ zoom: Number(e.target.value) })} /></label>
          <label>Сместить влево или вправо
            <input type="range" min="0" max="1" step=".01" value={clip.focus} onChange={e => adjust({ focus: Number(e.target.value) })} /></label>
          <label>Титры для всего ролика
            <select value={position} onChange={e => {invalidate(); setPosition(e.target.value as CaptionPosition);}}>
              <option value="bottom">Внизу</option><option value="top">Вверху</option><option value="off">Без титров</option>
            </select></label>
          <p className="stage-hint">Текст следует порядку абзацев. Кнопки со стрелками меняют видеоряд.</p>
        </details>
      </>}
      {clips.length < maxShots && <label className="button secondary reel-files"><Film size={17} />
        {clip ? 'Добавить видео' : 'Выбрать видео'}
        <input aria-label="Выбрать видео для монтажа" type="file" multiple accept="video/mp4,video/quicktime,.mov,.mp4,.m4v"
          onChange={e => {add(Array.from(e.target.files ?? [])); e.target.value = '';}} /></label>}
      {clip && <>
        {hasAudio && <label className="reel-check"><input type="checkbox" checked={sound} onChange={e => setSound(e.target.checked)} />Оставить исходный звук</label>}
        {(!sound || !hasAudio) && <p className="stage-hint">Без звука. Музыку можно добавить в Instagram.</p>}
        {mismatch && <p className="notice">Абзацев в сценарии — {style.captions.length}, сцен — {clips.length}. Выровняйте количество или отключите титры в настройках кадрирования.</p>}
        {frames > maxFrames && <p className="notice">Сократите монтаж до 30 секунд.</p>}
        <label className="reel-check"><input type="checkbox" checked={checked} onChange={e => check(e.target.checked)} />
          У меня есть права на эти кадры. Я проверил личные данные.</label>
        {progress === null && <button className="button primary" type="button" onClick={render}
          disabled={!checked || clips.length < 2 || frames > maxFrames || mismatch || !!current?.issue}>
          {release ? 'Собрать MP4' : 'Собрать пробный MP4'}</button>}
        {!release && <p className="stage-hint">Чистая версия доступна после согласования текста и выбора даты в календаре.</p>}
      </>}
    </fieldset>}
    {busy && <div role="status">{progress === null ? 'Проверяем…' : <>Собираем ролик · {progress}%<progress max={100} value={progress} /></>}
      <button type="button" className="button secondary" onClick={() => task.current?.abort()}>Отменить</button></div>}
    {error && <p className="notice error" role="alert">{error}</p>}
    <details className="reel-license"><summary>Формат и лицензии</summary>
      <p>MP4 · H.264 · 24 кадра/с. Нужна поддержка WebCodecs. На время сборки оставьте вкладку открытой.</p>
      <p><a href="https://www.npmjs.com/package/mediabunny/v/1.66.7">Mediabunny</a> и <a href="https://www.npmjs.com/package/@mediabunny/aac-encoder/v/1.66.7">AAC Encoder</a> (MPL 2.0).
        Для звука может использоваться <a href="https://github.com/FFmpeg/FFmpeg/tree/60a2818f76dcd1fee3155b1791304af104a0fc1b">FFmpeg</a> (<a href="https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html">LGPL 2.1+</a>).</p>
    </details>
  </div>;
}
