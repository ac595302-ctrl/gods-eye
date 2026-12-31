import { MEMORY_ADAPTER_FEATURES, normalizeMemoryAdapterConfig, type MemoryAdapterConfig } from '../../shared/memoryAdapterContracts';
import { loadMemoryAdapterStatus, saveMemoryAdapterConfig } from '../memory/adapter/memoryAdapterClient';
import { readCanonicalNewsAutomaticProjectionPreference, writeCanonicalNewsAutomaticProjectionPreference } from '../../features/global-feed/runtime/canonical-news/canonicalNewsAutomaticProjectionPreference';

/**
 * What a session may save into Unified Memory (owner, 30 Nov 2026: "if I want a session to not have global feed stream
 * into unified memory ... be able to select a session's settings before clicking into one"). These are the app's own
 * switches, the same ones Settings › Memory shows: opening a session sets them, and opening one without its own settings
 * sets them back. Nothing already in Memory changes. Stored on this device only.
 */
export interface SessionSettings {
  /** Loaded Global Feed articles are kept in Unified Memory. */
  feed: boolean;
  /** Memory adapter features that do not save in this session. */
  off: string[];
}
interface Stored { version: 1; defaults?: SessionSettings; sessions: Record<string, SessionSettings>; before?: SessionSettings }
export const SESSION_SETTINGS_KEY = 'gods-eye:session-settings:v1';
const MAX_SESSIONS = 200;
/** Features whose saving a person would switch off for one session. Global Feed has its own stream switch. */
export const SESSION_FEATURES = MEMORY_ADAPTER_FEATURES.filter(feature => !['global-feed', 'files', 'database'].includes(feature.id));
const KNOWN = new Set(SESSION_FEATURES.map(feature => feature.id));

export function normalizeSessionSettings(value: unknown): SessionSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const input = value as { feed?: unknown; off?: unknown };
  return { feed: input.feed !== false, off: Array.isArray(input.off) ? [...new Set(input.off.filter((id): id is string => typeof id === 'string' && KNOWN.has(id)))] : [] };
}
export function readStoredSessionSettings(storage: Pick<Storage, 'getItem'> = localStorage): Stored {
  try {
    const value = JSON.parse(storage.getItem(SESSION_SETTINGS_KEY) || '{}') as Record<string, unknown>;
    const sessions = Object.fromEntries(Object.entries(value.sessions && typeof value.sessions === 'object' ? value.sessions : {})
      .slice(-MAX_SESSIONS).flatMap(([key, item]) => { const settings = normalizeSessionSettings(item); return settings ? [[key, settings]] : []; }));
    const defaults = normalizeSessionSettings(value.defaults), before = normalizeSessionSettings(value.before);
    return { version: 1, sessions, ...(defaults ? { defaults } : {}), ...(before ? { before } : {}) };
  } catch { return { version: 1, sessions: {} }; }
}
function write(next: Stored) {
  try { localStorage.setItem(SESSION_SETTINGS_KEY, JSON.stringify(next)); } catch { /* private or full storage: the switches still apply now */ }
}
export function saveSessionSettings(key: string, settings: SessionSettings | null) {
  const stored = readStoredSessionSettings(), sessions = { ...stored.sessions };
  delete sessions[key];
  if (settings) sessions[key] = normalizeSessionSettings(settings)!;
  write({ ...stored, sessions: Object.fromEntries(Object.entries(sessions).slice(-MAX_SESSIONS)) });
}
export function saveDefaultSessionSettings(settings: SessionSettings | null) {
  const { defaults: _old, ...stored } = readStoredSessionSettings();
  write(settings ? { ...stored, defaults: normalizeSessionSettings(settings)! } : stored);
}

const settingsFrom = (config: MemoryAdapterConfig, feed: boolean): SessionSettings => ({ feed, off: SESSION_FEATURES.filter(feature => config.features[feature.id]?.contribute === false).map(feature => feature.id) });
const same = (a: SessionSettings, b: SessionSettings) => a.feed === b.feed && a.off.length === b.off.length && a.off.every(id => b.off.includes(id));
/** The switches as they are now. */
export async function currentSessionSettings(signal?: AbortSignal): Promise<SessionSettings> {
  return settingsFrom((await loadMemoryAdapterStatus(signal)).config, readCanonicalNewsAutomaticProjectionPreference());
}
/** Which settings a session opens with: its own, else the defaults, else what was set before the last session that had
 * its own. Nothing at all means the switches are left alone. */
export function chooseSessionSettings(stored: Stored, key: string | null): { settings?: SessionSettings; own: boolean } {
  const own = key ? stored.sessions[key] : undefined;
  return own ? { settings: own, own: true } : { settings: stored.defaults || stored.before, own: false };
}
/** Sets the switches for the session being opened (null: no particular session). Resolves to whether anything changed;
 * rejects when a part was refused, after it tried the others. A refused part is tried again at the next opening. */
export async function applySessionSettings(key: string | null): Promise<boolean> {
  const stored = readStoredSessionSettings(), { settings, own } = chooseSessionSettings(stored, key);
  if (!settings) return false;
  const status = await loadMemoryAdapterStatus(), now = settingsFrom(status.config, readCanonicalNewsAutomaticProjectionPreference());
  // Remember what to set back, once, before the first session with its own settings.
  if (own && !stored.defaults && !stored.before) write({ ...stored, before: now });
  if (!own && stored.before) { const { before: _done, ...rest } = stored; write(rest); }
  if (same(now, settings)) return false;
  let feedRefused = false;
  if (now.feed !== settings.feed) {
    feedRefused = !(await fetch('/api/news/collector', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deliver: settings.feed }) }).then(response => response.ok, () => false));
    if (!feedRefused) writeCanonicalNewsAutomaticProjectionPreference(settings.feed);
  }
  const features = { ...status.config.features };
  for (const feature of SESSION_FEATURES) features[feature.id] = { ...features[feature.id], contribute: !settings.off.includes(feature.id) };
  await saveMemoryAdapterConfig(normalizeMemoryAdapterConfig({ ...status.config, features }));
  if (feedRefused) throw Error('The news setting was not changed.');
  return true;
}
