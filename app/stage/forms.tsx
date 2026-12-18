'use client';

import { useActionState, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Clapperboard } from 'lucide-react';
import { experimentReel } from '../../lib/stage/project-template';
import { useFormStatus } from 'react-dom';
import type { ProjectStrategy, ServerPublication } from '../../lib/stage/database';
import { CopyText } from './copy-text';
import { type adaptationSource, draftSections, enrichPrompt, formatNames } from '../../lib/stage/editorial';
import { formats, type Action } from '../workflow';

export type FormState = { error?: string; recover?: string; singleOnly?: boolean; message?: string; values?: Record<string, string> };
type ActionHandler = (state: FormState, form: FormData) => Promise<FormState>;

export function StageForm({ action, children }: { action: ActionHandler; children: (values: Record<string, string>) => ReactNode }) {
  const [state, submit] = useActionState(action, {});
  return <form action={submit} className="stage-form">
    {state.error && <p className="stage-error" role="alert">{state.error}</p>}
    {state.message && <p className="notice" role="status">{state.message}</p>}
    {state.recover ? <>
      {state.values?.body && <label className="field">Текст для восстановления<textarea readOnly rows={5} value={state.values.body} /></label>}
      <Link href={state.recover} className="button secondary" prefetch={false}>Продолжить в проекте</Link>
    </> : children(state.values ?? {})}
  </form>;
}

export function Submit({ children, secondary = false, operation }: { children: ReactNode; secondary?: boolean; operation?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" name={operation ? 'operation' : undefined} value={operation}
    className={`button ${secondary ? 'secondary' : 'primary'}`} disabled={pending}>{children}</button>;
}

export function FormatField({ value, exclude, onChange }: { value?: string; exclude?: string; onChange?: (format: string) => void }) {
  return <label className="field">Формат
    <select aria-label="Формат" name="format" value={onChange ? value : undefined} defaultValue={onChange ? undefined : value}
      onChange={onChange ? event => onChange(event.target.value) : undefined}>
      {(Object.keys(formats) as ServerPublication['format'][]).filter(key => key !== exclude).map(key =>
        <option key={key} value={key}>{formatNames[key]}</option>)}
    </select>
  </label>;
}

export function SignInForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Электронная почта<input type="email" name="email" autoComplete="username" required maxLength={320} /></label>
    <label className="field">Пароль<input type="password" name="password" autoComplete="current-password" required maxLength={1024} /></label>
    <Submit>Войти</Submit>
  </>}</StageForm>;
}

export function SignOutForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <Submit secondary>Выйти</Submit>}</StageForm>;
}

export function ProjectForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{values => <>
    <label className="field">Название проекта<input name="name" required maxLength={100} defaultValue={values.name} /></label>
    <label className="field">Аудитория<textarea name="audience" rows={3} required maxLength={1000} defaultValue={values.audience} /></label>
    <label className="field">Голос бренда<textarea name="voice" rows={3} required maxLength={1000} defaultValue={values.voice} /></label>
    <Submit>Создать проект</Submit>
  </>}</StageForm>;
}

const workflowLabels: Record<Action, string> = {
  start: 'Начать черновик', submit: 'Отправить на согласование', approve: 'Согласовать текст', reject: 'Отклонить с комментарием',
  revise: 'Вернуть в черновик', schedule: 'Запланировать', publish: 'Отметить ручную публикацию',
};

type Revision = { id: string; revision: number };

function RevisionFields({ item }: { item: Revision }) {
  return <>
    <input type="hidden" name="publication" value={item.id} />
    <input type="hidden" name="revision" value={item.revision} />
  </>;
}

export function CreatePublicationForm({ action, source }: { action: ActionHandler; source?: ServerPublication }) {
  return <StageForm action={action}>{values => <>
    <input type="hidden" name="operation" value="create" />
    <label className="field">Заголовок<input name="title" required maxLength={160} defaultValue={values.title ?? source?.title} /></label>
    <FormatField value={values.format} exclude={source?.format} />
    {source ? <>
      <input type="hidden" name="initialStatus" value="draft" />
      <input type="hidden" name="source" value={source.id} />
      <input type="hidden" name="fromRevision" value={source.revision} />
    </> : <label className="field">Начальный статус<select aria-label="Начальный статус" name="initialStatus" defaultValue={values.initialStatus ?? 'draft'}>
      <option value="draft">Черновик</option><option value="idea">Идея</option>
    </select></label>}
    <Submit>{source ? 'Создать отдельный черновик' : 'Создать материал'}</Submit>
  </>}</StageForm>;
}

export function EditPublicationForm({ action, item }: { action: ActionHandler; item: ServerPublication }) {
  const [body, setBody] = useState(item.body);
  const [title, setTitle] = useState(item.title);
  const [format, setFormat] = useState<string>(item.format);
  const [opening, setOpening] = useState('');
  const [ending, setEnding] = useState('');
  const dirty = body !== item.body || title !== item.title || format !== item.format;
  const sections = draftSections(body);
  const carousel = format === 'Carousel';
  const reel = format === 'Reels storyboard';
  const withOpening = [opening.trim(), body].filter(Boolean).join('\n\n');
  const withEnding = [body, ending.trim()].filter(Boolean).join('\n\n');

  return <div className="draft-composer" data-dirty={dirty}>
    <StageForm action={action}>{() => <>
      <input type="hidden" name="operation" value="edit" />
      <RevisionFields item={item} />
      <label className="field">Заголовок<input name="title" required maxLength={160} value={title} onChange={e => setTitle(e.target.value)} /></label>
      <FormatField value={format} onChange={setFormat} />
      <label className="field">Текст<textarea name="body" rows={7} maxLength={20000} value={body}
        onChange={e => setBody(e.target.value)} placeholder="С чего начнётся история?" /></label>
      <p className="stage-hint">{[...body].length} зн.{(reel || carousel) && ' · Разделяйте ' + (reel ? 'сцены' : 'слайды') + ' пустой строкой.'}</p>
      <details className="audit">
        <summary>{carousel ? 'Проверить первые два слайда' : reel ? 'Первые три секунды и финал' : 'Начало и финал'}</summary>
        <div className="opening-preview">
          {Array.from({ length: carousel ? 2 : 1 }, (_, index) => <div key={index}>
            <small>{carousel ? 'Слайд ' + (index + 1) : reel ? 'Первый кадр' : 'Первый абзац'}</small>
            <p>{sections[index] || (index ? 'Добавьте конкретный пример, понятный без обложки.' : 'Пока нет текста.')}</p>
          </div>)}
        </div>
        <label className="field">Новое начало<textarea value={opening} onChange={e => setOpening(e.target.value)}
          rows={2} placeholder="Вопрос, контраст или личная деталь" maxLength={500} /></label>
        <button type="button" className="button secondary" disabled={!opening.trim() || withOpening.length > 20000}
          onClick={() => {setBody(withOpening); setOpening('');}}>Вставить перед текстом</button>
        <label className="field">Финальная фраза<textarea value={ending} onChange={e => setEnding(e.target.value)}
          rows={2} placeholder="Что читатель сможет ответить или сделать?" maxLength={500} /></label>
        <button type="button" className="button secondary" disabled={!ending.trim() || withEnding.length > 20000}
          onClick={() => {setBody(withEnding); setEnding('');}}>Добавить в конец</button>
        {reel && <p className="stage-hint">Послушайте первые три секунды вслух. Для речи попробуйте тихий инструментальный трек из доступной библиотеки Instagram.</p>}
      </details>
      <Submit>Сохранить текст</Submit>
      {dirty && <p className="notice" role="status">Есть изменения. Сохраните их перед следующим шагом.</p>}
    </>}</StageForm>
  </div>;
}

export function WorkflowForm({ action, item, operations }: { action: ActionHandler; item: Revision; operations: Action[] }) {
  const rejection = operations.includes('reject');
  const scheduling = operations.includes('schedule');
  const other = operations.filter(operation => operation !== 'reject' && operation !== 'schedule');

  return <div className="stage-workflow">
    {other.length > 0 && <StageForm action={action}>{() => <>
      <RevisionFields item={item} />
      {other.includes('publish') && <p className="stage-hint">Отметьте публикацию после размещения материала вручную.</p>}
      <div className="action-row">{other.map(operation => <Submit key={operation} operation={operation}
        secondary={operation === 'revise' || operation === 'publish'}>{workflowLabels[operation]}</Submit>)}</div>
    </>}</StageForm>}
    {rejection && <StageForm action={action}>{values => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="reject" />
      <label className="field">Причина отклонения<textarea name="note" rows={3} required maxLength={2000} defaultValue={values.note} /></label>
      <Submit secondary>{workflowLabels.reject}</Submit>
    </>}</StageForm>}
    {scheduling && <StageForm action={action}>{values => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="schedule" />
      <label className="field">Дата публикации<input type="date" name="date" required defaultValue={values.date} /></label>
      <Submit>{workflowLabels.schedule}</Submit>
    </>}</StageForm>}
  </div>;
}

export function DeletePublicationForm({ action, item }: { action: ActionHandler; item: Revision }) {
  return <details className="audit">
    <summary>Удалить идею или черновик</summary>
    <p>Материал исчезнет из списка. История действий сохранится.</p>
    <StageForm action={action}>{() => <>
      <RevisionFields item={item} />
      <input type="hidden" name="operation" value="delete" />
      <Submit secondary>Подтвердить удаление</Submit>
    </>}</StageForm>
  </details>;
}

export function ManualDraftForm({ action, prompt, adaptation }: {
  action: ActionHandler; prompt: string; adaptation?: ReturnType<typeof adaptationSource> | null;
}) {
  const [note, setNote] = useState('');
  const prepared = enrichPrompt(prompt, note, adaptation ?? undefined);
  return <details className="audit" open={adaptation !== undefined}>
    <summary>Подготовить через ChatGPT</summary>
    {adaptation && <p>Основа — {formatNames[adaptation.format]}, версия {adaptation.revision}. Скопируйте запрос сейчас. После сохранения черновик редактируется отдельно.</p>}
    {adaptation === null && <p role="alert">Исходная версия недоступна или изменилась. В запросе её нет.</p>}
    <label className="field">Что зацепило в чужом материале
      <textarea rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)}
        placeholder="Например, вторым кадром автор показывает результат. Только для этого запроса." />
    </label>
    <p className="stage-hint">Проверьте факты и личные данные. Передайте запрос в ChatGPT вручную. Импорт заменит текст черновика новой версией.</p>
    <label className="field">Запрос<textarea aria-label="Запрос" readOnly value={prepared} rows={6} /></label>
    <CopyText source={{ text: prepared }} label="Скопировать запрос" key={note} />
    <StageForm action={action}>{() => <>
      <label className="field">Ответ ChatGPT в JSON<textarea name="manual" required maxLength={30000} rows={5} /></label>
      <Submit secondary>Импортировать версию</Submit>
    </>}</StageForm>
  </details>;
}

export function StrategyForm({ action, strategy }: { action: ActionHandler; strategy: ProjectStrategy }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Аудитория<textarea name="audience" rows={2} required maxLength={1000} defaultValue={strategy.audience} /></label>
    <label className="field">Голос бренда<textarea name="voice" rows={2} required maxLength={1000} defaultValue={strategy.voice} /></label>
    <label className="field">Как начинать посты<input name="hook" maxLength={250} defaultValue={strategy.hook} /></label>
    <label className="field">Что предложить читателю<input name="cta" maxLength={250} defaultValue={strategy.cta} /></label>
    <label className="field">Как проверять данные<textarea name="evidence" rows={2}
      maxLength={500} defaultValue={strategy.evidence_notes} /></label>
    <label className="field">Проверенный источник<input name="source" type="url" maxLength={500}
      defaultValue={strategy.reviewed_source_url} /></label>
    <label><input name="sourceReviewed" type="checkbox" /> Ссылка проверена, её можно показывать</label>
    <label className="field">Язык материала<select name="language" defaultValue={strategy.editorial_profile.language}>
      <option value="en">English</option><option value="ru">Русский</option>
    </select></label>
    <label className="field">Палитра бренда<select name="theme" defaultValue={strategy.editorial_profile.theme}>
      <option value="midnight">Midnight</option><option value="paper">Paper</option><option value="cobalt">Cobalt</option>
    </select></label>
    <fieldset><legend>Платформы</legend>
      {(['threads', 'instagram'] as const).map(platform => <label key={platform}>
        <input type="checkbox" name="platforms" value={platform} defaultChecked={strategy.editorial_profile.platforms.includes(platform)} />
        {platform}
      </label>)}
    </fieldset>
    <label className="field">Тематика<input name="topic" maxLength={250} defaultValue={strategy.editorial_profile.topic} /></label>
    <label className="field">Рубрики<textarea name="pillars" rows={2} maxLength={1500} defaultValue={strategy.editorial_profile.pillars} /></label>
    <label className="field">Варианты монетизации<textarea name="monetization" rows={2}
      maxLength={1000} defaultValue={strategy.editorial_profile.monetization} /></label>
    <Submit secondary>Сохранить стратегию</Submit>
  </>}</StageForm>;
}

export function EditorialIntentForm({ action, day }: { action: ActionHandler; day?: string | null }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Дата в редакционном плане<input type="date" name="plannedDate" defaultValue={day ?? ''} /></label>
    <Submit secondary>Сохранить дату</Submit>
  </>}</StageForm>;
}

export function ExperimentForm({action}: {action: ActionHandler}) {
  return <section className="launch-project">
    <span>Быстрый старт · Русский</span>
    <h2>Первый ролик</h2>
    <p>Отдельный проект со сценарием из пяти кадров. Измените титры и соберите видео на телефоне.</p>
    <details><summary>{experimentReel.title}</summary>
      <p className="launch-example">{experimentReel.body}</p>
    </details>
    <StageForm action={action}>{values=><>
      <label className="field">Название проекта<input name="name" placeholder="Например, Мой эксперимент" required maxLength={100}
        defaultValue={values.name}/></label>
      <Submit>Создать проект и открыть монтаж</Submit>
    </>}</StageForm>
    <small>Пример можно отредактировать. Публикация вручную.</small>
  </section>;
}

export function QuickReelForm({action, language}: {action: ActionHandler; language:'en'|'ru'}) {
  const [lines,setLines] = useState('');
  const count = lines.split('\n').filter(line=>line.trim()).length;
  return <details className="new-draft quick-reel">
    <summary><Clapperboard size={18} aria-hidden />Новый Reels</summary>
    <StageForm action={action}>{values=><>
      <label className="field">Название ролика<input name="title" required maxLength={160} defaultValue={values.title} /></label>
      <label className="field">Титры · по одной сцене на строку
        <textarea name="captions" value={lines} rows={5} maxLength={20000} required onChange={event=>setLines(event.target.value)}
          placeholder={language==='ru'?'Зашёл за кофе.\nУвидел цену.\nПолюбил чай.':'Went out for coffee.\nChecked the price.\nDiscovered tea.'}/>
      </label>
      <p className="stage-hint">Сцен — {count}. Нужно от 2 до 10, до 42 символов в каждой. Видео выберете на следующем шаге.</p>
      <Submit>Сохранить и открыть монтаж</Submit>
    </>}</StageForm>
  </details>;
}

export function ProjectTemplateForm({ action }: { action: ActionHandler }) {
  return <details className="audit">
    <summary>Импортировать шаблон проекта</summary>
    <p>Вставьте JSON с названием и редакционными настройками проекта.</p>
    <StageForm action={action}>{() => <>
      <label className="field">Шаблон в JSON<textarea name="template" rows={5} maxLength={16000} required /></label>
      <Submit secondary>Импортировать проект</Submit>
    </>}</StageForm>
  </details>;
}

export function MetricsImportForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Данные за день в JSON<textarea name="metrics" maxLength={1024} rows={4} required
      placeholder='{"date":"2026-01-01","views":125,"reactions":12,"comments":2,"shares":1,"reach":100,"saves":2,"clicks":3,"follows":1}' /></label>
    <Submit secondary>Добавить показатели</Submit>
  </>}</StageForm>;
}

export function MockPublicationForm({ action }: { action: ActionHandler }) {
  return <StageForm action={action}>{() => <Submit secondary>Симулировать публикацию</Submit>}</StageForm>;
}
