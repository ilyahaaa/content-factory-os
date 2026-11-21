import 'server-only';
import { isAuthSessionMissingError } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { stageConfig } from './config';
import { stageClient } from './client';

export async function requestClient(writable: boolean) {
  const config = stageConfig();
  if (!config) return;
  const jar = await cookies();
  return stageClient(config, {
    getAll: () => jar.getAll(),
    setAll: writable ? updates => {
      for (const { name, value, options } of updates) jar.set(name, value, options);
    } : undefined,
  });
}

export async function stageSession(writable = false) {
  const client = await requestClient(writable);
  if (!client) return { status: 'unconfigured' } as const;
  try {
    const { data, error } = await client.auth.getUser();
    if (data.user && !error) return { status: 'ready', client, userId: data.user.id } as const;
    if (!error || isAuthSessionMissingError(error) || error.status === 401 || error.status === 403) {
      return { status: 'signed-out' } as const;
    }
  } catch {
    // Network failures stay distinct from a missing login.
  }
  return { status: 'unavailable' } as const;
}
