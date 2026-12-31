import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { datasetExportNote, datasetLicenceTerms } from '../../contracts/datasetLicences';
import { datasetRevisionKey, WORLD_DATASET_RECORD_CONTRACT } from '../worldBankMemory';
import type { WorldDatasetSpec } from './catalog';
import type { DatasetManifest } from './datasetStore';

/** The one shape every World Map dataset revision takes in Unified Memory (plan section 4): one source per revision
 * whose text is the file manifest (names, sizes, SHA-256, URLs, publication dates; never the file contents) and one
 * `dataset_revision` record with the licence terms and coverage. Producers: `world-dataset-intake` (source) and
 * `world-dataset-project` (records and figures). A revision the operator deleted is never written again. */

type Store = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject'>;

export const fmt = (value: number) => Math.round(value).toLocaleString('en-US');

export function datasetRevision(store: Pick<Store, 'getWorldMemoryObject'>, spec: WorldDatasetSpec, manifest: DatasetManifest) {
  const key = datasetRevisionKey(spec.id, manifest.revision);
  const kept = store.getWorldMemoryObject(canonicalObjectId(key), true);
  return { key, kept, withdrawn: Boolean(kept?.deletedAt), complete: Boolean(kept && !kept.deletedAt && kept.metadata?.complete === true && typeof kept.metadata.originSourceId === 'string') };
}

export function ingestDatasetSource(store: Store, spec: WorldDatasetSpec, manifest: DatasetManifest, opening: string) {
  const licence = datasetLicenceTerms(spec.licence);
  const key = datasetRevisionKey(spec.id, manifest.revision);
  const files = manifest.files.map(file => `- ${file.name}: ${fmt(file.bytes)} bytes, SHA-256 ${file.sha256}, from ${file.url}${file.lastModified ? `, published ${file.lastModified}` : ''}`);
  const ingress = store.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `world-dataset:${spec.id}:${manifest.revision}`, producerId: 'world-dataset-intake', originClass: 'raw_observation',
    packet: { id: key, title: `${spec.title} · revision ${manifest.revision}`, sourceApp: 'world-map', sourceKind: 'dataset_import', scopeKey: spec.id, sensitivity: 'public',
      text: [`${spec.title}, revision ${manifest.revision} (fetched ${manifest.fetchedAt}). ${opening}`, `Publisher: ${spec.attribution}. Licence: ${licence.name} ${licence.url}. ${datasetExportNote(licence)}`,
        'Files as received (kept in the World Map dataset store, not in this record):', ...files].join('\n'),
      tags: ['world-dataset', spec.id], labels: ['World Map', 'Dataset revision', spec.publisher],
      // Versions of one dataset are one source of support, never several independent ones.
      metadata: { schemaVersion: 1, recordContract: WORLD_DATASET_RECORD_CONTRACT, dependencyGroupKey: `world-dataset:${spec.id}`, datasetFiles: manifest, licenceTerms: licence, publishedAt: manifest.publishedAt || manifest.fetchedAt,
        provenance: { source: spec.attribution, licence: licence.name } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error(`${spec.title} did not receive a Memory source receipt.`);
  return sourceId;
}

export function datasetRevisionObject(spec: WorldDatasetSpec, manifest: DatasetManifest, sourceId: string, input: { complete: boolean; description: string; coverage: Record<string, unknown>; geography: Record<string, unknown> }): WorldMemoryPromotionObjectInput {
  const licence = datasetLicenceTerms(spec.licence);
  return { clientRef: 'dataset', object: { canonicalKey: datasetRevisionKey(spec.id, manifest.revision), kind: 'dataset', subtype: 'dataset_revision', displayLabel: `${spec.title} · revision ${manifest.revision}`,
    description: `${input.description} ${datasetExportNote(licence)}`, sensitivity: 'public', epistemicClass: 'source_observation', identifiers: { worldDataset: spec.id },
    metadata: { sourceApp: 'world-map', originSourceId: sourceId, recordContract: WORLD_DATASET_RECORD_CONTRACT, complete: input.complete, coverage: input.coverage, datasetFiles: manifest, licenceTerms: licence,
      dataset: { datasetId: spec.id, revision: manifest.revision, publisher: spec.publisher, sourceUrl: spec.publisherUrl, attribution: spec.attribution, licence: spec.licence, licenceUrl: spec.licenceUrl,
        licenceSeen: spec.licenceSeen, retrievedAt: manifest.fetchedAt, geography: input.geography } } } as WorldMemoryPromotionObjectInput['object'] };
}

export function commitDatasetBatch(store: Store, spec: WorldDatasetSpec, manifest: DatasetManifest, sourceId: string, part: string, objects: WorldMemoryPromotionObjectInput[], relations: WorldMemoryPromotionRelationInput[]) {
  return store.commitWorldMemoryPromotionBatch({ producerId: 'world-dataset-project', originSourceId: sourceId, idempotencyKey: `world-dataset-project:${spec.id}:${manifest.revision}:${part}`, objects, relations },
    { clientSubmission: false });
}
