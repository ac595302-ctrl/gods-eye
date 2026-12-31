// Search history (owner, 6 Dec 2026): "add a search history system (that feeds into unified memory e2e as organized
// searches per feature, but also show freq of search and the entity/thing in memory that relates to the search (and option
// to turn off overall or per feature and clear both in the app feature in question and overall in settings---MAKE THIS
// INTUITIVE AND ADD IT TO ANY SEARCH-HEAVY FEATURE WITH A SEARCH BAR)".
//
// Canonical owner: Unified Memory. Each search is one Memory record per feature and search words (record type
// search_history), upserted under a stable id, with how often it was searched, when, and the Memory records the
// operator opened from it. It goes through the feature's own adapter source ("<source>-search-history"), so the
// feature's "Saves" switch in Settings › Memory applies too. Search words show what the operator looks into: the records
// stay with models on this Mac (modelProcessing local_only), whatever the feature's research choice.
//
// The list in this file is a bounded projection of those records for the instant "Recent searches" list (no read when a
// field gets focus). Its bound is the history's declared retention: the last SEARCH_HISTORY_LIMIT searches per feature.
// A search that falls off that bound, a removed row and Clear withdraw the Memory record as well.

import { useSyncExternalStore } from 'react';
import { withdrawAppMemory, writeAppMemoryItem } from '../../../platform/memory/adapter/appDataAdapter';
import { sanitizeWorldMemoryLabel } from '../runtime/worldMemoryEngine';

export const SEARCH_HISTORY_LIMIT = 100;
const STORAGE_KEY = 'gods-eye.search-history.v1';
const WRITE_DELAY_MS = 1500;

export interface SearchHistoryFeature {
  /** The search host id (UnifiedSearch's host). */
  readonly id: string;
  readonly label: string;
  /** The feature's Unified Memory adapter source (shared/memoryAdapterContracts). */
  readonly source: string;
  /** Searches that can name a person (a user name, a wallet) are kept as sensitive. */
  readonly sensitive?: boolean;
}

/** Every search bar that keeps history. A host not listed here keeps none. */
export const SEARCH_HISTORY_FEATURES: readonly SearchHistoryFeature[] = Object.freeze([
  { id: 'global-feed', label: 'Global Feed', source: 'global-feed' },
  { id: 'intel-search', label: 'Intel Search', source: 'intel-search' },
  { id: 'neural-map', label: 'Neural Map', source: 'neural-map' },
  { id: 'world-map', label: 'World Map', source: 'world-map' },
  { id: 'files', label: 'Unified Files', source: 'files' },
  { id: 'stock-desk', label: 'Stock Desk', source: 'stock-desk' },
  { id: 'tactical-tools', label: 'Tactical Tools', source: 'tools', sensitive: true },
]);
const FEATURE = new Map(SEARCH_HISTORY_FEATURES.map((feature) => [feature.id, feature]));
export const searchHistoryFeature = (id: string) => FEATURE.get(id);

/** A Memory record the operator opened from this search. */
export interface SearchHistoryRelated { id: string; label: string }
export interface SearchHistoryEntry {
  /** The words as last typed. */
  query: string;
  /** Normalized words: one entry per feature and key. */
  key: string;
  /** Which of the feature's tools was asked, where the same words can go to several. It is part of the key. */
  kind?: string;
  count: number;
  firstAt: number;
  lastAt: number;
  /** Its Memory record is named by the words and the first time. A removed record is never written again (F-018), so the
   * same words searched after a removal need a record of their own. Entries from before 22 Dec 2026 have the words alone. */
  own?: boolean;
  /** Newest first, up to three. */
  related: SearchHistoryRelated[];
}
interface FeatureHistory { enabled: boolean; entries: SearchHistoryEntry[] }
export interface SearchHistoryState { version: 1; enabled: boolean; features: Record<string, FeatureHistory> }

const EMPTY: SearchHistoryState = Object.freeze({ version: 1, enabled: true, features: {} }) as SearchHistoryState;

export function normalizeSearchKey(query: string) {
  return query.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}
const kindOf = (value: unknown) => (typeof value === 'string' && /^[a-z][a-z-]{1,30}$/.test(value) ? value : undefined);
const entryKey = (query: string, kind?: string) => { const key = normalizeSearchKey(query); return key && kind ? `${key} (${kind})` : key; };

/** A short stable id for the search words (53-bit string hash; collisions only merge two histories' counts). */
function keyId(key: string) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let index = 0; index < key.length; index++) {
    const code = key.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761); h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 'q' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
export const searchHistoryRecordId = (entry: Pick<SearchHistoryEntry, 'key' | 'firstAt' | 'own'>) => keyId(entry.key) + (entry.own ? `-${entry.firstAt.toString(36)}` : '');
export const searchHistorySource = (feature: SearchHistoryFeature) => `${feature.source}-search-history`;

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

/** Validates a stored state; anything unreadable is dropped, never guessed. */
export function readSearchHistoryState(raw: string | null): SearchHistoryState {
  if (!raw) return EMPTY;
  try {
    const value = JSON.parse(raw) as Partial<SearchHistoryState>;
    if (!value || value.version !== 1 || typeof value.features !== 'object' || !value.features) return EMPTY;
    const features: Record<string, FeatureHistory> = {};
    for (const [id, history] of Object.entries(value.features)) {
      if (!FEATURE.has(id) || !history || typeof history !== 'object') continue;
      const entries = (Array.isArray(history.entries) ? history.entries : []).flatMap((entry): SearchHistoryEntry[] => {
        const query = text(entry?.query, 200), kind = kindOf(entry?.kind), key = entryKey(query, kind);
        if (!key || !time(entry.lastAt)) return [];
        const related = (Array.isArray(entry.related) ? entry.related : []).flatMap((item): SearchHistoryRelated[] => {
          const id = text(item?.id, 300), label = text(item?.label, 200);
          return id && label ? [{ id, label }] : [];
        }).slice(0, 3);
        return [{ query, key, ...(kind ? { kind } : {}), count: Math.max(1, Math.floor(Number(entry.count) || 1)), firstAt: time(entry.firstAt) || time(entry.lastAt), lastAt: time(entry.lastAt), ...(entry.own === true ? { own: true } : {}), related }];
      });
      features[id] = { enabled: history.enabled !== false, entries: entries.sort((left, right) => right.lastAt - left.lastAt).slice(0, SEARCH_HISTORY_LIMIT) };
    }
    return { version: 1, enabled: value.enabled !== false, features };
  } catch { return EMPTY; }
}

let state: SearchHistoryState | null = null;
const listeners = new Set<() => void>();
const storage = () => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };
function current(): SearchHistoryState {
  if (!state) {
    state = readSearchHistoryState(storage()?.getItem(STORAGE_KEY) ?? null);
    // Another window of this app (a real OS window) changed it.
    if (typeof window !== 'undefined') window.addEventListener('storage', (event) => {
      if (event.key !== STORAGE_KEY) return;
      state = readSearchHistoryState(event.newValue); listeners.forEach((listener) => listener());
    });
  }
  return state;
}
function commit(next: SearchHistoryState) {
  state = next;
  try { storage()?.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* A full store keeps the in-memory list; Memory still gets the record. */ }
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useSearchHistory(): SearchHistoryState {
  return useSyncExternalStore(subscribe, current, () => EMPTY);
}
export function searchHistoryEnabled(featureId: string, value: SearchHistoryState = current()) {
  return value.enabled && FEATURE.has(featureId) && value.features[featureId]?.enabled !== false;
}
export function searchHistoryEntries(featureId: string, value: SearchHistoryState = current()) {
  return searchHistoryEnabled(featureId, value) ? value.features[featureId]?.entries || [] : [];
}

// ── Memory delivery ────────────────────────────────────────────────────────────────────────────────────────────────
const queued = new Map<string, { feature: SearchHistoryFeature; key: string }>();
let timer: ReturnType<typeof setTimeout> | null = null;
export interface SearchHistoryMemory {
  write: (source: string, entry: SearchHistoryEntry, feature: SearchHistoryFeature) => Promise<unknown>;
  withdraw: (source: string, id: string) => Promise<unknown>;
}
const defaultMemory: SearchHistoryMemory = {
  write: (source, entry, feature) => writeAppMemoryItem(source, {
    id: searchHistoryRecordId(entry), type: 'search_history', scope: `${source}:${searchHistoryRecordId(entry)}`, timestamp: entry.lastAt,
    // Memory refuses an unreadable title (a long query over the label bound) on every resend; data.query keeps the words.
    content: { title: sanitizeWorldMemoryLabel(`Search in ${feature.label}: ${entry.query}`, 220) || `Long search in ${feature.label}`, data: { query: entry.query, ...(entry.kind ? { kind: entry.kind } : {}), feature: feature.id, featureLabel: feature.label, count: entry.count, firstAt: new Date(entry.firstAt).toISOString(), lastAt: new Date(entry.lastAt).toISOString(), related: entry.related } },
    memoryContract: { record: 'search_history', labels: ['Search history', feature.label], sensitivity: feature.sensitive ? 'sensitive' : 'internal', policy: { modelProcessing: 'local_only', exportPolicy: 'restricted' } },
  }),
  withdraw: (source, id) => withdrawAppMemory(source, id, 'search_history_removed'),
};
let memory = defaultMemory;
/** Tests replace the Memory transport. */
export function setSearchHistoryMemory(next: SearchHistoryMemory | null) { memory = next || defaultMemory; }

function flush() {
  timer = null;
  const batch = [...queued.values()]; queued.clear();
  for (const { feature, key } of batch) {
    const entry = current().features[feature.id]?.entries.find((item) => item.key === key);
    if (!entry || !searchHistoryEnabled(feature.id)) continue;
    void memory.write(searchHistorySource(feature), entry, feature).catch(() => undefined);
  }
}
/** Sends queued writes now (for example before the page closes). */
export function flushSearchHistory() { if (timer) clearTimeout(timer); flush(); }
function queue(feature: SearchHistoryFeature, key: string) {
  queued.set(`${feature.id}\n${key}`, { feature, key });
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, WRITE_DELAY_MS);
}
function withdraw(feature: SearchHistoryFeature, entries: SearchHistoryEntry[]) {
  for (const entry of entries) {
    queued.delete(`${feature.id}\n${entry.key}`);
    void memory.withdraw(searchHistorySource(feature), searchHistoryRecordId(entry)).catch(() => undefined);
  }
}

// ── Changes ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Records one search (and the Memory record opened from it). Ignored when history is off for the feature. */
export function recordSearch(featureId: string, query: string, related?: SearchHistoryRelated, now = Date.now(), kind?: string) {
  const feature = FEATURE.get(featureId), words = text(query, 200), key = entryKey(words, kindOf(kind));
  if (!feature || normalizeSearchKey(words).length < 2 || !searchHistoryEnabled(featureId)) return;
  const value = current(), history = value.features[featureId] || { enabled: true, entries: [] };
  const old = history.entries.find((entry) => entry.key === key);
  const relatedList = related?.id && related.label ? [{ id: related.id, label: text(related.label, 200) }, ...(old?.related || []).filter((item) => item.id !== related.id)].slice(0, 3) : old?.related || [];
  // The time only goes forward: Memory refuses a version that is older than the one it holds. A look-up that is saved
  // later gives its own start, one millisecond before the search was first kept, and each such save was refused (22 Dec 2026).
  const entry: SearchHistoryEntry = old
    ? { ...old, query: words, count: old.count + (related && old.lastAt > now - 60_000 ? 0 : 1), lastAt: Math.max(now, old.lastAt + 1), related: relatedList }
    : { query: words, key, ...(kindOf(kind) ? { kind } : {}), count: 1, firstAt: now, lastAt: now, own: true, related: relatedList };
  const entries = [entry, ...history.entries.filter((item) => item.key !== key)];
  const dropped = entries.slice(SEARCH_HISTORY_LIMIT);
  commit({ ...value, features: { ...value.features, [featureId]: { ...history, entries: entries.slice(0, SEARCH_HISTORY_LIMIT) } } });
  queue(feature, key);
  if (dropped.length) withdraw(feature, dropped);
}

export function removeSearch(featureId: string, key: string) {
  const feature = FEATURE.get(featureId), value = current(), history = value.features[featureId];
  if (!feature || !history?.entries.some((entry) => entry.key === key)) return;
  commit({ ...value, features: { ...value.features, [featureId]: { ...history, entries: history.entries.filter((entry) => entry.key !== key) } } });
  withdraw(feature, history.entries.filter((entry) => entry.key === key));
}

/** Clears one feature's history, or every feature's when no feature is given. Their Memory records are withdrawn. */
export function clearSearchHistory(featureId?: string) {
  const value = current(), features = { ...value.features };
  for (const feature of SEARCH_HISTORY_FEATURES) {
    if (featureId && feature.id !== featureId) continue;
    const history = features[feature.id];
    if (!history?.entries.length) continue;
    withdraw(feature, history.entries);
    features[feature.id] = { ...history, entries: [] };
  }
  commit({ ...value, features });
}

/** Turns history on or off for one feature, or for every feature when no feature is given. Kept searches stay until cleared. */
export function setSearchHistoryEnabled(enabled: boolean, featureId?: string) {
  const value = current();
  if (!featureId) { commit({ ...value, enabled }); return; }
  if (!FEATURE.has(featureId)) return;
  const history = value.features[featureId] || { enabled: true, entries: [] };
  // Turning one feature on also turns history on, so the switch the operator pressed has an effect.
  commit({ ...value, enabled: enabled ? true : value.enabled, features: { ...value.features, [featureId]: { ...history, enabled } } });
}

export function searchHistoryAgo(at: number, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : minutes < 60 * 24 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`;
}
/** "Searched 3 times · 2 h ago" for a row. */
export function searchHistoryDetail(entry: SearchHistoryEntry, now = Date.now()) {
  return `${entry.count === 1 ? 'Searched once' : `Searched ${entry.count} times`} · ${searchHistoryAgo(entry.lastAt, now)}`;
}

/** Recent entries for a field: newest first, or those whose words contain what is typed (excluding the same words). */
export function recentSearches(featureId: string, typed: string, limit: number, value: SearchHistoryState = current()) {
  const key = normalizeSearchKey(typed);
  const entries = searchHistoryEntries(featureId, value);
  return (key ? entries.filter((entry) => entry.key !== key && entry.key.includes(key)) : entries).slice(0, limit);
}

/** Test hook: forget the in-memory copy (the next read uses storage). */
export function resetSearchHistoryForTests() { state = null; queued.clear(); if (timer) clearTimeout(timer); timer = null; }
