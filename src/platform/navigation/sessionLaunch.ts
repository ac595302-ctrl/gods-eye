/** IDs only. Destinations re-read their existing owner and current access policy. */
export type SessionLaunch =
  | { kind: 'map'; workspaceId: string }
  | { kind: 'construct'; recordId: string; sourceId: string; namespace: string }
  | { kind: 'research'; conversationId: string };
const boundedId = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f]/.test(value);
export function readSessionLaunch(value: unknown): SessionLaunch | undefined {
  if (!value || typeof value !== 'object') return;
  const item = value as Record<string, unknown>;
  if (item.kind === 'map' && boundedId(item.workspaceId, 200)) return { kind: 'map', workspaceId: item.workspaceId };
  if (item.kind === 'construct' && boundedId(item.recordId, 180) && boundedId(item.sourceId, 300) && boundedId(item.namespace, 100)) return { kind: 'construct', recordId: item.recordId, sourceId: item.sourceId, namespace: item.namespace };
  if (item.kind === 'research' && typeof item.conversationId === 'string' && /^[a-f0-9-]{36}$/i.test(item.conversationId)) return { kind: 'research', conversationId: item.conversationId };
}
export function sessionLaunchProps(routeId: string, state: unknown): Record<string, unknown> {
  if (routeId === 'analytics' && state && typeof state === 'object' && Object.hasOwn(state, 'analyticsOutput')) {
    return { analyticsOutput: (state as Record<string, unknown>).analyticsOutput };
  }
  const target = readSessionLaunch(state && typeof state === 'object' ? (state as Record<string, unknown>).sessionLaunch : undefined);
  if (routeId === 'neural-map' && target?.kind === 'map') return { initialWorkspaceId: target.workspaceId };
  if (routeId === 'neural-map' && target?.kind === 'construct') return { nodeConstruct: { recordId: target.recordId, sourceId: target.sourceId, namespace: target.namespace, action: 'open' } };
  if (routeId === 'intel-search' && target?.kind === 'research') return { launchData: { conversationId: target.conversationId } };
  return {};
}
