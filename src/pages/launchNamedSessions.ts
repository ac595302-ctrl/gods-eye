import { readWorkspaceSessions } from '../platform/sessions/workspaceSessions';
import type { LaunchSession } from './launchSessionIndex';

/** The operator's own named sessions, newest first. */
export function namedSessions(storage: Pick<Storage, 'getItem'>): LaunchSession[] {
  return readWorkspaceSessions(storage).sessions.map(item => ({ key: 'session:' + item.id, title: item.name, detail: '', kind: 'session' as const, updatedAt: item.lastAt, route: item.route, ...(item.target ? { target: item.target } : {}) }));
}
