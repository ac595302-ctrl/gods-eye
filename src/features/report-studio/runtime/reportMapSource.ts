import { retainedAppRecordRef } from '../../../platform/memory/adapter/appDataReceiver';
import { sourcePolicyExpiry } from '../../../platform/memory/adapter/sourcePolicy';
import { canonicalParentPinSchema, sameCanonicalSourceVersions, type CanonicalParentPin } from '../../../shared/canonicalParentPins';
import type { WorldMemoryObject, WorldMemoryPolicyEnvelope, WorldMemorySource } from '../../../types/worldMemory';
import type { RetainedOriginal } from '../../../platform/workspace/shared/originals';

export const MAP_SOURCE_UNAVAILABLE = 'The saved map source changed or is unavailable. Check its current version and access in Unified Files.';
export const MAP_OBJECT_ID = /^wmobj_[a-f0-9]{24}$/;

type Detail = {
  object: WorldMemoryObject;
  selectedSource?: string;
  selectedSourceRecord?: WorldMemorySource;
  sourceHasMore?: boolean;
  sources?: { source: WorldMemorySource }[];
  sourceFile?: RetainedOriginal | null;
};

/** As in canonical handoff, ordinary app records have their producer as their
 * default scope. An empty grant, private record or unknown policy cannot be
 * reused. Restricted export permits an explicit local operator action only. */
type LocalPurpose = 'report-studio' | 'world-map';
function canUseLocally(source: WorldMemorySource, fromSituation: boolean, purpose: LocalPurpose) {
  const policy = source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope | undefined;
  if (!policy || policy.version !== 1 || policy.approvedBy !== 'server_policy_v1' ||
      !Number.isFinite(Date.parse(policy.approvedAt)) || !['public', 'internal'].includes(policy.sensitivity) ||
      !['allowed', 'restricted'].includes(policy.exportPolicy) ||
      !['indefinite', '1_year', '30_days'].includes(policy.retention) ||
      !Array.isArray(policy.allowedApplications) || !(policy.allowedApplications.includes(purpose)
        || (purpose === 'world-map' && policy.allowedApplications.includes('world-map-views'))
        || (policy.allowedApplications.length === 1 && (policy.allowedApplications[0] === source.sourceApp
          || (fromSituation && policy.allowedApplications[0] === 'world-map-views')))) ||
      (policy.expiresAt != null && !Number.isFinite(Date.parse(policy.expiresAt)))) return false;
  const expiry = sourcePolicyExpiry(policy);
  return !expiry || Date.parse(expiry) > Date.now();
}

/** A map capture and a saved view are both one-source adapter records. Resolve
 * the selected source, policy, original receipt and version in one snapshot.
 * Receipt IDs in prose, a model response or an import never authorize a read. */
async function readOneMapSource(recordId: string, feature: string, subtype: string, signal: AbortSignal,
  expected?: CanonicalParentPin, fetcher: typeof fetch = fetch, purpose: LocalPurpose = 'report-studio') {
  signal.throwIfAborted();
  if (!MAP_OBJECT_ID.test(recordId) || (expected && expected.objectId !== recordId)) throw Error(MAP_SOURCE_UNAVAILABLE);
  const response = await fetcher('/api/world-memory/records/' + encodeURIComponent(recordId), {
    signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw Error(MAP_SOURCE_UNAVAILABLE);
  const { object, selectedSource, selectedSourceRecord: source, sources, sourceHasMore, sourceFile } = await response.json() as Detail;
  const ref = object && retainedAppRecordRef(object);
  // Only one dependency is recognized here. A capture with the optional
  // operator title is a derived record of exactly one saved view.
  const parentRows = object?.metadata?.parentRecords;
  const sourceRows = source?.metadata?.parentRecords;
  let situationParent: CanonicalParentPin | undefined;
  if (parentRows !== undefined || sourceRows !== undefined) {
    if (feature !== 'world-map-captures' || subtype !== 'map_capture'
      || !Array.isArray(parentRows) || parentRows.length !== 1 || !Array.isArray(sourceRows) || sourceRows.length !== 1)
      throw Error(MAP_SOURCE_UNAVAILABLE);
    const a = canonicalParentPinSchema.safeParse(parentRows[0]);
    const b = canonicalParentPinSchema.safeParse(sourceRows[0]);
    if (!a.success || !b.success || !MAP_OBJECT_ID.test(a.data.objectId) || a.data.objectId === recordId ||
        a.data.sources.length !== 1 || a.data.objectId !== b.data.objectId || a.data.revision !== b.data.revision ||
        !sameCanonicalSourceVersions(a.data.sources, b.data.sources)) throw Error(MAP_SOURCE_UNAVAILABLE);
    situationParent = a.data;
  }
  if (!ref || ref.recordId !== recordId || object.subtype !== subtype || object.deletedAt ||
      object.quarantineStatus !== 'clear' || !['unreviewed', 'verified'].includes(object.reviewStatus) ||
      !['public', 'internal'].includes(object.sensitivity) || object.metadata.privateTurn === true ||
      object.metadata.sourceApp !== feature ||
      !source || !source.metadata || source.metadata.privateTurn === true ||
      source.id !== selectedSource || source.id !== ref.sourceId || sourceHasMore !== false ||
      sources?.length !== 1 || sources[0].source?.id !== source.id ||
      source.deletedAt || source.quarantineStatus !== 'clear' || !['public', 'internal'].includes(source.sensitivity) ||
      source.sourceKind !== 'app_data' || source.sourceApp !== feature || source.metadata.recordType !== subtype ||
      !canUseLocally(source, !!situationParent, purpose) || ref.namespace !== 'saved-file-' + source.contentHash ||
      object.metadata.librarySourceRevision !== source.contentHash) throw Error(MAP_SOURCE_UNAVAILABLE);
  const pin = canonicalParentPinSchema.parse({
    objectId: recordId, revision: object.revision, sources: [{ sourceId: source.id, version: source.contentHash }],
  });
  if (expected && (expected.revision !== pin.revision || !sameCanonicalSourceVersions(expected.sources, pin.sources)))
    throw Error(MAP_SOURCE_UNAVAILABLE);
  return { object, ref, pin, source, sourceFile, situationParent };
}

export async function readMapSource(recordId: string, feature: string, subtype: string, signal: AbortSignal,
  expected?: CanonicalParentPin, fetcher: typeof fetch = fetch, purpose: LocalPurpose = 'report-studio') {
  const result = await readOneMapSource(recordId, feature, subtype, signal, expected, fetcher, purpose);
  const parent = result.situationParent;
  if (parent) await readOneMapSource(parent.objectId, 'world-map-views', 'app_snapshot', signal, parent, fetcher, purpose);
  signal.throwIfAborted();
  return result;
}
