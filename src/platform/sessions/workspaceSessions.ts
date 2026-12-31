import { readSessionLaunch, type SessionLaunch } from '../navigation/sessionLaunch';
import { readNeuralWorkspaceIndex } from '../../features/neural-map/runtime/neuralWorkspaceIndex';
import { sessionResting, setWindowSessionId, windowSessionId } from './windowSession';

/** Sessions the operator names (owner, 30 Nov 2026: "name them when you initialize them and let me see the name of the
 * session I am resuming into"). A session is where the work was left: its name, its last screen, and the map or chat open
 * there. It copies no research: maps, chats and records stay with their owners. Stored on this device only. */
export interface WorkspaceSession { id: string; name: string; startedAt: number; lastAt: number; route: string; target?: SessionLaunch }
interface Stored { version: 1; activeId?: string; sessions: WorkspaceSession[] }
export const WORKSPACE_SESSIONS_KEY = 'gods-eye:workspace-sessions:v1';
export const SESSION_NAME_MAX = 80;
const MAX_SESSIONS = 80, ROUTE = /^\/dashboard(?:\/[a-z0-9-]+)*$/;
const cleanName = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, SESSION_NAME_MAX) : '';

export function readWorkspaceSessions(storage: Pick<Storage, 'getItem'> = localStorage): Stored {
  try {
    const value = JSON.parse(storage.getItem(WORKSPACE_SESSIONS_KEY) || '{}') as Record<string, unknown>, seen = new Set<string>();
    const sessions = (Array.isArray(value.sessions) ? value.sessions : []).slice(0, MAX_SESSIONS).flatMap((item: Record<string, unknown>): WorkspaceSession[] => {
      const name = cleanName(item?.name), target = readSessionLaunch(item?.target);
      if (!name || typeof item.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(item.id) || seen.has(item.id)) return [];
      seen.add(item.id);
      return [{ id: item.id, name, startedAt: Number(item.startedAt) || 0, lastAt: Number(item.lastAt) || 0, route: typeof item.route === 'string' && ROUTE.test(item.route) ? item.route : '/dashboard', ...(target ? { target } : {}) }];
    });
    return { version: 1, sessions, ...(sessions.some(item => item.id === value.activeId) ? { activeId: value.activeId as string } : {}) };
  } catch { return { version: 1, sessions: [] }; }
}
function write(storage: Pick<Storage, 'setItem'>, next: Stored) {
  try { storage.setItem(WORKSPACE_SESSIONS_KEY, JSON.stringify(next)); } catch { /* private or full storage: the session lasts for this visit */ }
}
export const activeWorkspaceSession = (storage: Pick<Storage, 'getItem'> = localStorage) => {
  const stored = readWorkspaceSessions(storage), id = windowSessionId() || stored.activeId;
  return stored.sessions.find(item => item.id === id);
};
/** "Nov 30, evening" (short enough for the start screen's card), and a number when that name is taken. */
export function suggestedSessionName(at = new Date(), taken: readonly string[] = []) {
  const hour = at.getHours(), part = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  const base = `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${part}`;
  let name = base;
  for (let next = 2; taken.includes(name); next += 1) name = `${base} · ${next}`;
  return name;
}
export function startWorkspaceSession(name: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, now = Date.now()): WorkspaceSession {
  const stored = readWorkspaceSessions(storage);
  const session: WorkspaceSession = { id: crypto.randomUUID(), name: cleanName(name) || suggestedSessionName(new Date(now), stored.sessions.map(item => item.name)), startedAt: now, lastAt: now, route: '/dashboard' };
  write(storage, { version: 1, activeId: session.id, sessions: [session, ...stored.sessions].slice(0, MAX_SESSIONS) });
  setWindowSessionId(session.id);
  return session;
}
export function openWorkspaceSession(id: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, now = Date.now()) {
  const stored = readWorkspaceSessions(storage), session = stored.sessions.find(item => item.id === id);
  if (session) { write(storage, { version: 1, activeId: id, sessions: stored.sessions.map(item => item.id === id ? { ...item, lastAt: now } : item) }); setWindowSessionId(id); }
  return session;
}
/** Gives this window's session a name of its own when it has none, so it can be found again. */
export function nameWindowSession(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  if (windowSessionId()) return;
  const { activeId, sessions } = readWorkspaceSessions(storage);
  if (activeId && sessions.some(item => item.id === activeId)) setWindowSessionId(activeId); else startWorkspaceSession('', storage);
}
/** Leaves the named session without removing it: opening another kind of saved work is not part of it. */
export function leaveWorkspaceSession(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const { activeId, ...stored } = readWorkspaceSessions(storage), own = windowSessionId();
  setWindowSessionId(null);
  // Another window's session stays the device's last one.
  if (activeId && (!own || own === activeId)) write(storage, stored);
}
export function renameWorkspaceSession(id: string, name: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const stored = readWorkspaceSessions(storage), next = cleanName(name);
  if (!next || !stored.sessions.some(item => item.id === id)) return false;
  write(storage, { ...stored, sessions: stored.sessions.map(item => item.id === id ? { ...item, name: next } : item) });
  return true;
}
export function removeWorkspaceSession(id: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const stored = readWorkspaceSessions(storage), { activeId, ...rest } = stored;
  write(storage, { ...rest, ...(activeId && activeId !== id ? { activeId } : {}), sessions: stored.sessions.filter(item => item.id !== id) });
  if (windowSessionId() === id) setWindowSessionId(null);
}
/** What is open on a screen now, from that feature's own saved selection. */
function openTarget(route: string, storage: Pick<Storage, 'getItem'>): SessionLaunch | undefined {
  try {
    if (route === '/dashboard/neural-map') { const id = readNeuralWorkspaceIndex(storage).activeId; return id ? readSessionLaunch({ kind: 'map', workspaceId: id }) : undefined; }
    if (route === '/dashboard/intel-search') return readSessionLaunch({ kind: 'research', conversationId: storage.getItem('intel-research-last-chat:intel-search') || storage.getItem('intel-search-last-research-chat') });
  } catch { /* the route alone is enough to return to */ }
  return undefined;
}
/** Called as the operator moves between screens and as the page is put away. */
export function noteWorkspaceSession(route: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, now = Date.now()) {
  // A session that works out of sight keeps the place it was left at: another window may have opened another chat since.
  if (sessionResting()) return;
  const stored = readWorkspaceSessions(storage), id = windowSessionId() || stored.activeId;
  if (!id || !ROUTE.test(route) || !stored.sessions.some(item => item.id === id)) return;
  const target = openTarget(route, storage);
  write(storage, { ...stored, sessions: stored.sessions.map(item => item.id === id ? { id: item.id, name: item.name, startedAt: item.startedAt, lastAt: now, route, ...(target ? { target } : {}) } : item) });
}
