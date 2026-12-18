'use client';

import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Clapperboard, Clock3, Film, Minus, Play,
  Plus, Square, Trash2, VolumeX } from 'lucide-react';
import { plannedFrames } from '../../lib/production/reel-pack';
import { rememberCut, resumeCut, forgetCut } from '../../lib/production/reel-memory';
import { checkSources, distributeCaption, fps, maxFrames, maxShot, maxShots, reelCaptions, replaceCaption, sceneRanges, shootingList, timeline,
  verifyReelRelease, type CaptionPosition, type Shot } from '../../lib/production/reel';
import type { Clip, FrameStyle } from '../../lib/production/reel-render';

import type { FormState } from './forms';

type Props = {
  memoryKey:string; startOpen?: boolean;
  edit?: { id: string; title: string; action: (state: FormState, form: FormData) => Promise<FormState> };
  revision: number; body: string; language: 'en' | 'ru'; release: string | null };
const seconds = (f: number) => (f / fps).toFixed(2).replace('.', ',');
const explain = (err: unknown) => err instanceof Error && /^[А-ЯЁ]/u.test(err.message)
  ? err.message : 'Не удалось обработать видео. Попробуйте короткий MP4 H.264 без звука.';

// Preserve files across workflow transitions within this publication only.
// Every new revision discards the old render, confirmations and any in-flight work.
export function ReelStudio(props: Props) {
  const cut = useCut(props.memoryKey,props.revision);
  const [initiallyOpen] = useState(!!props.startOpen);
  return <details className="audit reel" open={initiallyOpen}>
    <summary><Clapperboard size={18} aria-hidden /> Смонтировать Reels</summary>
    <Cut key={props.revision + (props.release ? '-release' : '-draft')} {...props} {...cut} />
  </details>;
}

function ShotPreview({ clip, index, style, poster, issue }: {
  clip: Clip; index: number; style: FrameStyle; poster?: string; issue?: string;
}) {
  const display = useRef<HTMLCanvasElement>(null);
  const playback = useRef<AbortController | null>(null);
  const [playing, setPlaying] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error,setError] = useState('');
  useEffect(() => () => playback.current?.abort(), []);
  async function toggle() {
    if (playback.current) {
      playback.current.abort();
      playback.current = null;
      setPlaying(false);
      return;
    }
    const controller = new AbortController();
    playback.current = controller;
    setError(''); setVisible(false); setPlaying(true);
    try {
      const {playScene} = await import('../../lib/production/reel-render');
      if (!controller.signal.aborted && display.current) {
        await playScene(display.current,clip,style,index,controller.signal, () => setVisible(true));
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(explain(e));
    } finally {
      if (playback.current === controller && !controller.signal.aborted) {
        playback.current = null;
        setPlaying(false);
      }
    }
  }

  return <button type="button" className="reel-still" aria-label={playing?'Остановить просмотр':'Посмотреть сцену без звука'}
    onClick={toggle} disabled={!poster} style={{backgroundImage:'url('+(poster || clip.thumb)+')'}}>
    <canvas ref={display} hidden={!playing || !visible} width="360" height="640" />
    {!poster ? <small>{issue || 'Загружаем кадр…'}</small> : error ? <small>{error}</small> :
      <span>{playing ? <Square size={13} fill="currentColor"/> : <Play size={16} fill="currentColor"/>}</span>}
  </button>;
}

const timeCode = (frames: number) => String(Math.floor(frames / (fps*60))).padStart(2,'0') +
  ':' + seconds(frames % (fps*60)).padStart(5,'0');

function useCut(memoryKey:string,revision:number) {
  const [clips, setClips] = useState<Clip[]>([]);
  const [index, select] = useState(0);
  const [board, setBoard] = useState(true);
  const [position, setPosition] = useState<CaptionPosition>('bottom');
  const [sound, setSound] = useState(false);
  const [keep,toggleKeep]=useState(false);
  const [storageMsg,report]=useState('');
  const [loading,setLoading]=useState(true);
  const [openedAt]=useState(revision);
  const thumbnails = useThumbnails(clips);
  useEffect(()=>{
    let active=true;
    async function init() {
      try {
        const saved=await resumeCut(memoryKey,openedAt);
        if(active && saved){
          setClips(saved.clips);setPosition(saved.position);setSound(saved.sound);toggleKeep(true);
        }
      } catch {
        if(active) report('Не удалось восстановить временную копию. Выберите видео заново.');
      } finally { if(active) setLoading(false); }
    }
    void init();
    return ()=>{active=false;};
  },[memoryKey,openedAt]);
  useEffect(()=>{
    if(loading || !keep) return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      report('Сохраняем на устройстве…');
      try {
        if(clips.length) await rememberCut(memoryKey,revision,clips,position,sound,controller.signal);
        else await forgetCut(memoryKey);
        if(!controller.signal.aborted) report(clips.length?'Монтаж сохранён в этой вкладке.':'');
      } catch {
        if(!controller.signal.aborted) report('Копия не обновлена. Оставьте вкладку открытой до скачивания.');
      }
    },180);
    return ()=>{ clearTimeout(timer);controller.abort(); };
  },[loading,keep,clips,position,sound,memoryKey,revision]);
  function setKeep(on:boolean) {
    toggleKeep(on);report('');
    if(!on) void forgetCut(memoryKey).catch(()=>report('Проверьте доступ к хранилищу браузера.'));
  }
  return {clips, setClips, index, select, board, setBoard, position, setPosition, sound, setSound, thumbnails,keep,setKeep,storageMsg,loading};
}

const thumbKey = (c: Clip) => [c.id,c.start,c.focus,c.zoom].join('/');

// Decode trimmed posters one at a time. Discard frames for removed or recropped clips.
function useThumbnails(clips: Clip[]) {
  const cache = useRef(new Map<string,string>());
  const [thumbnails, update] = useState<Record<string,string>>({});
  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      const keep = new Set(clips.map(thumbKey));
      for (const key of cache.current.keys()) if (!keep.has(key)) cache.current.delete(key);
      update(Object.fromEntries(cache.current));
      for (const clip of clips) {
        const key = thumbKey(clip);
        if (!current) return;
        if (cache.current.has(key) || (!clip.start && clip.zoom === 1 && clip.focus === .5)) continue;
        try {
          const {clipThumbnail} = await import('../../lib/production/reel-render');
          const image = await clipThumbnail(clip);
          if (!current) return;
          cache.current.set(key,image);
          update(Object.fromEntries(cache.current));
        } catch { /* The full preview surfaces decoding errors. */ }
      }
    },180);
    return () => {current=false; clearTimeout(timer);};
  }, [clips]);
  return thumbnails;
}

async function disabledEdit(): Promise<FormState> {
  return {error:'Титры можно редактировать только в черновике.'};
}

function Cut({ body, revision, language, release, edit, clips, setClips, index, select, board, setBoard,
  position, setPosition, sound, setSound, thumbnails, keep, setKeep, storageMsg, loading }: Props & ReturnType<typeof useCut>) {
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
  const maxLength = clip ? Math.min(maxShot,clip.sourceFrames-clip.start) : 0;
  const [pendingCaption, writeCaption] = useState<string | null>(null);
  const [submitState, submitCaption, saving] = useActionState(edit?.action ?? disabledEdit, {});
  const heading = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  function openScene(i: number) {
    select(i); fail(''); setBoard(false);
    heading.current?.scrollIntoView({block:'start'});
  }
  useEffect(() => {
    const row = strip.current;
    const active = row?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (!board && active && row) row.scrollLeft = active.offsetLeft - (row.clientWidth-active.offsetWidth)/2;
  }, [index,board,ready]);
  const ranges = sceneRanges(clips);
  const scene = ranges[index];
  const baseCaptions = useMemo(()=>reelCaptions(body),[body]);
  const caption = baseCaptions[index] ?? '';
  const writing = pendingCaption !== null && pendingCaption !== caption;
  const updatedScript = writing ? replaceCaption(body,index,pendingCaption,language) : null;
  const cutKey = clip && [thumbKey(clip),clip.frames,position,index,pendingCaption].join(':');
  const style = useMemo<FrameStyle>(() => ({
    captions: baseCaptions.map((text,i)=>i===index ? pendingCaption ?? text : text),
    position, draft: !release, language,
  }), [position, baseCaptions, pendingCaption, index, release, language]);
  const mismatch = position !== 'off' && clips.length !== style.captions.length;
  // Only a new source frame or crop needs a decode. Typing a caption just repaints the still.
  const rebalance = edit && mismatch && !writing ? distributeCaption(body,clips.length) : null;
  const frameKey = clip && thumbKey(clip);
  const [still, show] = useState<{ key: string; paint?: (style: FrameStyle, scene: number) => string; issue?: string }>();
  const current = useMemo(() => {
    if (!still || still.key !== frameKey) return;
    if (!still.paint) return {issue:still.issue};
    try { return {src:still.paint(style,index)}; }
    catch (e) { return {issue:explain(e)}; }
  }, [still,frameKey,style,index]);

  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready); }, [ready]);
  useEffect(() => {
    if (!clip || ready || busy || board || still?.key === frameKey) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const { poster } = await import('../../lib/production/reel-render');
        const paint = await poster(clip);
        if (active) show({key:frameKey,paint});
      } catch (e) {
        if (active) show({key:frameKey, issue:explain(e)});
      }
    }, 140);
    return () => { active = false; clearTimeout(timer); };
  }, [clip, frameKey, still, busy, ready, board]);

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
      const times=plannedFrames(body);
      const added: Clip[] = [];
      for (const file of files) {
        signal.throwIfAborted();
        const next=await inspectClip(file);
        const length=times[clips.length+added.length];
        if(length) next.frames=Math.min(length,next.sourceFrames);
        added.push(next);
      }
      signal.throwIfAborted();
      invalidate(); check(false); select(clips.length); setBoard(true);
      setClips([...clips, ...added]);
    });
  }

  function render() {
    if (writing) return;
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

  if(loading) return <p role="status">Открываем монтаж…</p>;
  return <div className="reel-body">
    {(!clip || ready) && <p className="stage-hint">9:16 · 1080 × 1920 · до 30 с · {release ? 'Версия ' + revision : 'Проба с пометкой черновика'}</p>}
    {!clips.length && <>
      <div className="shot-plan">
        <h3>Что снять</h3>
        <ol>{shootingList(body).map(({caption,direction},i)=><li key={i}>
          <span>{i+1}</span><div><strong>{caption}</strong>{direction && <p>{direction}</p>}</div>
        </li>)}</ol>
      </div>
      {/^\[Unverified (?:claim|reference)\]/mu.test(body) &&
        <p className="notice">Проверьте факты и ссылки в сценарии. Служебные заметки не входят в титры.</p>}
      <p className="stage-hint">По одному видео на сцену. От 2 до 10 файлов MP4 или MOV, до 48 МБ каждый. Исходники остаются на устройстве. После выбора можно включить восстановление монтажа.</p>
    </>}
    {clip && !ready && <div className="shot-workspace" ref={heading} data-writing={writing}>
      {board ? <>
        <div className="shot-head">
          <h3>Раскадровка</h3>
          <span><Clock3 size={15}/>{seconds(frames)} с</span>
        </div>
        <p className="stage-hint">Выберите сцену, чтобы изменить кадры и титр.</p>
        <div className="shot-board" aria-label="Сцены ролика" role="group">
          {clips.map((item,i)=><button type="button" className="shot-card" key={item.id} disabled={busy}
            onClick={()=>openScene(i)} aria-label={'Сцена '+(i+1)} aria-describedby={'shot-text-'+i}>
            <span className="shot-poster" style={{backgroundImage:'url('+(thumbnails[thumbKey(item)] || item.thumb)+')'}}>
              <span>{String(i+1).padStart(2,'0')}</span>
            </span>
            <span className="shot-description" id={'shot-text-'+i}>
              <span className="shot-clock">{timeCode(ranges[i].start)} — {timeCode(ranges[i].end)}</span>
              <strong>{baseCaptions[i] || 'Без титра'}</strong>
              <span className="shot-length"><Film size={13} />{seconds(item.frames)} с</span>
            </span>
            <ChevronRight className="shot-next" size={18} />
          </button>)}
        </div>
      </> : <>
        <div className="shot-head">
          <button type="button" className="shot-back" disabled={busy || writing} onClick={()=>{setBoard(true);fail('');}}>
            <ChevronLeft size={18}/>Все сцены</button>
          <b>Сцена {index+1} из {clips.length}</b>
        </div>
        <div className="reel-stage shot-view">
          {!busy && <ShotPreview key={cutKey} clip={clip} style={style} index={index} poster={current?.src} issue={current?.issue}/>}
          <div className="reel-time">
            <span>{timeCode(scene.start)} — {timeCode(scene.end)}</span>
            <span><VolumeX size={14} /> Просмотр</span>
          </div>
        </div>
        <div className="reel-strip" aria-label="Порядок сцен" ref={strip}>
          {clips.map((item, i) =>
            <button type="button" key={item.id} disabled={busy || writing} aria-label={'Сцена ' + (i + 1)}
              aria-pressed={i===index} style={{ backgroundImage: 'url(' + (thumbnails[thumbKey(item)] || item.thumb) + ')' }}
              onClick={() => openScene(i)}><span>{i+1}</span></button>)}
        </div>
        {edit && baseCaptions[index] !== undefined && position !== 'off' ?
          <form action={submitCaption} className="shot-caption">
            <label>Титр сцены
              <input type="text" maxLength={300} disabled={busy || saving} value={pendingCaption ?? caption}
                onChange={e=>{invalidate();writeCaption(e.target.value===caption ? null : e.target.value);}} />
            </label>
            {writing && <>
              <input type="hidden" name="operation" value="edit" />
              <input type="hidden" name="publication" value={edit.id} />
              <input type="hidden" name="revision" value={revision} />
              <input type="hidden" name="format" value="Reels storyboard" />
              <input type="hidden" name="title" value={edit.title} />
              <input type="hidden" name="body" value={updatedScript ?? ''} />
              {submitState.error && <p role="alert">{submitState.error}</p>}
              {!updatedScript && <p role="alert">Введите непустой титр и проверьте длину сценария.</p>}
              <div className="shot-buttons">
                <button className="button secondary" type="button" disabled={saving} onClick={()=>writeCaption(null)}>Отмена</button>
                <button className="button primary" disabled={!updatedScript || saving || !!current?.issue}>
                  {saving?'Сохраняем…':'Сохранить титр'}</button>
              </div>
            </>}
          </form> : !edit && <p className="stage-hint">Для изменения титров верните материал в черновик.</p>}
        <fieldset disabled={busy || writing}>
          <div className="shot-trim">
            <span>Длительность<small>Шаг 0,5 с</small></span>
            <button type="button" aria-label="Сократить на полсекунды" disabled={clip.frames<=fps}
              onClick={()=>adjust({frames:Math.max(fps,clip.frames-fps/2)})}><Minus size={17}/></button>
            <strong>{seconds(clip.frames)} с</strong>
            <button type="button" aria-label="Удлинить на полсекунды" disabled={clip.frames>=maxLength}
              onClick={()=>adjust({frames:Math.min(maxLength,clip.frames+fps/2)})}><Plus size={17}/></button>
          </div>
          <details className="shot-detail"><summary>Точная обрезка <span>24 кадра/с</span></summary>
            <label>Начало в исходнике · {seconds(clip.start)} с
              <input type="range" min={0} max={clip.sourceFrames - fps} value={clip.start}
                onChange={e => {const start = Number(e.target.value); adjust({ start, frames: Math.min(clip.frames, clip.sourceFrames - start) });}} /></label>
            <label>Длительность · {seconds(clip.frames)} с
              <input type="range" min={fps} max={maxLength} value={clip.frames}
                onChange={e => adjust({ frames: Number(e.target.value) })} /></label>
          </details>
          <details className="shot-detail"><summary>Кадрирование и титры</summary>
            <label>Масштаб · {clip.zoom.toFixed(2)}×
              <input type="range" min="1" max="2" step=".01" value={clip.zoom} onChange={e => adjust({ zoom: Number(e.target.value) })} /></label>
            <label>Сместить влево или вправо
              <input type="range" min="0" max="1" step=".01" value={clip.focus} onChange={e => adjust({ focus: Number(e.target.value) })} /></label>
            <label>Титры для всего ролика
              <select value={position} onChange={e => {invalidate(); setPosition(e.target.value as CaptionPosition);}}>
                <option value="bottom">Внизу</option><option value="top">Вверху</option><option value="off">Без титров</option>
              </select></label>
          </details>
          <div className="reel-tools">
            <button className="button secondary" type="button" aria-label="Переместить раньше" disabled={!index} onClick={() => move(-1)}><ArrowLeft size={17}/>Раньше</button>
            <button className="button secondary" type="button" aria-label="Переместить позже" disabled={index === clips.length - 1} onClick={() => move(1)}>Позже<ArrowRight size={17}/></button>
            <button className="button secondary" type="button" aria-label="Убрать сцену" onClick={() => move(0)}><Trash2 size={17}/></button>
          </div>
          <p className="stage-hint">Стрелки меняют порядок видео. Титры остаются в порядке сценария.</p>
        </fieldset>
      </>}
    </div>}
    {ready && <div ref={stage} className="reel-stage">
      <video key={ready} controls playsInline src={ready} preload="metadata" aria-label="Готовый монтаж" />
      <div className="reel-time"><span>Предпросмотр MP4</span><span>{seconds(frames)} с</span></div>
    </div>}
    {ready && <>
      <label className="reel-check"><input type="checkbox" checked={reviewed} onChange={e => review(e.target.checked)} />
        Я проверил кадры, звук и титры этого монтажа</label>
      <button type="button" className="button primary" disabled={!reviewed || busy} onClick={download}>
        {release ? 'Скачать MP4' : 'Скачать пробный MP4'}</button>
      <button type="button" className="button secondary" disabled={busy} onClick={invalidate}>Вернуться к монтажу</button>
    </>}
    {storageMsg && <p role="status" className="stage-hint">{storageMsg}</p>}
    {!ready && <fieldset disabled={busy || writing || saving}>
      {clips.length < maxShots && <label className="button secondary reel-files"><Film size={17} />
        {clip ? 'Добавить видео' : 'Выбрать видео'}
        <input aria-label="Выбрать видео для монтажа" type="file" multiple accept="video/mp4,video/quicktime,.mov,.mp4,.m4v"
          onChange={e => {add(Array.from(e.target.files ?? [])); e.target.value = '';}} /></label>}
      {clip && <>
        <label className="reel-check"><input type="checkbox" checked={keep} onChange={e=>setKeep(e.target.checked)}/>
          Восстанавливать монтаж в этой вкладке</label>
        {keep && <p className="stage-hint">Зашифрованная копия на устройстве до 12 часов. Снимите отметку для удаления. После закрытия вкладки или очистки данных выберите видео заново.</p>}
        {hasAudio && <label className="reel-check"><input type="checkbox" checked={sound} onChange={e => setSound(e.target.checked)} />Оставить исходный звук</label>}
        {(!sound || !hasAudio) && <p className="stage-hint">Без звука. Музыку можно добавить в Instagram.</p>}
        {rebalance && edit ? <form action={submitCaption} className="fit-captions">
          <input type="hidden" name="operation" value="edit" />
          <input type="hidden" name="publication" value={edit.id} />
          <input type="hidden" name="revision" value={revision} />
          <input type="hidden" name="format" value="Reels storyboard" />
          <input type="hidden" name="title" value={edit.title} />
          <input type="hidden" name="body" value={rebalance} />
          <p>Один текст на {clips.length} видео. Вот как разделить титры.</p>
          <ol>{reelCaptions(rebalance).map((line,i)=><li key={i}>{line}</li>)}</ol>
          {submitState.error && <p role="alert">{submitState.error}</p>}
          <button type="submit" className="button primary" disabled={saving}>Разложить титры по кадрам</button>
        </form> : mismatch && <p className="notice">Абзацев в сценарии — {style.captions.length}, сцен — {clips.length}. Выровняйте количество или отключите титры в настройках кадрирования.</p>}
        {frames > maxFrames && <p className="notice">Сократите монтаж до 30 секунд.</p>}
        <label className="reel-check"><input type="checkbox" checked={checked} onChange={e => check(e.target.checked)} />
          У меня есть права на эти кадры. Я проверил личные данные.</label>
        {progress === null && <button className="button primary" type="button" onClick={render}
          disabled={!checked || clips.length < 2 || frames > maxFrames || mismatch || !!current?.issue}>
          {release ? 'Собрать MP4' : 'Собрать пробный MP4'}</button>}
        {!release && <p className="stage-hint">Для чистового MP4 нужны согласованный текст, дата и готовность проекта к выпуску.</p>}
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
