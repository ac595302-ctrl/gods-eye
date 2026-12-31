import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { canonicalWorldMemoryRelationKey } from '../../../unified-memory/runtime/worldMemoryEngine';
import { registryCanonicalKey } from '../../../../platform/memory/server/hierarchy/admissionLinker';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { countryCanonicalKey, countryCode } from '../../../../shared/countryIdentity';
import { PLACE_CONCEPT_REGISTRY_VERSION, PLACE_CONCEPT_TARGETS, PLACE_CONCEPTS_UNRESOLVED, type PlaceConceptTarget } from '../../../../shared/placeConceptRegistry';

/** Joins each curated news place topic to the registry place it names, with a `refers_to` link (owner, 28 Nov 2026:
 * sub-entities form their own connections). Articles are tagged with the topic ("Japan"); the link carries them to the
 * country or city record, its parents and figures, so "news about Tehran" reaches Tehran and, through the hierarchy, Iran.
 * Identity by stable identifier only (src/shared/placeConceptRegistry.ts); no names are matched. The table is the link's
 * source record (one per table version). Links whose table entry changed or was removed are withdrawn. Runs at quiet
 * moments with the dataset intake; a few dozen reads and writes, idempotent. Nothing here calls a model. */

type Store = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject' | 'getWorldMemoryRelation' | 'getWorldMemorySourceById' | 'listWorldMemoryRelations' | 'deleteWorldMemoryRelation' | 'upsertWorldMemoryRelation'>;
/** The link's own ID (the store's: `wmrel_` and its canonical key's SHA-256): read whatever its review state, so a link an
 * operator rejected or archived is never written again over that decision. */
const linkId = (topicId: string, placeId: string) => `wmrel_${createHash('sha256').update(canonicalWorldMemoryRelationKey({ sourceObjectId: topicId, targetObjectId: placeId, relationType: 'refers_to' })).digest('hex').slice(0, 24)}`;
export const PLACE_TOPIC_KEY = (conceptId: string) => `upstream:location:canonical-news-concept:${conceptId}`;
export const placeTargetKey = (target: PlaceConceptTarget) => target.registry === 'iso3166_1_alpha3'
  ? countryCanonicalKey(countryCode({ alpha3: target.code, registry: 'naturalearth', code: target.code }))
  : registryCanonicalKey('geonames', target.id);
const describe = (target: PlaceConceptTarget) => target.registry === 'iso3166_1_alpha3' ? `the country with ISO 3166-1 alpha-3 code ${target.code}` : `${target.name} (${target.country}), GeoNames ${target.id}`;

export type PlaceConceptLinkResult = { linked: number; unchanged: number; withdrawn: number; topicsNotInMemory: number; placesNotInMemory: string[]; unresolved: number };

export function linkPlaceConcepts(store: Store): PlaceConceptLinkResult {
  const result: PlaceConceptLinkResult = { linked: 0, unchanged: 0, withdrawn: 0, topicsNotInMemory: 0, placesNotInMemory: [], unresolved: Object.keys(PLACE_CONCEPTS_UNRESOLVED).length };
  const wanted: Array<{ conceptId: string; topicId: string; placeId: string; target: PlaceConceptTarget }> = [];
  for (const [conceptId, target] of Object.entries(PLACE_CONCEPT_TARGETS)) {
    const topic = store.getWorldMemoryObject(canonicalObjectId(PLACE_TOPIC_KEY(conceptId)));
    if (!topic) { result.topicsNotInMemory += 1; continue; }
    const place = store.getWorldMemoryObject(canonicalObjectId(placeTargetKey(target)));
    if (!place) { result.placesNotInMemory.push(conceptId); continue; }
    wanted.push({ conceptId, topicId: topic.id, placeId: place.id, target });
  }
  // Each pass: one lookup per link by its own ID (any review state). The scan for links a changed table no longer names
  // runs only once per table version (its source record does not exist yet): the intake runs this at every quiet pass,
  // and listing every topic's links each time held the backend about 4 s (native, 28 Nov 2026).
  const keep = new Set(wanted.map(item => `${item.topicId}>${item.placeId}`)), have = new Set<string>();
  const sourceKey = `place-concept-registry:v${PLACE_CONCEPT_REGISTRY_VERSION}`, newVersion = !store.getWorldMemorySourceById(sourceKey);
  const topicIds = newVersion ? Object.keys({ ...PLACE_CONCEPT_TARGETS, ...PLACE_CONCEPTS_UNRESOLVED }).map(id => canonicalObjectId(PLACE_TOPIC_KEY(id))) : [];
  for (const topicId of topicIds) {
    // A topic has hundreds of tagged articles; the text filter keeps the read to its few refers_to links.
    const relations = (store.listWorldMemoryRelations({ objectIds: [topicId], query: 'refers', limit: 50 }) as { relations: Array<{ id: string; relationType: string; sourceObjectId: string; targetObjectId: string; metadata?: Record<string, unknown> }> }).relations;
    for (const relation of relations) {
      if (relation.relationType !== 'refers_to' || relation.sourceObjectId !== topicId || relation.metadata?.basis !== 'place-concept-registry') continue;
      const key = `${relation.sourceObjectId}>${relation.targetObjectId}`;
      if (keep.has(key)) { have.add(key); continue; }
      store.deleteWorldMemoryRelation(relation.id, 'place_concept_registry_changed');
      result.withdrawn += 1;
    }
  }
  const missing = wanted.filter(item => !have.has(`${item.topicId}>${item.placeId}`) && !store.getWorldMemoryRelation(linkId(item.topicId, item.placeId)));
  result.unchanged = wanted.length - missing.length;
  // (Unchanged includes links a review rejected or archived: they are left as decided.)
  if (!missing.length) return result;
  const ingress = store.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `place-concept-registry:v${PLACE_CONCEPT_REGISTRY_VERSION}`, producerId: 'place-concept-registry', originClass: 'raw_observation',
    packet: { id: sourceKey, title: `News place topics and the registry places they name · version ${PLACE_CONCEPT_REGISTRY_VERSION}`,
      sourceApp: 'world-map', sourceKind: 'dataset_import', scopeKey: 'place-concept-registry', sensitivity: 'public',
      text: ['Which registry place each curated news place topic names, by stable identifier (a reviewed table in the app, src/shared/placeConceptRegistry.ts).',
        ...Object.entries(PLACE_CONCEPT_TARGETS).map(([id, target]) => `- ${id}: ${describe(target)}`),
        'Not linked (no single registry place):', ...Object.entries(PLACE_CONCEPTS_UNRESOLVED).map(([id, why]) => `- ${id}: ${why}`)].join('\n'),
      tags: ['place-concept-registry'], labels: ['World Map', 'Reference table'],
      metadata: { schemaVersion: 1, registryVersion: PLACE_CONCEPT_REGISTRY_VERSION },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('The place topic table did not receive a Memory source receipt.');
  store.commitWorldMemoryPromotionBatch({ producerId: 'place-concept-links', originSourceId: sourceId,
    // Bounded key (the store refuses more than 180 characters): the version and a hash of the topics linked now.
    idempotencyKey: `place-concept-links:v${PLACE_CONCEPT_REGISTRY_VERSION}:${createHash('sha256').update(missing.map(item => item.conceptId).join(',')).digest('hex').slice(0, 32)}`, objects: [],
    relations: missing.map(item => ({ clientRef: `refers_to:${item.conceptId}`, sourceRef: item.topicId, targetRef: item.placeId, relation: { relationType: 'refers_to', status: 'verified',
      description: `The news place topic "${item.conceptId}" names ${describe(item.target)}.`,
      evidence: [{ text: `Reviewed table entry ${item.conceptId} -> ${describe(item.target)} (version ${PLACE_CONCEPT_REGISTRY_VERSION}).` }],
      metadata: { sourceApp: 'world-map', basis: 'place-concept-registry', registryVersion: PLACE_CONCEPT_REGISTRY_VERSION, target: item.target } } })) } as any, { clientSubmission: false });
  // Admission writes links as drafts. Each table entry is a reviewed identity decision, so its link is marked verified:
  // the shared scope read follows only verified refers_to links, never a draft another producer proposes.
  for (const item of missing) {
    const written = store.getWorldMemoryRelation(linkId(item.topicId, item.placeId)) as { id: string; status?: string } | null;
    if (written && written.status !== 'verified') store.upsertWorldMemoryRelation({ id: written.id, sourceObjectId: item.topicId, targetObjectId: item.placeId, relationType: 'refers_to', status: 'verified' });
  }
  result.linked = missing.length;
  return result;
}
