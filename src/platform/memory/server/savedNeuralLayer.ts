import type Database from 'better-sqlite3';
import type { WorldMemoryIngressEnvelopeV2, WorldMemoryObject } from '../../../types/worldMemory';
import { memoryMapLayerSchema, MEMORY_MAP_LAYER_FEATURE } from '../../../shared/memoryMapLayer';
import { memoryRecordType } from '../../../shared/memoryRecordPresentation';
import { recordPlaceFrom } from '../../../shared/memoryRecordPlaces';
import { sourceMetadataAnchor } from '../../../shared/worldMetadataAnchor';
import { canonicalParentPinSchema } from '../../../shared/canonicalParentPins';
import { savedPlacePage, savedPlaces, MAX_SAVED_PLACES, type PlaceRequest } from '../../../shared/savedNeuralPlaces';
import type { IntelRuntimeStore } from './intelRuntimeStore';
import type { WorldMemoryReadService } from './worldMemoryReadService';
import { requireGraphInput, selectionProof } from './graphSelectionProof';

const revisionOf = (item: WorldMemoryObject) => typeof item.metadata.canonicalRevisionId === 'string' ? item.metadata.canonicalRevisionId : '';

/** Only canonical metadata, never graph x/y, short labels, relationship hints
 * or a client's proposal. Preserve region and review warnings for mentions. */
export function savedPlacement(item: WorldMemoryObject, articles: Map<string, unknown>) {
  const point = sourceMetadataAnchor(item.metadata, 'geographic');
  const base = { id: item.id, type: memoryRecordType(item), label: item.displayLabel };
  if (point.coordinate) return { ...base, lat: point.coordinate.lat, lng: point.coordinate.lng, basis: 'Recorded source coordinates' };
  if (point.state !== 'unlocated') return null;
  const revision = revisionOf(item);
  const place = recordPlaceFrom(item, revision ? articles.get(revision) : item.metadata.articlePlace);
  if (!place) return null;
  return { ...base, lat: place.lat, lng: place.lng, approximate: place.precision === 'region', needsReview: place.needsReview,
    basis: 'Place mentioned in the source · ' + place.label + ' (' + place.precision + ')' };
}

// Called both before staging and inside the existing publication transaction.
// Prior pins, source lifecycle, policy and identity are never client grants.
function resolvePlaces(store: IntelRuntimeStore, records: PlaceRequest[]) {
  requireGraphInput(records.length > 0 && records.length <= MAX_SAVED_PLACES, 422);
  const db = (store as unknown as { db: Pick<Database.Database, 'prepare'> }).db;
  const proof = selectionProof(db, { version: 2, stage: 'prepare', origin: 'neural-map', destination: 'world-map',
    purpose: 'display', scope: 'investigative', records, relations: [] }, Date.now());
  const objects = store.listWorldMemoryObjectsByIds(records.map(row => row.objectId));
  const byId = new Map(objects.map(item => [item.id, item]));
  const revisions = objects.map(revisionOf).filter(Boolean);
  const articles = store.readCanonicalNewsRevisionPlaces(revisions);
  const edited = db.prepare(`SELECT 1 FROM intel_world_memory_entity_edits WHERE object_id=?
    UNION ALL SELECT 1 FROM intel_world_memory_annotation_resets WHERE object_id=? LIMIT 1`);
  const current = db.prepare(`SELECT 1 FROM intel_news_articles a
    CROSS JOIN intel_news_memory_projections p ON p.revision_id=a.current_revision_id AND p.projection_policy='candidate_only'
    WHERE a.id=? AND a.current_revision_id=? AND p.world_memory_source_id=? AND p.status='projected'
    AND p.promoted_at IS NOT NULL AND coalesce(p.review_status,'')!='rejected' LIMIT 1`);
  const result = records.map(row => {
    const item = byId.get(row.objectId);
    requireGraphInput(item && item.revision === row.expectedRevision && item.quarantineStatus === 'clear'
      && ['verified', 'unreviewed'].includes(item.reviewStatus) && ['public', 'internal'].includes(item.sensitivity)
      && !edited.get(item.id, item.id) && !item.canonicalKey.startsWith('operator-entity:'));
    const meta = proof.metadata(JSON.stringify(item.metadata));
    const witness = proof.witness(row, meta, null, false);
    requireGraphInput(!witness.originals.length && !meta.accountId && !meta.privatePositions && !meta.packetId, 403);
    if (revisionOf(item) || item.subtype === 'news_article') {
      requireGraphInput(typeof meta.canonicalArticleId === 'string' && typeof meta.originSourceId === 'string' &&
        current.get(meta.canonicalArticleId, revisionOf(item), meta.originSourceId));
    }
    const placement = savedPlacement(item, articles);
    requireGraphInput(placement);
    return { placement, pin: { objectId: item.id, revision: item.revision, sources: witness.sourceIds } };
  });
  return savedPlaces.parse(result);
}

export async function prepareSavedPlaces(store: IntelRuntimeStore, reads: WorldMemoryReadService, input: unknown) {
  const records = savedPlacePage.parse(input);
  // Use the bounded background reader for the common, mostly unplaced case.
  const objects = (await reads.objectsByIds(records.map(row => row.objectId))).objects;
  const byId = new Map(objects.map(item => [item.id, item]));
  const revisions = objects.map(revisionOf).filter(Boolean);
  const mentions = revisions.length ? await reads.articlePlaces(revisions) : new Map<string, unknown>();
  const candidates = records.filter(row => {
    const item = byId.get(row.objectId);
    requireGraphInput(item && item.revision === row.expectedRevision);
    return !!savedPlacement(item, mentions);
  });
  return { checked: records.length, places: candidates.length ? store.withWorldMemoryReadSnapshot(() => resolvePlaces(store, candidates)) : [] };
}

export function checkSavedNeuralLayer(store: IntelRuntimeStore, packet: WorldMemoryIngressEnvelopeV2['packet']) {
  if (!packet.id?.startsWith('wm_app_data_world-map-layers_layer-neural-')) return;
  try {
    const body = JSON.parse(packet.text || '');
    const layer = memoryMapLayerSchema.parse(body.content.data);
    const pins = canonicalParentPinSchema.array().min(1).max(MAX_SAVED_PLACES).parse(packet.metadata?.parentRecordPins);
    requireGraphInput(packet.sourceApp === MEMORY_MAP_LAYER_FEATURE && body.feature === MEMORY_MAP_LAYER_FEATURE
      && packet.id === 'wm_app_data_' + MEMORY_MAP_LAYER_FEATURE + '_' + layer.id && layer.id === body.id
      && layer.from.feature === 'neural-map' && !layer.relations.length && !layer.notChecked
      && layer.records <= 5000 && layer.records === layer.placements.length + layer.unplaced
      && pins.length === layer.placements.length && new Set(pins.map(pin => pin.objectId)).size === pins.length);
    const actual = resolvePlaces(store, pins.map(pin => ({ objectId: pin.objectId, expectedRevision: pin.revision })));
    requireGraphInput(JSON.stringify(pins) === JSON.stringify(actual.map(item => item.pin))
      && JSON.stringify(layer.placements) === JSON.stringify(actual.map(item => item.placement)));
  } catch {
    throw Object.assign(Error('The saved locations or their access changed. Refresh the map and try again.'), { statusCode: 409 });
  }
}
