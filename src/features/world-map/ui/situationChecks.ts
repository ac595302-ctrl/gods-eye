import { isBackgroundMapReceipt } from './mapReceipt';
import { useEffect, useSyncExternalStore } from 'react';
import { articlePublication, currentMapArticles, hasArticleIdentity } from '../../report-studio/runtime/reportArticles';
import { activeSituation } from './situationStore';
import { publicSituationUrl, type SituationWatch } from './situation';
import type { WorldScene } from './worldScenes';

type Mark = SituationWatch['verified'][number];
export type SituationCheck =
  | { state: 'current' | 'link'; mark: Mark }
  | { state: 'unavailable'; id: string; at: string };
export type SituationChecks = { key: string; state: 'checking' | 'ready' | 'failed'; entries: SituationCheck[] };

/** Preserve the operator's decision, but never promote a different or inaccessible
 * article edition into the title, link or note shown for that decision. */
export function projectSituationChecks(marks: readonly Mark[], resolve: Awaited<ReturnType<typeof currentMapArticles>>): SituationCheck[] {
  return marks.map(mark => {
    if (!hasArticleIdentity(mark, mark.id)) {
      return publicSituationUrl(mark.url) ? { state: 'link', mark } : { state: 'unavailable', id: mark.id, at: mark.at };
    }
    const article = resolve(mark, mark.title);
    if (!article) return { state: 'unavailable', id: mark.id, at: mark.at };
    const publication = articlePublication(article, Date.now());
    return { state: 'current', mark: { ...mark, url: publication.url, source: publication.author, publishedAt: publication.date } };
  });
}

const signature = (scene: WorldScene | null | undefined) => scene?.watch
  ? JSON.stringify([scene.id, scene.watch.verified]) : '';
const empty: SituationChecks = { key: '', state: 'checking', entries: [] };
let snapshot = empty;
let desired: { key: string; marks: readonly Mark[] } | undefined;
let request: AbortController | undefined;
let timer: number | undefined;
let generation = 0;
let burstStarted = 0, burstChecks = 0;
const listeners = new Set<() => void>();
const publish = (next: SituationChecks) => { snapshot = next; listeners.forEach(listener => listener()); };
const valid = (key: string) => {
  const selected = activeSituation();
  return !!(selected.confirmed && !selected.pending && !selected.issue && signature(selected.scene) === key);
};
function cancel() {
  generation++;
  request?.abort();
  request = undefined;
  if (timer !== undefined) window.clearTimeout(timer);
  timer = undefined;
}
function run() {
  timer = undefined;
  const item = desired;
  if (!item || !listeners.size || document.visibilityState === 'hidden' || !valid(item.key)) return;
  const owner = new AbortController(), token = ++generation;
  request = owner;
  const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(12_000)]);
  void currentMapArticles(item.marks, signal).then(resolve => {
    if (token !== generation || owner.signal.aborted || !valid(item.key)) return;
    publish({ key: item.key, state: 'ready', entries: projectSituationChecks(item.marks, resolve) });
  }).catch(() => {
    if (token !== generation || owner.signal.aborted || !valid(item.key)) return;
    publish({ key: item.key, state: 'failed', entries: [] });
  }).finally(() => { if (request === owner) request = undefined; });
}
function schedule(delay = 150) {
  if (timer === undefined && document.visibilityState !== 'hidden') timer = window.setTimeout(run, delay);
}
function activate(key: string, marks: readonly Mark[]) {
  if (!key) {
    if (!activeSituation().confirmed && desired) { cancel(); desired = undefined; publish(empty); }
    return;
  }
  if (!valid(key) || desired?.key === key) return;
  cancel();
  desired = { key, marks };
  burstStarted = 0; burstChecks = 0;
  if (!marks.length) publish({ key, state: 'ready', entries: [] });
  else { publish({ key, state: 'checking', entries: [] }); schedule(); }
}
function invalidate(event?: Event) {
  if (event && isBackgroundMapReceipt(event)) return;
  if (!desired?.marks.length) return;
  cancel();
  publish({ key: desired.key, state: 'checking', entries: [] });
  if (document.visibilityState === 'hidden') return;
  const now = Date.now();
  if (now - burstStarted >= 15_000) { burstStarted = now; burstChecks = 0; }
  schedule(burstChecks++ < 3 ? 150 : Math.max(150, 15_000 - (now - burstStarted)));
}
function subscribe(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener('world-memory:invalidated', invalidate);
    document.addEventListener('visibilitychange', invalidate);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener('world-memory:invalidated', invalidate);
      document.removeEventListener('visibilitychange', invalidate);
      cancel(); desired = undefined; snapshot = empty;
    }
  };
}
const current = () => snapshot;
export function retrySituationChecks() { if (desired) { cancel(); publish({ key: desired.key, state: 'checking', entries: [] }); schedule(); } }

/** One shared, bounded edition lookup for the selected watch, not one request per
 * mark or per surface. A scene without checks needs no extra request. */
export function useSituationChecks(scene: WorldScene | null, ready: boolean): SituationChecks {
  const key = ready ? signature(scene) : '', marks = scene?.watch?.verified || [];
  const result = useSyncExternalStore(subscribe, current, () => empty);
  useEffect(() => { activate(key, marks); }, [key]);
  if (!key) return empty;
  if (!marks.length) return { key, state: 'ready', entries: [] };
  return result.key === key ? result : { key, state: 'checking', entries: [] };
}
