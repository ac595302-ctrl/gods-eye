import { readSessionLaunch } from '../platform/navigation/sessionLaunch';
import type { LaunchSession } from './launchSessionIndex';

/** The last lists read from the local service, so Sessions opens with them at once; titles and times only. */
const CACHE_KEY = 'gods-eye:launch-sessions-cache:v1';
export function readCachedSessions(storage: Pick<Storage, 'getItem'>): { constructs: LaunchSession[]; research: LaunchSession[] } {
  const list = (value: unknown, kind: LaunchSession['kind']): LaunchSession[] => (Array.isArray(value) ? value : []).slice(0, 200).flatMap(item => {
    const target = item && typeof item === 'object' ? readSessionLaunch(item.target) : undefined;
    return target && typeof item.key === 'string' && typeof item.title === 'string' ? [{ key: item.key, title: item.title, detail: '', kind, ...(Number.isFinite(item.updatedAt) ? { updatedAt: item.updatedAt } : {}), target }] : [];
  });
  try { const value = JSON.parse(storage.getItem(CACHE_KEY) || '{}'); return { constructs: list(value.constructs, 'construct'), research: list(value.research, 'research') }; }
  catch { return { constructs: [], research: [] }; }
}
export function writeCachedSessions(storage: Pick<Storage, 'getItem' | 'setItem'>, next: { constructs?: LaunchSession[]; research?: LaunchSession[] }) {
  const old = readCachedSessions(storage);
  try { storage.setItem(CACHE_KEY, JSON.stringify({ constructs: (next.constructs || old.constructs).slice(0, 200), research: (next.research || old.research).slice(0, 200) })); } catch { /* the next opening reads them again */ }
}
