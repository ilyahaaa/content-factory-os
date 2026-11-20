export const statuses = ['idea', 'draft', 'in_review', 'approved', 'scheduled', 'published'] as const;
export type Status = typeof statuses[number];

export const statusLabels: Record<Status, string> = {
  idea: 'Idea', draft: 'Draft', in_review: 'In review', approved: 'Approved',
  scheduled: 'Scheduled', published: 'Published',
};

export const formats = {
  'Threads text': 'Threads',
  Carousel: 'Instagram',
  'Reels storyboard': 'Instagram',
} as const;

export type Copy = { title: string; body: string; format: string };
export type Publication = Copy & {
  id: string;
  channel: string;
  status: Status;
  date: string;
};

export const actions = ['start', 'submit', 'approve', 'reject', 'schedule', 'publish', 'revise'] as const;
export type Action = typeof actions[number];
type AuditAction = Action | 'create' | 'edit' | 'delete';
export type AuditEvent = { publicationId: string; title: string; action: AuditAction; at: string; note?: string };
export type DemoState = { items: Publication[]; completed: string[]; audit: AuditEvent[] };
export type Command =
  | { type: 'create'; id: string; title: string; format: keyof typeof formats; status: 'idea' | 'draft' }
  | { type: 'edit'; id: string; copy: Copy }
  | { type: 'delete'; id: string }
  | { type: 'transition'; id: string; action: Action; note?: string; date?: string };

const transitions: Record<Action, readonly [readonly Status[], Status]> = {
  start: [['idea'], 'draft'],
  submit: [['draft'], 'in_review'],
  approve: [['in_review'], 'approved'],
  reject: [['in_review'], 'draft'],
  schedule: [['approved'], 'scheduled'],
  publish: [['scheduled'], 'published'],
  revise: [['in_review', 'approved', 'scheduled'], 'draft'],
};

export function canEdit(item: Pick<Publication, 'status'>) {
  return item.status === 'idea' || item.status === 'draft';
}

export function availableActions(item: Pick<Publication, 'status'>) {
  return actions.filter(action => transitions[action][0].includes(item.status));
}

export function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function channelFor(format: string) {
  return Object.hasOwn(formats, format) ? formats[format as keyof typeof formats] : undefined;
}

export function applyCommand(state: DemoState, command: Command, at = new Date().toISOString()): DemoState {
  const original = state.items.find(item => item.id === command.id);
  let item: Publication;
  let note: string | undefined;
  if (command.type === 'create') {
    if (original || !command.title.trim()) throw new Error('Enter a title and use a new publication ID.');
    item = { id: command.id, title: command.title.trim(), body: '', format: command.format,
      channel: formats[command.format], status: command.status, date: '' };
  } else {
    if (!original) throw new Error('This publication no longer exists.');
    item = original;
    if (command.type === 'edit' || command.type === 'delete') {
      if (!canEdit(item)) throw new Error('Return this publication to draft before editing or deleting it.');
      if (command.type === 'edit') {
        const { title, body, format } = command.copy;
        if (!title.trim()) throw new Error('Enter a publication title.');
        const channel = channelFor(format);
        if (!channel && format !== original.format) throw new Error('Choose a supported format.');
        item = { ...item, title: title.trim(), body, format, channel: channel ?? item.channel };
      }
    } else {
      const [from, status] = transitions[command.action];
      if (!from.includes(item.status)) throw new Error('This action is unavailable in the current status.');
      if (command.action === 'submit' && !item.body.trim()) throw new Error('Save draft copy before requesting review.');
      if (command.action === 'reject') {
        note = command.note?.trim();
        if (!note) throw new Error('Enter a rejection note.');
      }
      if ((command.action === 'schedule' || command.action === 'publish') && !hasApproval(state.audit, item.id)) {
        throw new Error('Explicit editorial approval is required.');
      }
      if (command.action === 'schedule' && !validDate(command.date ?? '')) throw new Error('Choose a valid publication date.');
      const date = command.action === 'schedule' ? command.date! : ['revise', 'reject'].includes(command.action) ? '' : item.date;
      item = { ...item, status, date };
    }
  }
  const items = command.type === 'create' ? [item, ...state.items] :
    state.items.flatMap(existing => existing.id !== item.id ? [existing] : command.type === 'delete' ? [] : [item]);
  return { ...state, items, audit: [...state.audit, {
    publicationId: item.id, title: item.title, action: command.type === 'transition' ? command.action : command.type, at, ...(note ? { note } : {}),
  }] };
}

export function hasApproval(audit: AuditEvent[], id: string) {
  const decision = audit.findLast(event => event.publicationId === id &&
    ['approve', 'reject', 'revise', 'submit', 'edit', 'create', 'delete'].includes(event.action));
  return decision?.action === 'approve';
}

const legacyStatuses: Record<string, Status> = {
  Draft: 'draft', 'In production': 'draft', 'In review': 'in_review', Scheduled: 'in_review', Published: 'in_review',
};

export function migratePublication(value: unknown, legacy = true): Publication | undefined {
  if (!value || typeof value !== 'object') return;
  const { id, title, channel, format, status, date, body } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !id.trim() || typeof title !== 'string' || !title.trim() ||
      typeof channel !== 'string' || typeof format !== 'string' || typeof status !== 'string' ||
      typeof body !== 'string' || typeof date !== 'string') return;
  const migratedStatus = legacy && Object.hasOwn(legacyStatuses, status) ? legacyStatuses[status] : status;
  if (!statuses.includes(migratedStatus as Status)) return;
  return { id, title, channel, format, status: migratedStatus as Status, date: validDate(date) ? date : '', body };
}
