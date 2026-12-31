import fs from 'node:fs';
import path from 'node:path';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { commitDatasetBatch, datasetRevision, datasetRevisionObject, fmt, ingestDatasetSource } from './datasetRecords';
import type { WorldDatasetSpec } from './catalog';
import type { DatasetManifest } from './datasetStore';

/** Tectonic plates (PB2002, owner request 28 Nov 2026: "tectonic plates ... if they aren't there"). Each plate is one
 * `tectonic_plate` location record; each boundary segment is a `borders` link between its two plates, marked as a
 * subduction zone where the source says so. The boundary lines are drawn from the kept file, not from Memory. */

export type PlateBoundary = { name: string; plateA: string; plateB: string; subduction: boolean; points: number[] };
export type Plate = { code: string; name: string; objectId: string };
export type PlateSet = { revision: string; plates: Plate[]; boundaries: PlateBoundary[] };

export const PLATE_KEY = (code: string) => `tectonic-plate:${code}`;
const CODE = /^[A-Za-z]{2,3}$/;

export function readPlateSet(directory: string, revision: string): PlateSet {
  const boundaries = JSON.parse(fs.readFileSync(path.join(directory, 'PB2002_boundaries.json'), 'utf8'));
  const polygons = JSON.parse(fs.readFileSync(path.join(directory, 'PB2002_plates.json'), 'utf8'));
  const plates = new Map<string, Plate>();
  for (const feature of polygons.features || []) {
    const code = String(feature?.properties?.Code || ''), name = String(feature?.properties?.PlateName || code);
    if (CODE.test(code) && !plates.has(code)) plates.set(code, { code, name, objectId: canonicalObjectId(PLATE_KEY(code)) });
  }
  const lines: PlateBoundary[] = [];
  for (const feature of boundaries.features || []) {
    const props = feature?.properties || {}, coords = feature?.geometry?.type === 'LineString' ? feature.geometry.coordinates : [];
    if (!Array.isArray(coords) || coords.length < 2) continue;
    lines.push({ name: String(props.Name || ''), plateA: String(props.PlateA || ''), plateB: String(props.PlateB || ''), subduction: String(props.Type || '').toLowerCase() === 'subduction',
      points: coords.flatMap((point: number[]) => [Math.round(point[0] * 1e3) / 1e3, Math.round(point[1] * 1e3) / 1e3]) });
  }
  return { revision, plates: [...plates.values()].sort((a, b) => a.name.localeCompare(b.name)), boundaries: lines };
}

type Store = Parameters<typeof commitDatasetBatch>[0];
export async function retainPlateRevision(store: Store, input: { spec: WorldDatasetSpec; manifest: DatasetManifest; directory: string }, pause: () => Promise<void>) {
  const { spec, manifest } = input;
  const revision = datasetRevision(store, spec, manifest);
  if (revision.withdrawn) return { status: 'withdrawn', datasetKey: revision.key };
  if (revision.complete) return { status: 'kept', replayed: true, datasetObjectId: revision.kept!.id };
  const set = readPlateSet(input.directory, manifest.revision);
  const subductions = set.boundaries.filter(line => line.subduction).length;
  const sourceId = ingestDatasetSource(store, spec, manifest, `${fmt(set.plates.length)} plates and ${fmt(set.boundaries.length)} boundary segments (${fmt(subductions)} subduction zones).`);
  const coverage = { plates: set.plates.length, boundaries: set.boundaries.length, subductions };
  const record = (complete: boolean) => datasetRevisionObject(spec, manifest, sourceId, { complete, coverage,
    description: `${spec.title}, revision ${manifest.revision}: ${fmt(coverage.plates)} plates, ${fmt(coverage.boundaries)} boundary segments. ${spec.gives}`, geography: { precision: 'line', placement: 'publisher coordinates' } });
  const first = commitDatasetBatch(store, spec, manifest, sourceId, 'dataset-open', [record(false)], []);
  if (!first.objects.find(entry => entry.clientRef === 'dataset')) throw Error(`${spec.title} revision record was not admitted.`);
  await pause();
  const common = { sourceApp: 'world-map', originSourceId: sourceId, datasetId: spec.id, revision: manifest.revision, attribution: spec.attribution };
  const objects: WorldMemoryPromotionObjectInput[] = set.plates.map(plate => ({ clientRef: 'plate:' + plate.code, object: { canonicalKey: PLATE_KEY(plate.code), kind: 'location', subtype: 'tectonic_plate',
    displayLabel: `${plate.name} Plate`.slice(0, 220), description: `Tectonic plate ${plate.name} (${plate.code}) in Bird's PB2002 model.`, sensitivity: 'public', epistemicClass: 'source_observation',
    identifiers: { pb2002Plate: plate.code }, metadata: common } as WorldMemoryPromotionObjectInput['object'] }));
  const known = new Set(set.plates.map(plate => plate.code)), seen = new Set<string>();
  const relations: WorldMemoryPromotionRelationInput[] = [];
  for (const line of set.boundaries) {
    if (!known.has(line.plateA) || !known.has(line.plateB) || line.plateA === line.plateB) continue;
    const key = `${line.plateA}:${line.plateB}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const segments = set.boundaries.filter(other => other.plateA === line.plateA && other.plateB === line.plateB);
    relations.push({ clientRef: 'borders:' + key, sourceRef: 'plate:' + line.plateA, targetRef: 'plate:' + line.plateB, relation: { relationType: 'borders',
      description: `The ${line.plateA} and ${line.plateB} plates meet along ${segments.length} boundary segment${segments.length === 1 ? '' : 's'}${segments.some(other => other.subduction) ? ', including a subduction zone' : ''} (PB2002).`,
      evidence: [{ text: `PB2002 boundary ${line.name}.` }], metadata: { sourceApp: 'world-map', basis: 'source_listing', datasetId: spec.id, revision: manifest.revision, segments: segments.length, subduction: segments.some(other => other.subduction) } } });
  }
  commitDatasetBatch(store, spec, manifest, sourceId, 'plates', objects, relations);
  await pause();
  commitDatasetBatch(store, spec, manifest, sourceId, 'dataset-complete', [record(true)], []);
  return { status: 'kept', sourceId, ...coverage };
}
