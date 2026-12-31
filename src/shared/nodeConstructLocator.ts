/** A construct navigation target contains identifiers only. The destination
 * reopens the exact record under current Memory policy. Keep this module
 * independent of geometry codecs and renderer dependencies. */
export type NodeConstructLaunch = {
  recordId: string;
  sourceId: string;
  namespace: string;
  action: 'open' | 'refine';
};

function locatorPart(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= limit;
}

export function parseNodeConstructLaunch(value: unknown): NodeConstructLaunch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).length !== 4 ||
      !['recordId', 'sourceId', 'namespace', 'action'].every(key => Object.hasOwn(value, key))) return null;
  const {recordId, sourceId, namespace, action} = value as Record<string, unknown>;
  if (!locatorPart(recordId, 180) || !locatorPart(sourceId, 300) || !locatorPart(namespace, 100) ||
      (action !== 'open' && action !== 'refine')) return null;
  return {recordId, sourceId, namespace, action};
}

export function isNodeConstruct(record: {subtype?: string | null; metadata?: Record<string, unknown>}): boolean {
  return record.subtype === 'node_construct' || record.metadata?.sourceApp === 'node-scenes';
}
