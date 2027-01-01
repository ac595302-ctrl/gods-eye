import { onConnectorChange } from '../../../../platform/connectorChanges';

type RuntimeWindow = Window & {
  __GODS_EYE_RUNTIME_ENV__?: Record<string, string | undefined>;
  __GODS_EYE_CONFIGURED_KEYS__?: Record<string, boolean>;
  process?: { env: Record<string, string | undefined> };
};

// A delayed startup response must not overwrite a key just saved in this window.
let revision = 0;
const editedAt = new Map<string, number>();
let runtimeEnvLoad: Promise<void> | null = null;
const runtimeEnvListeners = new Set<() => void>();

/** Public configuration can arrive after a feature mounts or change in
 * Settings. Subscribe without exposing server-only credentials. */
export function subscribeRuntimeEnv(listener: () => void): () => void {
  runtimeEnvListeners.add(listener);
  return () => { runtimeEnvListeners.delete(listener); };
}

const PUBLIC_RUNTIME_KEYS = new Set([
  'APP_URL',
  'GOOGLE_MAPS_API_KEY',
  'VITE_GOOGLE_MAPS_API_KEY',
  'GOOGLE_CLIENT_ID',
  'VITE_GOOGLE_CLIENT_ID',
  'GOOGLE_REDIRECT_URI',
  'VITE_GOOGLE_REDIRECT_URI',
  'X_CLIENT_ID',
  'VITE_X_CLIENT_ID',
  'X_REDIRECT_URI',
  'VITE_X_REDIRECT_URI',
]);

const SECRET_NAME_PATTERN = /(API[_-]?KEY|CLIENT[_-]?SECRET|CONSUMER[_-]?SECRET|BEARER[_-]?TOKEN|ACCESS[_-]?TOKEN|REFRESH[_-]?TOKEN|OPENROUTER|ANTHROPIC|CEREBRAS|GROQ|TAVILY|FIRECRAWL|VALYU|FINNHUB)/i;

function isPublicRuntimeKey(name: string) {
  return PUBLIC_RUNTIME_KEYS.has(name);
}

function ensureBrowserProcessEnv() {
  if (typeof window === 'undefined') return;

  const runtimeWindow = window as RuntimeWindow;
  runtimeWindow.process = runtimeWindow.process || { env: {} };
  runtimeWindow.process.env = runtimeWindow.process.env || {};
}

function stripSensitiveBrowserEnv(keys?: Iterable<string>) {
  if (typeof window === 'undefined') return;
  ensureBrowserProcessEnv();

  const runtimeWindow = window as RuntimeWindow;
  const browserEnv = runtimeWindow.process?.env || {};
  const candidates = new Set([
    ...Object.keys(runtimeWindow.__GODS_EYE_RUNTIME_ENV__ || {}),
    ...Object.keys(browserEnv || {}),
    ...(keys || []),
  ]);

  candidates.forEach((key) => {
    if (isPublicRuntimeKey(key)) return;
    if (!SECRET_NAME_PATTERN.test(key)) return;
    delete runtimeWindow.__GODS_EYE_RUNTIME_ENV__?.[key];
    delete browserEnv[key];
  });
}

export async function loadRuntimeEnv(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (runtimeEnvLoad) return runtimeEnvLoad;

  ensureBrowserProcessEnv();

  onConnectorChange('maps', () => { void refreshRuntimeEnv().catch(() => undefined); });
  const started = ++revision;
  runtimeEnvLoad = (async () => {
    try {
      const response = await fetch('/api/config/client-env.json', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return;
      const payload = await response.json() as Record<string, string>;
      applySnapshot(payload, started);
    } catch {
      // Local static builds can run without the Express runtime config endpoint.
    }

    try {
      const response = await fetch('/api/config/keys', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return;
      const payload = await response.json() as { keys?: Array<{ key: string; aliases?: string[]; configured?: boolean }> };
      applyConfiguredKeyStatus(payload.keys || []);
    } catch {
      // Key-status hints are optional; server AI calls still validate on request.
    }
  })();

  return runtimeEnvLoad;
}

export function getRuntimeEnv(name: string): string {
  if (!isPublicRuntimeKey(name)) return '';

  const runtimeEnv = typeof window !== 'undefined'
    ? (window as RuntimeWindow).__GODS_EYE_RUNTIME_ENV__
    : undefined;

  const browserProcessEnv = typeof globalThis !== 'undefined'
    ? (globalThis as any).process?.env
    : undefined;

  const viteEnv = ((import.meta as any).env || {}) as Record<string, string | undefined>;
  return (
    runtimeEnv?.[name] ||
    runtimeEnv?.[`VITE_${name}`] ||
    browserProcessEnv?.[name] ||
    browserProcessEnv?.[`VITE_${name}`] ||
    viteEnv[name] ||
    viteEnv[`VITE_${name}`] ||
    ''
  );
}

function applySnapshot(values: Record<string, string>, started: number) {
  const current = Object.entries(values).filter(([key]) => (editedAt.get(key) ?? 0) <= started);
  publishRuntimeEnv(Object.fromEntries(current), started);
}

export function applyRuntimeEnv(updates: Record<string, string>) {
  publishRuntimeEnv(updates, ++revision);
}

function publishRuntimeEnv(updates: Record<string, string>, sequence: number) {
  if (typeof window === 'undefined') return;

  ensureBrowserProcessEnv();

  const runtimeWindow = window as RuntimeWindow;
  stripSensitiveBrowserEnv(Object.keys(updates));

  const publicUpdates = Object.fromEntries(
    Object.entries(updates).filter(([key, value]) => isPublicRuntimeKey(key) && typeof value === 'string').map(([key,value]) => [key,value.trim()])
  );
  for (const key of Object.keys(publicUpdates)) editedAt.set(key, sequence);
  const changed = Object.entries(publicUpdates).some(([key, value]) => runtimeWindow.__GODS_EYE_RUNTIME_ENV__?.[key] !== value);

  runtimeWindow.__GODS_EYE_RUNTIME_ENV__ = {
    ...(runtimeWindow.__GODS_EYE_RUNTIME_ENV__ || {}),
    ...publicUpdates,
  };

  const browserWindow = window as any;
  browserWindow.process.env = {
    ...browserWindow.process.env,
    ...runtimeWindow.__GODS_EYE_RUNTIME_ENV__,
  };

  stripSensitiveBrowserEnv(Object.keys(updates));
  if (changed) runtimeEnvListeners.forEach(listener => listener());
}

export function applyConfiguredKeyStatus(
  keys: Array<{ key: string; aliases?: string[]; configured?: boolean }> | Record<string, boolean>
) {
  if (typeof window === 'undefined') return;
  const runtimeWindow = window as RuntimeWindow;
  const next = { ...(runtimeWindow.__GODS_EYE_CONFIGURED_KEYS__ || {}) };

  if (Array.isArray(keys)) {
    keys.forEach((item) => {
      const configured = Boolean(item.configured);
      next[item.key] = configured;
      (item.aliases || []).forEach((alias) => {
        next[alias] = configured;
      });
    });
  } else {
    Object.entries(keys).forEach(([key, configured]) => {
      next[key] = Boolean(configured);
    });
  }

  runtimeWindow.__GODS_EYE_CONFIGURED_KEYS__ = next;
  stripSensitiveBrowserEnv();
}

export function markRuntimeKeysConfigured(names: Iterable<string>) {
  if (typeof window === 'undefined') return;
  const runtimeWindow = window as RuntimeWindow;
  const next = { ...(runtimeWindow.__GODS_EYE_CONFIGURED_KEYS__ || {}) };
  Array.from(names).forEach((name) => {
    next[name] = true;
  });
  runtimeWindow.__GODS_EYE_CONFIGURED_KEYS__ = next;
  stripSensitiveBrowserEnv(names);
}

/** After a key was saved or removed: public keys the server no longer sends are cleared here too, without a restart. */
export async function refreshRuntimeEnv(): Promise<void> {
  const started = ++revision;
  const response = await fetch('/api/config/client-env.json', { cache: 'no-store', headers: { Accept: 'application/json' } });
  if (!response.ok) return;
  const payload = await response.json() as Record<string, string>;
  applySnapshot({ ...Object.fromEntries([...PUBLIC_RUNTIME_KEYS].map(key => [key, ''])), ...payload }, started);
}
