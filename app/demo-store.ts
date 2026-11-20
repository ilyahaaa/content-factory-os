import { publications, type Publication } from './demo';

export type DemoState = { items: Publication[]; completed: string[] };
type Snapshot = { data: DemoState; warning?: string };

const storageKey = 'content-factory-os.demo.v1';
export const initialState: DemoState = { items: publications, completed: [] };
const initialSnapshot: Snapshot = { data: initialState };
let snapshot: Snapshot | undefined;
const subscribers = new Set<() => void>();

function readSnapshot(): Snapshot {
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (!saved) return initialSnapshot;
    const parsed = JSON.parse(saved) as Partial<DemoState> | null;
    if (Array.isArray(parsed?.items) && Array.isArray(parsed.completed)) {
      return { data: { items: parsed.items, completed: parsed.completed } };
    }
    return { data: initialState, warning: 'Saved demo data could not be read.' };
  } catch {
    return { data: initialState, warning: 'Saved demo data could not be read.' };
  }
}

export function getServerDemoSnapshot() {
  return initialSnapshot;
}

export function getDemoSnapshot() {
  return snapshot ??= readSnapshot();
}

function notify() {
  for (const listener of subscribers) listener();
}

function syncStorage(event: StorageEvent) {
  if (event.key !== storageKey && event.key !== null) return;
  snapshot = readSnapshot();
  notify();
}

export function subscribeToDemo(listener: () => void) {
  if (!subscribers.size) window.addEventListener('storage', syncStorage);
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) window.removeEventListener('storage', syncStorage);
  };
}

export function updateDemo(update: (previous: DemoState) => DemoState) {
  const data = update(getDemoSnapshot().data);
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(data));
    snapshot = { data };
  } catch {
    snapshot = { data, warning: 'Changes are available for this session only.' };
  }
  notify();
}
