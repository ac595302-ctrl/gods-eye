import { noJson } from '../../../../shared/noJson';
import { useSyncExternalStore } from 'react';
import { defaultFeedTopicSet, normalizeFeedTopicSet, type FeedTopicSet, type FeedTopicVersion } from '../../shared/feedTopics';

/** The browser side of the operator's feed topics (server: global-feed/server/topics). One shared snapshot for every
 * view; the last set read is kept in localStorage so a renamed or added topic shows on the first paint, before the
 * server answers. The server copy is the authority: a save names the version it was made on. */
const CACHE_KEY = 'gods-eye.feed-topics.cache.v1';
const ENDPOINT = '/api/global-feed/topics';

type Snapshot = { set: FeedTopicSet; versions: FeedTopicVersion[]; loaded: boolean; error: string };
const listeners = new Set<() => void>();
let snapshot: Snapshot = { set: readCache(), versions: [], loaded: false, error: '' };
let loading: Promise<void> | null = null;

function readCache(): FeedTopicSet {
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    if (raw) { const set = normalizeFeedTopicSet(JSON.parse(raw)); if (set.topics.length) return set; }
  } catch { /* the defaults stand in */ }
  return defaultFeedTopicSet();
}
function publish(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  if (next.set) try { globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify(next.set)); } catch { /* a full store keeps the server copy */ }
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`${ENDPOINT}${path}`, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const body = await response.json().catch(noJson) as { set?: unknown; versions?: FeedTopicVersion[]; error?: string };
  if (response.status === 409 && body.set) {
    // Another window saved first: show its version and say so; the change is applied again by hand.
    publish({ set: normalizeFeedTopicSet(body.set), error: '' });
    throw Error(body.error || 'The topics changed in another window.');
  }
  if (!response.ok) throw Error(body.error || `Topics are unavailable (${response.status}).`);
  if (body.set) publish({ set: normalizeFeedTopicSet(body.set), versions: Array.isArray(body.versions) ? body.versions : [], loaded: true, error: '' });
  return body;
}

/** The topics as this window knows them, for a reader that is not a screen (a workflow step). */
export const feedTopicsNow = () => snapshot.set;
/** Reads the server copy once per session (and again on Retry). */
export function loadFeedTopics(force = false) {
  if (loading && !force) return loading;
  if (snapshot.loaded && !force) return Promise.resolve();
  loading = request('').then(() => undefined).catch((error: Error) => { publish({ error: error.message }); }).finally(() => { loading = null; });
  return loading;
}
export const saveFeedTopics = (next: Pick<FeedTopicSet, 'topics'>) =>
  request('', { method: 'PUT', body: JSON.stringify({ baseRevision: snapshot.set.revision, set: { topics: next.topics } }) });
export const restoreFeedTopics = (revision: number) => request('/restore', { method: 'POST', body: JSON.stringify({ revision }) });
export const resetFeedTopics = () => request('/reset', { method: 'POST', body: '{}' });

export type KeywordSuggestion = { keywords: string[]; model: string; effort: string };
/** Runs the chosen model once, on an explicit click. Never called by opening the menu. */
export async function suggestFeedKeywords(input: { label: string; within?: string; keywords: string[]; engine: string; model: string; effort: string }, signal?: AbortSignal): Promise<KeywordSuggestion> {
  const response = await fetch(`${ENDPOINT}/suggest`, { method: 'POST', credentials: 'same-origin', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const body = await response.json().catch(noJson) as Partial<KeywordSuggestion> & { error?: string };
  if (!response.ok) throw Error(body.error || `Suggestions are unavailable (${response.status}).`);
  return { keywords: Array.isArray(body.keywords) ? body.keywords : [], model: String(body.model || input.model), effort: String(body.effort || input.effort) };
}

export function useFeedTopics() {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}
/** Test seam: forget the session's snapshot. */
export function resetFeedTopicsClientForTests() { snapshot = { set: defaultFeedTopicSet(), versions: [], loaded: false, error: '' }; loading = null; }
