import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';
import { registryCanonicalKey } from '../../../../platform/memory/server/hierarchy/admissionLinker';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { countryCanonicalKey, countryCode } from '../../../../shared/countryIdentity';
import { commitDatasetBatch, datasetRevision, datasetRevisionObject, fmt, ingestDatasetSource } from './datasetRecords';
import { SliceSizer, pauseAfter } from '../../../../platform/memory/server/sliceSizer';
import type { WorldDatasetSpec } from './catalog';
import type { DatasetManifest } from './datasetStore';
import { OutlineIndex, type Outline } from './naturalEarth';
import type { PointLayer } from './pointLayers';

/** Per-place figures from a point dataset (airports, power plants, conflict events), written to the place records they
 * describe (hierarchy contract section 6: an observation attaches to the record it describes; nothing is copied to a
 * parent or child). Each figure is a calculation over the publisher's rows and says so: its method names the rows
 * counted and how each row was placed.
 *
 * Placing a row: the publisher's own place code first (OurAirports `iso_region`, WRI's ISO 3166-1 alpha-3 country),
 * otherwise the Natural Earth outline its position lies in. A row outside every outline (at sea, or in a gap) is
 * counted as unplaced for that level, never snapped to the nearest place. One `describes` link per place and dataset
 * revision carries all of that revision's figures for the place (`observations`). */

type Store = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject'>;

export interface PlaceObservation { measure: string; label: string; value: number; unit: string; period: string | null; aggregation: 'additive' | 'non_additive'; basis: 'calculation'; approximate?: boolean; note?: string }
export interface PlaceFigures { objectId: string; level: 'country' | 'region'; label: string; observations: PlaceObservation[]; placedBy: Record<string, number> }

export interface PlaceResolver {
  countryRecord(iso3: string | null): string | null;
  regionRecord(geonamesId: string | null): string | null;
  regionByIso31662(code: string | null): Outline | null;
  locateRegion(lng: number, lat: number): Outline | null;
  locateCountry(lng: number, lat: number): Outline | null;
  iso2to3(iso2: string): string | null;
}

/** Joins outlines to Memory places by code only: a country by ISO 3166-1 alpha-3, a division by its GeoNames ID. */
export function createPlaceResolver(store: Pick<Store, 'getWorldMemoryObject'>, countries: Outline[], regions: Outline[], countryInfo: string): PlaceResolver {
  const regionIndex = new OutlineIndex(regions), countryIndex = new OutlineIndex(countries);
  const byIso2 = new Map<string, string>();
  for (const line of countryInfo.split(/\r?\n/)) { const f = line.split('\t'); if (/^[A-Z]{2}$/.test(f[0] || '') && /^[A-Z]{3}$/.test(f[1] || '')) byIso2.set(f[0], f[1]); }
  const byIso31662 = new Map<string, Outline>();
  for (const region of regions) if (region.iso3166_2 && !byIso31662.has(region.iso3166_2)) byIso31662.set(region.iso3166_2, region);
  const live = new Map<string, string | null>();
  const record = (objectId: string) => {
    if (!live.has(objectId)) { const found = store.getWorldMemoryObject(objectId); live.set(objectId, found && !found.deletedAt ? found.id : null); }
    return live.get(objectId)!;
  };
  return {
    countryRecord: iso3 => iso3 && /^[A-Z]{3}$/.test(iso3) ? record(canonicalObjectId(countryCanonicalKey(countryCode({ alpha3: iso3, registry: 'naturalearth', code: iso3 })))) : null,
    regionRecord: geonamesId => geonamesId ? record(canonicalObjectId(registryCanonicalKey('geonames', geonamesId))) : null,
    regionByIso31662: code => code ? byIso31662.get(code) || null : null,
    locateRegion: (lng, lat) => regionIndex.locate(lng, lat),
    locateCountry: (lng, lat) => countryIndex.locate(lng, lat),
    iso2to3: iso2 => byIso2.get(iso2) || null,
  };
}

export interface FigureRule {
  /** Observations for one place from the indexes of its rows. */
  observe(layer: PointLayer, rows: number[]): PlaceObservation[];
  /** The publisher's country code for a row as ISO 3166-1 alpha-3, when it gives one. */
  countryCode?(layer: PointLayer, row: number, resolver: PlaceResolver): string | null;
  /** The publisher's ISO 3166-2 code for a row, when it gives one. */
  regionCode?(layer: PointLayer, row: number): string | null;
  /** Plain words for what is counted, for the method line. */
  counted: string;
}

export async function placeFigures(layer: PointLayer, rule: FigureRule, resolver: PlaceResolver, pause: () => Promise<void>) {
  const places = new Map<string, { level: 'country' | 'region'; label: string; rows: number[]; placedBy: Record<string, number> }>();
  const unplaced = { country: 0, region: 0 }, notInMemory = { country: 0, region: 0 };
  const add = (objectId: string, level: 'country' | 'region', label: string, row: number, via: string) => {
    let entry = places.get(objectId);
    if (!entry) places.set(objectId, entry = { level, label, rows: [], placedBy: {} });
    entry.rows.push(row);
    entry.placedBy[via] = (entry.placedBy[via] || 0) + 1;
  };
  const step = pauseAfter(pause);
  for (let row = 0; row < layer.count; row++) {
    if (row % 64 === 0) await step();
    const lng = layer.lng[row], lat = layer.lat[row];
    // Division: the publisher's ISO 3166-2 code, else the outline the point lies in.
    const coded = rule.regionCode ? resolver.regionByIso31662(rule.regionCode(layer, row)) : null;
    const region = coded || resolver.locateRegion(lng, lat);
    if (!region) unplaced.region += 1;
    else {
      const id = resolver.regionRecord(region.geonamesId);
      if (id) add(id, 'region', region.name, row, coded ? 'publisher ISO 3166-2 code' : 'position inside the Natural Earth outline');
      else notInMemory.region += 1;
    }
    // Country: the publisher's code, else the outline the point lies in.
    const code = rule.countryCode?.(layer, row, resolver) || null;
    const country = code ? null : resolver.locateCountry(lng, lat);
    const iso3 = code || country?.countryIso3 || null;
    if (!iso3) { unplaced.country += 1; continue; }
    const id = resolver.countryRecord(iso3);
    if (id) add(id, 'country', country?.name || iso3, row, code ? 'publisher country code' : 'position inside the Natural Earth outline');
    else notInMemory.country += 1;
  }
  const figures: PlaceFigures[] = [];
  for (const [objectId, entry] of places) {
    await step();
    figures.push({ objectId, level: entry.level, label: entry.label, observations: rule.observe(layer, entry.rows), placedBy: entry.placedBy });
  }
  return { figures, unplaced, notInMemory };
}

const sum = (layer: PointLayer, rows: number[]) => rows.reduce((total, row) => total + (Number.isNaN(layer.size[row]) ? 0 : layer.size[row]), 0);
const byKind = (layer: PointLayer, rows: number[]) => {
  const groups = new Map<string, number[]>();
  for (const row of rows) { const kind = layer.kinds[layer.kind[row]]; const list = groups.get(kind); if (list) list.push(row); else groups.set(kind, [row]); }
  return groups;
};
const observation = (measure: string, label: string, value: number, unit: string, period: string | null): PlaceObservation => ({ measure, label, value, unit, period, aggregation: 'additive', basis: 'calculation' });

export const AIRPORT_LABELS: Record<string, string> = { large_airport: 'Large airports', medium_airport: 'Medium airports', small_airport: 'Small airports', heliport: 'Heliports', seaplane_base: 'Seaplane bases', balloonport: 'Balloon ports' };
export function airportRule(): FigureRule {
  return { counted: 'OurAirports rows that are not closed',
    regionCode: (layer, row) => layer.region[row], countryCode: (layer, row, resolver) => resolver.iso2to3(layer.country[row]),
    // No period: the count is as of the revision (its date is on the dataset record), so a newer revision replaces it.
    observe: (layer, rows) => [observation('airports.all', 'Open airports and airfields', rows.length, 'places', null),
      ...[...byKind(layer, rows)].sort(([a], [b]) => a.localeCompare(b)).map(([kind, list]) => observation(`airports.${kind}`, AIRPORT_LABELS[kind] || kind, list.length, 'places', null))] };
}
export function powerPlantRule(): FigureRule {
  return { counted: 'Global Power Plant Database rows', countryCode: (layer, row) => /^[A-Z]{3}$/.test(layer.country[row]) ? layer.country[row] : null,
    observe: (layer, rows) => [observation('power_plants.count', 'Power plants listed', rows.length, 'plants', 'as of 2021'),
      observation('power_plants.capacity_mw', 'Listed generating capacity', Math.round(sum(layer, rows) * 10) / 10, 'MW', 'as of 2021'),
      ...[...byKind(layer, rows)].sort(([, a], [, b]) => sum(layer, b) - sum(layer, a)).map(([fuel, list]) =>
        observation(`power_plants.capacity_mw.${fuel.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, `Capacity: ${fuel}`, Math.round(sum(layer, list) * 10) / 10, 'MW', 'as of 2021'))] };
}
export function conflictEventRule(firstYear: number, lastYear: number, recentYears = 5): FigureRule {
  return { counted: 'UCDP GED events',
    observe: (layer, rows) => {
      const first = firstYear;
      const out = [observation('ucdp.events', 'Organised violence events', rows.length, 'events', `${first}-${lastYear}`),
        observation('ucdp.deaths_best', 'Deaths (best estimate)', sum(layer, rows), 'deaths', `${first}-${lastYear}`)];
      for (let year = lastYear; year > lastYear - recentYears; year--) {
        const list = rows.filter(row => layer.year[row] === year);
        if (!list.length) continue;
        out.push(observation('ucdp.events', 'Organised violence events', list.length, 'events', String(year)), observation('ucdp.deaths_best', 'Deaths (best estimate)', sum(layer, list), 'deaths', String(year)));
      }
      return out;
    } };
}

export function populationRule(resolution: string): FigureRule {
  return { counted: `Kontur population hexagons (H3 resolution ${resolution})`,
    observe: (layer, rows) => [{ ...observation('population.kontur', 'Population (Kontur grid)', Math.round(sum(layer, rows)), 'people', '2023'), approximate: true,
      note: `Sum of the H3 resolution-${resolution} hexagons whose centre lies in this place; a hexagon on a border counts wholly for one side.` }] };
}

export type PointDatasetRetention =
  | { status: 'kept'; replayed: boolean; sourceId: string; datasetObjectId: string; places: number; unplaced: { country: number; region: number }; notInMemory: { country: number; region: number } }
  | { status: 'withdrawn'; datasetKey: string };

/** The dataset-revision record first (marked incomplete), then the figures in slices, then the record marked complete:
 * a revision whose record is complete is never written again; an incomplete one is finished on the next run. */
export async function retainPointDataset(store: Store, input: { spec: WorldDatasetSpec; manifest: DatasetManifest; layer: PointLayer; rule: FigureRule; resolver: PlaceResolver },
  pause: () => Promise<void>): Promise<PointDatasetRetention> {
  const { spec, manifest, layer, rule } = input;
  const revision = datasetRevision(store, spec, manifest);
  if (revision.withdrawn) return { status: 'withdrawn', datasetKey: revision.key };
  if (revision.complete) {
    const coverage = (revision.kept!.metadata!.coverage || {}) as any;
    return { status: 'kept', replayed: true, sourceId: String(revision.kept!.metadata!.originSourceId), datasetObjectId: revision.kept!.id, places: Number(coverage.places || 0),
      unplaced: coverage.unplaced || { country: 0, region: 0 }, notInMemory: coverage.notInMemory || { country: 0, region: 0 } };
  }
  const { figures, unplaced, notInMemory } = await placeFigures(layer, rule, input.resolver, pause);
  const sourceId = ingestDatasetSource(store, spec, manifest, `${fmt(layer.count)} rows placed on the map, ${fmt(layer.unplaced)} without a usable position.`);
  const coverage = { rows: layer.count, unplacedRows: layer.unplaced, places: figures.length, countries: figures.filter(figure => figure.level === 'country').length,
    regions: figures.filter(figure => figure.level === 'region').length, unplaced, notInMemory, kinds: layer.kinds };
  const record = (complete: boolean) => datasetRevisionObject(spec, manifest, sourceId, { complete, coverage,
    description: `${spec.title}, revision ${manifest.revision}: ${fmt(layer.count)} rows on the map; figures for ${fmt(coverage.countries)} countries and ${fmt(coverage.regions)} first-level divisions, `
      + `each a count over the publisher's rows. ${spec.gives}`,
    geography: { precision: 'point', placement: 'publisher code, else Natural Earth 1:10m outline' } });
  const first = commitDatasetBatch(store, spec, manifest, sourceId, 'dataset-open', [record(false)], []);
  const datasetObjectId = first.objects.find(entry => entry.clientRef === 'dataset')?.object.id;
  if (!datasetObjectId) throw Error(`${spec.title} revision record was not admitted.`);
  // Slices follow a 40 ms target (sliceSizer.ts); each commit's key is its first figure's place, so a rerun after a
  // stop replays the same commits whatever size the slices had.
  const sizer = new SliceSizer({ start: 8, max: 120 });
  for (let index = 0; index < figures.length;) {
    await pause();
    index += sizer.take(figures, index, slice => {
    const relations = slice.map((figure): WorldMemoryPromotionRelationInput => {
      const head = figure.observations.slice(0, 3).map(item => `${item.label}: ${fmt(item.value)}${item.unit === 'MW' ? ' MW' : ''}`).join('; ');
      const via = Object.entries(figure.placedBy).map(([how, count]) => `${fmt(count)} by ${how}`).join(', ');
      return { clientRef: `describes:${figure.objectId}`, sourceRef: datasetObjectId, targetRef: figure.objectId, relation: { relationType: 'describes',
        description: `${spec.title}, revision ${manifest.revision}, ${figure.label}: ${head} (calculation over ${rule.counted}; rows placed ${via}).`,
        evidence: [{ text: `${rule.counted} placed in ${figure.label}: ${via}.` }],
        metadata: { sourceApp: 'world-map', basis: 'calculation', describes: { level: figure.level }, method: { counted: rule.counted, placedBy: figure.placedBy },
          observations: figure.observations, datasetId: spec.id, revision: manifest.revision } } };
    });
    commitDatasetBatch(store, spec, manifest, sourceId, `figures:${slice[0].objectId}:${slice.length}`, [], relations);
    });
  }
  await pause();
  commitDatasetBatch(store, spec, manifest, sourceId, 'dataset-complete', [record(true)], []);
  return { status: 'kept', replayed: false, sourceId, datasetObjectId, places: figures.length, unplaced, notInMemory };
}
