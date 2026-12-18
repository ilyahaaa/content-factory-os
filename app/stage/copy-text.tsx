'use client';

import { useState } from 'react';
import { Copy, Download } from 'lucide-react';

export function CopyText({ source, label }: {
  source: { url: string } | { text: string }; label: string;
}) {
  const [message, setMessage] = useState('');
  const [fallback, setFallback] = useState('');
  const [busy, setBusy] = useState(false);

  async function copy() {
    setBusy(true);
    setFallback('');
    setMessage('');
    // Safari requires starting clipboard.write in the tap handler, before awaiting the server.
    const pending = 'url' in source ? fetch(source.url, { cache: 'no-store', redirect: 'error' }).then(response =>
      response.ok && response.headers.get('content-type')?.startsWith('text/plain') ? response.text() : null
    ).catch(() => null) : Promise.resolve(source.text);
    try {
      if ('text' in source) await navigator.clipboard.writeText(source.text);
      else {
        const payload = pending.then(text => {
          if (!text) throw new Error('Unavailable');
          return new Blob([text], { type: 'text/plain' });
        });
        // Some browsers reject writes synchronously or before resolving the promised blob.
        void payload.catch(() => {});
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': payload })]);
      }
      setMessage('Скопировано. Ничего не опубликовано.');
    } catch {
      const text = await pending;
      if (text) {
        setFallback(text);
        setMessage('Коснитесь поля, затем выберите «Скопировать».');
      } else {
        setMessage('Текст недоступен. Обновите страницу и проверьте согласование версии и готовность к запуску в Стратегическом центре.');
      }
    } finally { setBusy(false); }
  }
  return <div className="copy-text">
    <div className="action-row">
      <button type="button" className="button primary" disabled={busy} onClick={copy}>
        <Copy size={16} aria-hidden />{busy ? 'Проверяем…' : label}
      </button>
      {'url' in source && <a className="button secondary" href={source.url} download><Download size={16} aria-hidden />TXT</a>}
    </div>
    <p className="notice" role="status">{message}</p>
    {fallback && <label className="field">Текст для копирования<textarea readOnly rows={5} value={fallback}
      onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()} /></label>}
  </div>;
}
