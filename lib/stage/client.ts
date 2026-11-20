import 'server-only';
import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';
import type { Database } from './database';
import type { stageConfig } from './config';

export function stageClient(config: NonNullable<ReturnType<typeof stageConfig>>, cookies: CookieMethodsServer) {
  return createServerClient<Database>(config.url, config.key, {
    cookies,
    cookieOptions: { name: 'cfos-stage-session', httpOnly: true, sameSite: 'lax', path: '/stage', secure: config.secureCookies },
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(8000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, cache: 'no-store', signal });
      },
    },
  });
}
