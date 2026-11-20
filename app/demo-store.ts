import { actions, hasApproval, migratePublication, type AuditEvent, type DemoState } from './workflow.ts';
import type { ProjectConfig, ProjectId, ProjectSetup } from './projects/types.ts';

export type Snapshot<T> = { data: T; warning?: string };
export interface Repository<T> {
  getSnapshot(): Snapshot<T>;
  getServerSnapshot(): Snapshot<T>;
  subscribe(listener: () => void): () => void;
  update(change: (previous: T) => T): void;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
type Decoded<T> = { data: T; repair?: boolean };
const version = 2;
const prefix = 'content-factory-os';
export const legacyKey = `${prefix}.demo.v1`;
export const projectKey = (id: ProjectId) => `${prefix}.projects.${id}`;
const setupKey = `${prefix}.setup.second-demo`;
const activeKey = `${prefix}.active-project`;

export function browserRepository<T>(
  key: string,
  initial: T,
  decode: (raw: unknown, legacy: boolean) => Decoded<T>,
  storage: () => Storage = () => window.localStorage,
  fallbackKey?: string,
): Repository<T> {
  const server: Snapshot<T> = { data: initial };
  const listeners = new Set<() => void>();
  const readWarning = 'Saved demo data could not be read.';
  let lastRead: { saved: string | null; legacy: boolean } | undefined;
  let snapshot: Snapshot<T> = server;
  let sessionOnly = false;

  function getSnapshot(): Snapshot<T> {
    if (sessionOnly) return snapshot;
    let saved: string | null;
    let legacy: boolean;
    try {
      const backend = storage();
      const current = backend.getItem(key);
      legacy = current === null && fallbackKey !== undefined;
      saved = current ?? (fallbackKey === undefined ? null : backend.getItem(fallbackKey));
    } catch {
      lastRead = undefined;
      return snapshot = snapshot.warning === readWarning ? snapshot : { data: snapshot.data, warning: readWarning };
    }
    if (lastRead?.saved === saved && lastRead.legacy === legacy) return snapshot;
    lastRead = { saved, legacy };
    if (saved === null) return snapshot = server;
    try {
      const value: unknown = JSON.parse(saved);
      if (!legacy && (!value || typeof value !== 'object' || !('version' in value) ||
        value.version !== version || !('data' in value))) throw new Error('Unsupported storage version.');
      const result = decode(legacy ? value : (value as { data: unknown }).data, legacy);
      return snapshot = result.repair ? { data: result.data, warning: 'Some saved demo data was recovered. Saving writes the repaired state.' } : { data: result.data };
    } catch {
      return snapshot = { data: initial, warning: readWarning };
    }
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  function sync(event: StorageEvent) {
    if (event.key === key || event.key === fallbackKey || event.key === null) notify();
  }

  return {
    getSnapshot,
    getServerSnapshot: () => server,
    subscribe(listener) {
      if (!listeners.size) window.addEventListener('storage', sync);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) window.removeEventListener('storage', sync);
      };
    },
    update(change) {
      const data = change(getSnapshot().data);
      try {
        const saved = JSON.stringify({ version, data });
        storage().setItem(key, saved);
        lastRead = { saved, legacy: false };
        sessionOnly = false;
        snapshot = { data };
      } catch {
        sessionOnly = true;
        snapshot = { data, warning: 'Changes are available for this session only.' };
      }
      notify();
    },
  };
}

function validAudit(value: unknown): value is AuditEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return typeof event.publicationId === 'string' && !!event.publicationId.trim() &&
    typeof event.title === 'string' && typeof event.at === 'string' && Number.isFinite(Date.parse(event.at)) &&
    [...actions, 'create', 'edit', 'delete'].some(action => action === event.action) &&
    (event.note === undefined || typeof event.note === 'string') &&
    (event.action !== 'reject' || (typeof event.note === 'string' && !!event.note.trim()));
}

export function decodeDemo(raw: unknown, legacy: boolean, initial: DemoState): Decoded<DemoState> {
  if (!raw || typeof raw !== 'object') return { data: initial, repair: true };
  const { items, completed, audit } = raw as Record<string, unknown>;
  let repair = !Array.isArray(items) || !Array.isArray(completed) || (!legacy && !Array.isArray(audit));
  const events = !legacy && Array.isArray(audit) && audit.every(validAudit) ? audit : [];
  if (!legacy && Array.isArray(audit) && events.length !== audit.length) repair = true;
  const ids = new Set<string>();
  const recovered = Array.isArray(items) ? items.flatMap(value => {
    let item = migratePublication(value, legacy);
    if (!item || ids.has(item.id)) {
      repair = true;
      return [];
    }
    ids.add(item.id);
    if (['approved', 'scheduled', 'published'].includes(item.status) && !hasApproval(events, item.id)) {
      item = { ...item, status: 'in_review' };
      repair = true;
    } else if (['scheduled', 'published'].includes(item.status) && !item.date) {
      item = { ...item, status: 'approved' };
      repair = true;
    }
    if (item.status !== value.status || item.date !== value.date) repair = true;
    return [item];
  }) : initial.items;
  const checked = Array.isArray(completed)
    ? [...new Set(completed.filter((value): value is string => typeof value === 'string' && !!value.trim()))]
    : [];
  if (Array.isArray(completed) && checked.length !== completed.length) repair = true;
  return { data: { items: recovered, completed: checked, audit: events }, repair };
}

export function repositoryFor(project: ProjectConfig, storage?: () => Storage) {
  const initial: DemoState = { items: [...project.publications], completed: [], audit: [] };
  return browserRepository(projectKey(project.id), initial, (raw, legacy) => decodeDemo(raw, legacy, initial),
    storage, project.id === 'russia-real-cost' ? legacyKey : undefined);
}

export function validSetup(value: unknown): value is ProjectSetup {
  if (!value || typeof value !== 'object') return false;
  const { name, audience, voice } = value as Record<string, unknown>;
  return typeof name === 'string' && !!name.trim() && name.length <= 80 &&
    typeof audience === 'string' && !!audience.trim() && audience.length <= 300 &&
    typeof voice === 'string' && !!voice.trim() && voice.length <= 300;
}

export function projectPreferences(storage?: () => Storage) {
  return {
    active: browserRepository<ProjectId>(activeKey, 'russia-real-cost', raw =>
      raw === 'second-demo' || raw === 'russia-real-cost' ? { data: raw } : { data: 'russia-real-cost', repair: true }, storage),
    setup: browserRepository<ProjectSetup | null>(setupKey, null, raw =>
      validSetup(raw) ? { data: raw } : { data: null, repair: raw !== null }, storage),
  };
}
