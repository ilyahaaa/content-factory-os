type Env = Record<string, string | undefined>;
type StageConfig = { url: string; origin: string; key: string; secureCookies: boolean };
export type Mode = 'demo' | 'staging' | 'telegram-ingress' | 'unconfigured';

export function appMode(env: Env = process.env): Mode {
  if (env.CFOS_MODE === 'demo' || env.CFOS_MODE === 'staging' || env.CFOS_MODE === 'telegram-ingress') return env.CFOS_MODE;
  return env.CFOS_MODE === undefined && env.NODE_ENV === 'development' ? 'demo' : 'unconfigured';
}

function validOrigin(value: string | undefined) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return;
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) return url;
  } catch {
    return;
  }
}

function isPublishableKey(key: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  // Local installations can still expose the legacy anon JWT.
  const parts = key.split('.');
  if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) return false;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString()).role === 'anon';
  } catch {
    return false;
  }
}

export function stageConfig(env: Env = process.env): StageConfig | undefined {
  if (appMode(env) !== 'staging') return;
  const auth = validOrigin(env.CFOS_SUPABASE_URL);
  const site = validOrigin(env.CFOS_STAGE_ORIGIN);
  const key = env.CFOS_SUPABASE_PUBLISHABLE_KEY;
  if (auth && site && key && isPublishableKey(key)) {
    return { url: auth.origin, origin: site.origin, key, secureCookies: site.protocol === 'https:' };
  }
}
