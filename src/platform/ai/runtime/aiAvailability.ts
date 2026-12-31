type ConfigKeyStatus = {
  key: string;
  aliases?: string[];
  configured?: boolean;
};

type ConfigKeysPayload = {
  keys?: ConfigKeyStatus[];
};

type ProviderHealthPayload = {
  providers?: Array<{
    provider?: string;
    configured?: boolean;
    available?: boolean;
    cooldownUntil?: string | null;
    providerStatus?: number | null;
  }>;
};

const PROVIDER_KEYS: Record<string, string[]> = {
  gemini: ['GEMINI_API_KEY', 'VITE_GEMINI_API_KEY'],
  groq: ['GROQ_API_KEY', 'VITE_GROQ_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY', 'VITE_OPENROUTER_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  cerebras: ['CEREBRAS_API_KEY'],
};

export const MAX_PROVIDER_STATUS_ENTRIES = 64;
export const MAX_PROVIDER_STATUS_BYTES = 64 * 1024;
export const MAX_PROVIDER_COOLDOWNS = 32;

type ProviderCooldown = {
  until: number;
  status?: number;
  reason: string;
};

let statusCache: { expiresAt: number; keys: ConfigKeyStatus[] } | null = null;
let statusRequest: Promise<ConfigKeyStatus[]> | null = null;
let providerHealthCache: { expiresAt: number; available: Map<string, boolean> } | null = null;
let providerHealthRequest: Promise<Map<string, boolean> | null> | null = null;
const providerCooldowns = new Map<string, ProviderCooldown>();

const normalizeProvider = (provider: string) => provider.trim().toLowerCase();

const encodedBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value) || '').byteLength;

function pruneProviderCooldowns() {
  const now = Date.now();
  for (const [provider, cooldown] of providerCooldowns) {
    if (cooldown.until <= now) providerCooldowns.delete(provider);
  }
  while (providerCooldowns.size > MAX_PROVIDER_COOLDOWNS) {
    const oldest = providerCooldowns.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    providerCooldowns.delete(oldest);
  }
}

function boundConfigKeyStatus(input: ConfigKeyStatus[]) {
  const result: ConfigKeyStatus[] = [];
  let bytes = 0;
  for (const item of input) {
    if (result.length >= MAX_PROVIDER_STATUS_ENTRIES) break;
    const key = String(item?.key || '').trim().slice(0, 120);
    if (!key) continue;
    const entry: ConfigKeyStatus = {
      key,
      configured: Boolean(item.configured),
      aliases: Array.isArray(item.aliases)
        ? item.aliases.map((alias) => String(alias || '').trim().slice(0, 120)).filter(Boolean).slice(0, 8)
        : [],
    };
    const entryBytes = encodedBytes(entry);
    if (bytes + entryBytes > MAX_PROVIDER_STATUS_BYTES) break;
    result.push(entry);
    bytes += entryBytes;
  }
  return result;
}

export function getServerAIProviderCooldown(provider: string) {
  pruneProviderCooldowns();
  const normalized = normalizeProvider(provider);
  const cooldown = providerCooldowns.get(normalized);
  if (!cooldown) return null;
  if (cooldown.until <= Date.now()) {
    providerCooldowns.delete(normalized);
    return null;
  }
  return cooldown;
}

export function markServerAIProviderUnavailable(
  provider: string,
  options: { retryAfterMs?: number; status?: number; reason?: string } = {},
) {
  const normalized = normalizeProvider(provider);
  if (!normalized) return;
  const defaultDuration = options.status === 402
    ? 30 * 60_000
    : options.status === 401 || options.status === 403
      ? 15 * 60_000
      : options.status === 429
        ? 90_000
        : 60_000;
  const retryAfterMs = Math.min(
    60 * 60_000,
    Math.max(15_000, Number(options.retryAfterMs) || defaultDuration),
  );
  providerCooldowns.delete(normalized);
  providerCooldowns.set(normalized, {
    until: Date.now() + retryAfterMs,
    status: options.status,
    reason: String(options.reason || 'Provider temporarily unavailable').slice(0, 280),
  });
  pruneProviderCooldowns();
}

export function markServerAIProviderHealthy(provider: string) {
  providerCooldowns.delete(normalizeProvider(provider));
}

function invalidateAIStatusCaches() {
  statusCache = null;
  statusRequest = null;
  providerHealthCache = null;
  providerHealthRequest = null;
}

export function invalidateAIAvailabilityCache() {
  invalidateAIStatusCaches();
  providerCooldowns.clear();
}

async function loadConfigKeyStatus() {
  const now = Date.now();
  if (statusCache && statusCache.expiresAt > now) return statusCache.keys;
  if (statusRequest) return statusRequest;

  statusRequest = (async () => {
    try {
      const response = await fetch('/api/config/keys', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return [];
      const payload = (await response.json()) as ConfigKeysPayload;
      const keys = boundConfigKeyStatus(Array.isArray(payload.keys) ? payload.keys : []);
      statusCache = { keys, expiresAt: Date.now() + 15_000 };
      return keys;
    } catch {
      return [];
    } finally {
      statusRequest = null;
    }
  })();

  return statusRequest;
}

async function loadProviderHealth() {
  const now = Date.now();
  if (providerHealthCache && providerHealthCache.expiresAt > now) return providerHealthCache.available;
  if (providerHealthRequest) return providerHealthRequest;

  providerHealthRequest = (async () => {
    try {
      const response = await fetch('/api/ai/status', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;
      const payload = (await response.json()) as ProviderHealthPayload;
      const available = new Map<string, boolean>();
      for (const item of payload.providers || []) {
        if (available.size >= MAX_PROVIDER_STATUS_ENTRIES) break;
        const provider = normalizeProvider(item.provider || '');
        if (!provider || encodedBytes([...available, [provider, Boolean(item.configured && item.available)]]) > MAX_PROVIDER_STATUS_BYTES) continue;
        available.set(provider, Boolean(item.configured && item.available));
      }
      providerHealthCache = { available, expiresAt: Date.now() + 15_000 };
      return available;
    } catch {
      return null;
    } finally {
      providerHealthRequest = null;
    }
  })();

  return providerHealthRequest;
}

function hasConfiguredKey(status: ConfigKeyStatus[], names: string[]) {
  const wanted = new Set(names);
  return status.some((item) => (
    Boolean(item.configured) &&
    (wanted.has(item.key) || (item.aliases || []).some((alias) => wanted.has(alias)))
  ));
}

export async function hasServerAIProvider(provider: string) {
  const normalized = normalizeProvider(provider);
  if (getServerAIProviderCooldown(normalized)) return false;
  const names = PROVIDER_KEYS[normalized] || [];
  if (names.length === 0) return false;
  const [status, health] = await Promise.all([loadConfigKeyStatus(), loadProviderHealth()]);
  if (!hasConfiguredKey(status, names)) return false;
  return health?.has(normalized) ? Boolean(health.get(normalized)) : true;
}

export async function hasAnyConfiguredServerAIProvider(providers = Object.keys(PROVIDER_KEYS)) {
  const [status, health] = await Promise.all([loadConfigKeyStatus(), loadProviderHealth()]);
  return providers.some((provider) => {
    const normalized = normalizeProvider(provider);
    const names = PROVIDER_KEYS[normalized] || [];
    if (getServerAIProviderCooldown(normalized) || names.length === 0 || !hasConfiguredKey(status, names)) return false;
    return health?.has(normalized) ? Boolean(health.get(normalized)) : true;
  });
}

export function getAIAvailabilityCacheStatsForTests() {
  pruneProviderCooldowns();
  return {
    configEntries: statusCache?.keys.length || 0,
    configBytes: encodedBytes(statusCache?.keys || []),
    healthEntries: providerHealthCache?.available.size || 0,
    healthBytes: encodedBytes([...(providerHealthCache?.available || new Map())]),
    cooldownEntries: providerCooldowns.size,
    cooldownBytes: encodedBytes([...providerCooldowns]),
  };
}
