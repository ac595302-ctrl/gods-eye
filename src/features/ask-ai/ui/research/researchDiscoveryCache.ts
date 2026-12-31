import type { ResearchEngineId } from '../../../../shared/externalResearch';
import type { ResearchDiscoveryStatus } from '../../../../shared/researchDiscovery';

export const CATALOG_TTL_MS = 24 * 60 * 60_000;
export const CATALOG_MAX_BYTES = 4 * 1024 * 1024;
export const catalogStorageKey = (id: ResearchEngineId) => `gods-eye:research-catalog:v1:${id}`;
export type CatalogStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const isIdentity = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const within = (value: unknown, max: number, min = 0): value is string => typeof value === 'string' && value.length >= min && value.length <= max;
const only = (value: object, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
const MODEL_KEYS = ['id', 'name', 'provider', 'efforts', 'defaultEffort', 'free'], ENTRY_KEYS = ['schema', 'engine', 'identity', 'savedAt', 'models'];
type Entry = { schema: 1; engine: ResearchEngineId; identity: string; savedAt: number; models: ResearchDiscoveryStatus['models'] };
function isModel(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !only(value, MODEL_KEYS)) return false;
  const { id, name, provider, efforts, defaultEffort, free } = value as Record<string, unknown>;
  return within(id, 300, 1) && within(name, 300) && (provider === undefined || within(provider, 200)) && Array.isArray(efforts) && efforts.length <= 32 && efforts.every(item => within(item, 80, 1))
    && (defaultEffort === undefined || within(defaultEffort, 80)) && (free === undefined || typeof free === 'boolean') && (!defaultEffort || (efforts as unknown[]).includes(defaultEffort));
}
/** A saved catalog is used only when it is exactly what this file writes. By hand: the validation library is larger than the panel. */
function readEntry(value: unknown): Entry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !only(value, ENTRY_KEYS)) return null;
  const { schema, engine, identity, savedAt, models } = value as Record<string, unknown>;
  return schema === 1 && (engine === 'codex' || engine === 'opencode') && isIdentity(identity) && typeof savedAt === 'number' && Number.isFinite(savedAt) && Array.isArray(models) && models.length <= 1000 && models.every(isModel) ? value as Entry : null;
}
const bytes = (value: string) => new TextEncoder().encode(value).byteLength;

/** Two bounded engine slots, no tokens, grants, providers, labels, or auth flags. */
export function createCatalogCache(storage?: CatalogStorage | null, now = Date.now) {
  const clear = (id: ResearchEngineId) => { try { storage?.removeItem(catalogStorageKey(id)); } catch { /* unavailable storage */ } };
  return {
    clear,
    read(id: ResearchEngineId, expectedIdentity?: string): ResearchDiscoveryStatus | null {
      try {
        const raw = storage?.getItem(catalogStorageKey(id));
        if (!raw) return null;
        if (raw.length > CATALOG_MAX_BYTES || bytes(raw) > CATALOG_MAX_BYTES) { clear(id); return null; }
        const saved = readEntry(JSON.parse(raw));
        if (!saved || saved.engine !== id || saved.savedAt > now()
          || now() - saved.savedAt >= CATALOG_TTL_MS
          || expectedIdentity && saved.identity !== expectedIdentity) { clear(id); return null; }
        return { id, models: saved.models, catalogIdentity: saved.identity,
          installed: false, authenticated: false, health: 'stale', displayOnly: true };
      } catch { clear(id); return null; }
    },
    write(status: ResearchDiscoveryStatus) {
      if (!status.authenticated || status.disabled) { clear(status.id); return; }
      if (!isIdentity(status.catalogIdentity)) { clear(status.id); return; }
      if (status.catalogIdentity) this.read(status.id, status.catalogIdentity);
      if (status.displayOnly || status.error || status.health && status.health !== 'healthy') return;
      // Whitelist every field, even if a native/provider payload acquires secrets later.
      const value = readEntry({ schema: 1, engine: status.id, identity: status.catalogIdentity, savedAt: now(),
        models: status.models.map(item => ({ id: item.id, name: item.name, provider: item.provider,
          efforts: item.efforts, defaultEffort: item.defaultEffort, ...(item.free ? { free: true } : {}) })) });
      if (!value) { clear(status.id); return; }
      const raw = JSON.stringify(value);
      if (bytes(raw) > CATALOG_MAX_BYTES) { clear(status.id); return; }
      try { storage?.setItem(catalogStorageKey(status.id), raw); } catch { clear(status.id); }
    },
  };
}
