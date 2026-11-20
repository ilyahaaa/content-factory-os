'use client';

import { useState } from 'react';
import { Check, FileText } from 'lucide-react';
import { availableActions, canEdit, channelFor, formats, statusLabels, type Action, type AuditEvent, type Command, type Copy, type Publication } from './workflow';

const labels: Record<Action, string> = {
  start: 'Start draft', submit: 'Request review', approve: 'Approve copy', reject: 'Reject with note',
  revise: 'Return to draft', schedule: 'Schedule', publish: 'Mark published in demo',
};
const auditLabels = { start: 'Draft started', submit: 'Review requested', approve: 'Copy approved',
  reject: 'Rejected', revise: 'Returned to draft', schedule: 'Scheduled', publish: 'Marked published in demo',
  create: 'Created', edit: 'Copy saved', delete: 'Deleted',
};

export function AuditHistory({ audit }: { audit: AuditEvent[] }) {
  if (!audit.length) return null;
  return <details className="audit">
    <summary>Audit history ({audit.length})</summary>
    <ol>{audit.toReversed().map((event, index) => <li key={index}>
      <strong>{auditLabels[event.action]}</strong> · {event.title} · <time dateTime={event.at}>{event.at}</time>
      {event.note && <p>{event.note}</p>}
    </li>)}</ol>
  </details>;
}

function Preview({ copy }: { copy: Copy }) {
  const entries = copy.body.split(/\n\s*\n/).map(entry => entry.trim()).filter(Boolean);
  const structured = copy.format === 'Carousel' || copy.format === 'Reels storyboard';
  const label = copy.format === 'Carousel' ? 'Slide' : 'Scene';
  const heading = copy.format === 'Carousel' ? 'Instagram carousel copy' : copy.format === 'Reels storyboard' ? 'Reels script and storyboard' : copy.format;
  return <section className="copy-preview" aria-labelledby="preview-heading">
    <h3 id="preview-heading">{heading} preview</h3>
    <strong>{copy.title}</strong>
    {!copy.body.trim() ? <p>Draft copy will appear here.</p> : structured ?
      <ol>{entries.map((entry, index) => <li key={index}><strong>{label} {index + 1}</strong><div>{entry}</div></li>)}</ol> :
      <p>{copy.body}</p>}
  </section>;
}

export default function Editor({ item, audit, run }: {
  item: Publication;
  audit: AuditEvent[];
  run: (command: Command, message: string) => boolean;
}) {
  const [changes, setChanges] = useState<Partial<Copy>>({});
  const [note, setNote] = useState('');
  const [date, setDate] = useState(item.date);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const copy = { ...item, ...changes };
  const dirty = (['title', 'body', 'format'] as const).some(key => copy[key] !== item[key]);
  const editable = canEdit(item);
  const history = audit.filter(event => event.publicationId === item.id);
  const rejection = history.findLast(event => event.action === 'reject');

  function transition(action: Action) {
    run({ type: 'transition', id: item.id, action, note, date }, auditLabels[action] + '.');
  }

  return <>
    <div className="editor-heading"><span className="metric-icon purple"><FileText size={20} /></span>
      <div><h2>Publication editor</h2><small>{channelFor(copy.format) ?? item.channel} · {statusLabels[item.status]}</small></div>
    </div>
    {rejection && <p className="rejection"><strong>Latest rejection note</strong><br />{rejection.note}</p>}
    {editable && <form onSubmit={event => {
      event.preventDefault();
      if (run({ type: 'edit', id: item.id, copy }, 'Publication saved.')) setChanges({});
    }}>
      <label className="field">Title<input required value={copy.title} onChange={event => setChanges({ ...changes, title: event.target.value })} /></label>
      <div className="field"><label htmlFor="publication-format">Format</label><select id="publication-format" value={copy.format} onChange={event => setChanges({ ...changes, format: event.target.value })}>
        {!channelFor(item.format) && <option>{item.format}</option>}
        {Object.keys(formats).map(format => <option key={format}>{format}</option>)}
      </select></div>
      <div className="field"><label htmlFor="publication-copy">Draft</label><textarea id="publication-copy" rows={8} value={copy.body} onChange={event => setChanges({ ...changes, body: event.target.value })}
        aria-describedby={copy.format === 'Carousel' || copy.format === 'Reels storyboard' ? 'copy-help' : undefined} />
        {copy.format === 'Carousel' && <small id="copy-help">Separate slides with blank lines.</small>}
        {copy.format === 'Reels storyboard' && <small id="copy-help">Separate scenes with blank lines. Include visual directions and narration as needed.</small>}
      </div>
      <button className="button primary" disabled={!dirty || !copy.title.trim()} type="submit"><Check size={18} /> Save publication</button>
    </form>}
    <Preview copy={copy} />
    {item.status === 'in_review' && <label className="field">Rejection note<textarea rows={2} value={note} onChange={event => setNote(event.target.value)} /></label>}
    {item.status === 'approved' && <label className="field">Publication date<input type="date" value={date} onChange={event => setDate(event.target.value)} /></label>}
    {item.status === 'scheduled' && <p>Publication date · <time dateTime={item.date}>{item.date}</time></p>}
    {dirty && <p className="notice">Save your changes before advancing the workflow.</p>}
    <div className="action-row">
      {availableActions(item).map(action => <button key={action} className={`button ${action === 'approve' ? 'primary' : 'secondary'}`} type="button"
        disabled={dirty || (action === 'reject' && !note.trim()) || (action === 'schedule' && !date)}
        onClick={() => transition(action)}>{labels[action]}</button>)}
      {editable && !confirmDelete && <button className="button secondary" type="button" onClick={() => setConfirmDelete(true)}>Delete {item.status}</button>}
    </div>
    {confirmDelete && <div className="rejection">
      <p>Delete this {item.status} and its copy?</p>
      <div className="action-row"><button className="button secondary" onClick={() => setConfirmDelete(false)}>Cancel</button>
        <button className="button primary" onClick={() => run({ type: 'delete', id: item.id }, 'Publication deleted.')}>Confirm deletion</button></div>
    </div>}
    <AuditHistory audit={history} />
  </>;
}
