/** Renderer keys are not canonical object IDs. This builds exact candidates for the
 * destination's server recheck; it grants no relation access or export approval. */
type GraphNode = { id?: unknown; isDecorative?: boolean; entity?: { metadata?: Record<string, unknown> } };
type GraphLink = { source?: unknown; target?: unknown; isVisualAffinity?: boolean; isInferred?: boolean;
  connection?: { id?: string; direction?: string; status?: string; relationType?: string; metadata?: Record<string, unknown> } };
export type MapLayerRelationCandidate = {
  relationId: string; sourceObjectId: string; targetObjectId: string; direction: 'directed' | 'symmetric';
  relationType: string; status: 'draft' | 'verified';
};
const endpoint = (value: unknown) => typeof value === 'string' ? value :
  value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' ? value.id : undefined;

export function mapLayerRelationCandidates(nodes: readonly GraphNode[], links: readonly GraphLink[]) {
  const canonical = new Map<string, string>(), ambiguous = new Set<string>();
  for (const node of nodes) {
    const key = endpoint(node.id), objectId = node.entity?.metadata?.worldMemoryNodeId;
    if (node.isDecorative || !key || typeof objectId !== 'string' || !objectId) continue;
    if (canonical.has(key) && canonical.get(key) !== objectId) ambiguous.add(key);
    canonical.set(key, objectId);
  }
  for (const key of ambiguous) canonical.delete(key);
  const relations = new Map<string, MapLayerRelationCandidate>(), conflicting = new Set<string>();
  let excluded = 0;
  for (const link of links) {
    const fromKey = endpoint(link.source), toKey = endpoint(link.target);
    const from = fromKey ? canonical.get(fromKey) : undefined, to = toKey ? canonical.get(toKey) : undefined;
    const held = link.connection;
    if (!from || !to || from === to || link.isVisualAffinity || link.isInferred || !held?.id ||
        held.metadata?.canonicalRelationId !== held.id || held.metadata?.textMatch === true ||
        (held.direction !== 'directed' && held.direction !== 'symmetric') ||
        (held.status !== 'draft' && held.status !== 'verified') || !held.relationType) { excluded++; continue; }
    const candidate = { relationId: held.id, sourceObjectId: from, targetObjectId: to,
      direction: held.direction, relationType: held.relationType, status: held.status } satisfies MapLayerRelationCandidate;
    const prior = relations.get(held.id);
    if (prior && (prior.sourceObjectId !== from || prior.targetObjectId !== to || prior.direction !== held.direction ||
      prior.relationType !== held.relationType || prior.status !== held.status)) conflicting.add(held.id);
    relations.set(held.id, candidate);
  }
  for (const id of conflicting) relations.delete(id);
  return { candidates: [...relations.values()], excluded: excluded + conflicting.size };
}
