import {noJson} from '../../../shared/noJson';
import type {NodeConstructLaunch} from '../../../shared/nodeConstructLocator';

/** A definite answer that a record can no longer be read. Network failures, timeouts and a busy server are not
 * denials: the caller retries them instead of hiding the construct. */
export class ConstructAccessDenied extends Error {}

const BY_IDS_BATCH = 200;

/** Session drafts are projections of canonical records, not durable grants. Every dependency is reread under the
 * current read policy, as the map reads them: deleted, merged-away, quarantined and rejected records, and records
 * with no live source left (a withdrawn source), are refused. Only the saved construct
 * itself goes through the operator handoff, to prove its retained source still backs it. This grants no model
 * processing or export.
 *
 * 23 Nov 2026: every dependency went through the handoff route, which refuses a whole batch when one record has no
 * direct source receipt (for example a person extracted from articles). Builds that used such records always showed
 * "Saved source access could not be verified". Reading a record does not need a handoff grant. */
export async function verifyConstructReadAccess(ids: readonly string[], signal: AbortSignal, request: typeof fetch = fetch, saved?: Pick<NodeConstructLaunch,'recordId'|'sourceId'>): Promise<void> {
  const records = [...new Set(ids)];
  if (records.length > 4096) throw new ConstructAccessDenied('Reopen this map from its sources: this session draft exceeds the 4,096-record access-check limit.');
  if (saved) await verifySavedConstruct(saved, signal, request);
  const dependencies = records.filter(id => id !== saved?.recordId);
  let missing = 0;
  for (let offset = 0; offset < dependencies.length; offset += BY_IDS_BATCH) {
    signal.throwIfAborted();
    const batch = dependencies.slice(offset, offset + BY_IDS_BATCH);
    const response = await request('/api/world-memory/objects/by-ids?ids=' + batch.map(encodeURIComponent).join(','), {credentials: 'same-origin', cache: 'no-store', signal});
    if (response.status === 401 || response.status === 403) throw new ConstructAccessDenied('This construct is hidden because its records can no longer be read. Restore access and retry, or clear this draft.');
    if (!response.ok) throw Error('Source access check failed with HTTP ' + response.status + '.');
    const value = await response.json();
    signal.throwIfAborted();
    const readable = new Set<string>();
    for (const object of Array.isArray(value.objects) ? value.objects : []) {
      if (typeof object?.id !== 'string' || object.deletedAt || (object.quarantineStatus && object.quarantineStatus !== 'clear') || object.reviewStatus === 'rejected' || object.sourceCount === 0) continue;
      readable.add(object.id);
    }
    missing += batch.filter(id => !readable.has(id)).length;
  }
  // A manual record may never have had a live source. Absence alone
  // cannot establish that a previously granted record was withdrawn.
  if (missing) {
    const count = missing === 1 ? 'One record is' : missing.toLocaleString() + ' records are';
    throw new ConstructAccessDenied(`${count} unavailable for Build. A record may lack a source, have lost its last live source or have been withdrawn, merged or rejected. Check the records and retry, or clear this draft.`);
  }
}

async function verifySavedConstruct(saved: Pick<NodeConstructLaunch,'recordId'|'sourceId'>, signal: AbortSignal, request: typeof fetch) {
  signal.throwIfAborted();
  const response = await request('/api/world-memory/handoff', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({version: 1, origin: 'neural-map', intent: 'open', destination: 'neural-map', records: [{objectId: saved.recordId}]}),
  });
  if (response.status >= 500 || response.status === 408 || response.status === 429) throw Error('Source access check failed with HTTP ' + response.status + '.');
  const value = await response.json().catch(noJson);
  signal.throwIfAborted();
  const item = Array.isArray(value.items) ? value.items.find((entry: {objectId?: string}) => entry?.objectId === saved.recordId) : undefined;
  if (!response.ok || !item?.sourceIds?.some((source: {sourceId: string}) => source.sourceId === saved.sourceId)) {
    throw new ConstructAccessDenied('This saved construct is unavailable. Its original source access could not be verified.');
  }
}

export function sceneReadIds(scene: import('../../../components/nodeEngine/nodeScene').NodeScene | undefined | null): string[] {
  const ids = new Set<string>();
  for (const node of scene?.nodes || []) if (node.ref.kind === 'record') ids.add(node.ref.id);
  for (const part of scene?.cloud?.parts || []) if (part.ref.kind === 'record') ids.add(part.ref.id);
  return [...ids];
}
