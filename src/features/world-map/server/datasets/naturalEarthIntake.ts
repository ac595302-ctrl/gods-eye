import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { registryCanonicalKey } from '../../../../platform/memory/server/hierarchy/admissionLinker';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { countryCanonicalKey, countryCode } from '../../../../shared/countryIdentity';
import type { WorldDatasetSpec } from './catalog';
import { commitDatasetBatch, datasetRevision, datasetRevisionObject, fmt, ingestDatasetSource } from './datasetRecords';
import type { DatasetManifest } from './datasetStore';
import type { Outline } from './naturalEarth';
import { SliceSizer, pauseAfter } from '../../../../platform/memory/server/sliceSizer';

/** Natural Earth codes onto the place records they describe: a division's ISO 3166-2 code, Wikidata ID and outline ID
 * (joined by its GeoNames ID), a country's Wikidata ID and outline ID (joined by its ISO 3166-1 alpha-3 code). A record
 * keeps its own label, kind and review state; Natural Earth is added as a supporting source. An outline without a
 * GeoNames ID, or whose place is not in Memory, is counted, never matched by name. The outlines themselves are drawn
 * from the retained file (worldLayerCache.ts); they are not copied into Memory. */

type Store = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject' | 'upsertWorldMemoryObjects'>;

export async function retainNaturalEarthRevision(store: Store, input: { spec: WorldDatasetSpec; manifest: DatasetManifest; countries: Outline[]; regions: Outline[] }, pause: () => Promise<void>) {
  const { spec, manifest } = input;
  const revision = datasetRevision(store, spec, manifest);
  if (revision.withdrawn) return { status: 'withdrawn' as const, datasetKey: revision.key };
  if (revision.complete) return { status: 'kept' as const, replayed: true, coverage: revision.kept!.metadata!.coverage as Record<string, unknown> };
  const sourceId = ingestDatasetSource(store, spec, manifest, `${fmt(input.countries.length)} country and ${fmt(input.regions.length)} state/province outlines with their codes.`);
  const coverage = { countryOutlines: input.countries.length, regionOutlines: input.regions.length, countriesMatched: 0, regionsMatched: 0, unchanged: 0,
    countriesWithoutCode: 0, regionsWithoutGeoNamesId: 0, countriesNotInMemory: 0, regionsNotInMemory: 0 };
  const updates: Array<Record<string, unknown>> = [];
  const plan = (outline: Outline, objectId: string | null, level: 'country' | 'region') => {
    const existing = objectId ? store.getWorldMemoryObject(objectId) : null;
    if (!existing || existing.deletedAt) { coverage[level === 'country' ? 'countriesNotInMemory' : 'regionsNotInMemory'] += 1; return; }
    if ((existing.metadata?.naturalEarth as { revision?: string } | undefined)?.revision === manifest.revision) { coverage.unchanged += 1; return; }
    coverage[level === 'country' ? 'countriesMatched' : 'regionsMatched'] += 1;
    updates.push({ id: existing.id, canonicalKey: existing.canonicalKey, kind: existing.kind, subtype: existing.subtype, displayLabel: existing.displayLabel,
      identifiers: { naturalEarth: outline.id, ...(outline.iso3166_2 && level === 'region' ? { iso3166_2: outline.iso3166_2 } : {}), ...(outline.wikidata ? { wikidata: outline.wikidata } : {}) },
      metadata: { naturalEarth: { revision: manifest.revision, outlineId: outline.id, type: outline.type, areaKm2: outline.areaKm2,
        labelPoint: outline.label ? { lng: outline.label[0], lat: outline.label[1], note: 'Natural Earth label position, not a measured centre' } : null } } });
  };
  // Reading each record is a cold page read on a large store: plan in time-boxed steps too.
  const step = pauseAfter(pause);
  for (const outline of input.countries) {
    await step();
    if (!outline.countryIso3) { coverage.countriesWithoutCode += 1; continue; }
    plan(outline, canonicalObjectId(countryCanonicalKey(countryCode({ alpha3: outline.countryIso3, registry: 'naturalearth', code: outline.countryIso3 }))), 'country');
  }
  for (const outline of input.regions) {
    await step();
    if (!outline.geonamesId) { coverage.regionsWithoutGeoNamesId += 1; continue; }
    plan(outline, canonicalObjectId(registryCanonicalKey('geonames', outline.geonamesId)), 'region');
  }
  const sizer = new SliceSizer({ start: 8, max: 300 });
  for (let index = 0; index < updates.length;) {
    await pause();
    index += sizer.take(updates, index, slice => store.upsertWorldMemoryObjects(slice as any, { sourceId }));
  }
  await pause();
  commitDatasetBatch(store, spec, manifest, sourceId, 'dataset', [datasetRevisionObject(spec, manifest, sourceId, { complete: true, coverage,
    description: `${spec.title}, revision ${manifest.revision}: codes added to ${fmt(coverage.countriesMatched)} countries and ${fmt(coverage.regionsMatched)} states and provinces `
      + `(${fmt(coverage.regionsWithoutGeoNamesId)} outlines have no GeoNames ID and ${fmt(coverage.regionsNotInMemory)} name a place not in Memory). The outlines are drawn on the map from the retained file.`,
    geography: { precision: 'outline', scale: '1:10m', levels: ['country', 'region'] } })], []);
  return { status: 'kept' as const, replayed: false, coverage };
}
