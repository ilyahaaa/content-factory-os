import type { DemoState, Publication } from '../app/workflow.ts';

export const copy = {
  id: 'sample', title: 'Sample post', body: 'Opening line.\n\nClosing line.', channel: 'Threads',
  format: 'Threads text', date: '',
};

export function withPublication(status: Publication['status'] = 'draft'): DemoState {
  return { items: [{ ...copy, status }], completed: [], audit: [] };
}

export function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}
