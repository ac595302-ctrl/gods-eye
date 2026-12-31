import {readNeuralWorkspaceIndex,workspaceDisplayNames} from '../features/neural-map/runtime/neuralWorkspaceIndex';
import {readSessionLaunch, type SessionLaunch} from '../platform/navigation/sessionLaunch';
import type {RetainedAppRecordRef} from '../platform/memory/adapter/appDataReceiver';
import type {ResearchProject, SavedResearchConversation} from '../shared/researchConversations';

export interface LaunchSession { key: string; title: string; detail: string; kind: 'session' | 'map' | 'construct' | 'research'; updatedAt?: number; target?: SessionLaunch; route?: string }
export function savedMapSessions(storage: Pick<Storage, 'getItem'>) {
  const index = readNeuralWorkspaceIndex(storage), labels = workspaceDisplayNames(index.workspaces);
  return { ...index, sessions: index.workspaces.map(item => ({ key: 'map:' + item.id, title: labels.get(item.id) || item.name, detail: item.hasConstruct ? 'Neural Map · saved construct linked' : 'Neural Map workspace', kind: 'map' as const, updatedAt: item.updatedAt, target: { kind: 'map' as const, workspaceId: item.id } })) };
}
export function savedConstructSessions(refs: RetainedAppRecordRef[]): LaunchSession[] {
  return refs.flatMap(ref => {
    const target = readSessionLaunch({ kind: 'construct', ...ref });
    return target ? [{ key: 'construct:' + ref.recordId, title: ref.title.replace(/^Node scene,\s*/, '') || 'Saved construct', detail: 'Unified Memory · opens in Neural Map', kind: 'construct' as const, target }] : [];
  });
}
export function savedResearchSessions(data: { projects: ResearchProject[]; conversations: SavedResearchConversation[] }): LaunchSession[] {
  const intel = new Set(data.projects.filter(project => project.workspace === 'Intel Search').map(project => project.id));
  return data.conversations.flatMap(chat => {
    const target = readSessionLaunch({ kind: 'research', conversationId: chat.id });
    if (!intel.has(chat.projectId) || chat.archived || !target) return [];
    const updatedAt = Date.parse(chat.updatedAt);
    return [{ key: 'research:' + chat.id, title: chat.title || 'Untitled research', detail: 'Intel Search chat', kind: 'research' as const, ...(Number.isFinite(updatedAt) ? { updatedAt } : {}), target }];
  }).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/** Resolve Resume from the feature's own persisted selection, not another saved copy. */
export function currentMapSession(storage: Pick<Storage, 'getItem'>): LaunchSession | undefined {
  const index = savedMapSessions(storage);
  return index.sessions.find(item => item.target?.kind === 'map' && item.target.workspaceId === index.activeId);
}
