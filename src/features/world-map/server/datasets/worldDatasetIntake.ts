import fs from 'node:fs';
import path from 'node:path';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { WORLD_DATASETS, worldDataset, type WorldDatasetId, type WorldDatasetSpec } from './catalog';
import type { WorldDatasetStore } from './datasetStore';
import { readGeoNamesRevision, retainGeoNamesRevision } from './geonamesIntake';
import { readKonturHexes } from './konturPopulation';
import { BoundedJsonTtlCache } from '../../../../platform/cache/server/boundedJsonTtlCache';
import type { Box } from './boxedPieces';
import { readNaturalEarthOutlines, type Outline, type OutlineDetail, type OutlineLevel } from './naturalEarth';
import { locateOutline, outlineFilesReady, readDrawnOutlines, writeOutlineFiles } from './outlineFiles';
import { retainNaturalEarthRevision } from './naturalEarthIntake';
import { airportRule, conflictEventRule, createPlaceResolver, populationRule, powerPlantRule, retainPointDataset, type PlaceResolver } from './placeFigures';
import { readAirports, readConflictEvents, readPowerPlants, townsLayer, type PointLayer, type PointLayerId } from './pointLayers';
import { loadPointLayer, openPointLayer, pointRowsOf, savePointLayer, type PointRows } from './pointLayerDiskCache';
import { WIKIDATA_PLACES, type WikidataPlacePictures } from './wikidataPlaces';
import { linkPlaceConcepts } from './placeConceptLinks';
import { PLACE_CONCEPT_REGISTRY_VERSION } from '../../../../shared/placeConceptRegistry';
import { readCableSet, retainCableRevision, type CableSet } from './cableDataset';
import { readPlateSet, retainPlateRevision, type PlateSet } from './plateDataset';
import type { FetchUrl } from './datasetStore';
import { foldDatasetRepeats } from './datasetVersionFold';
import { datasetRevision } from './datasetRecords';
import { GEONAMES_COUNTRY_CONNECTION_VERSION, retainGeoNamesCountryConnections } from './geoCountryConnections';

/** World Map dataset intake: fetch each approved dataset (catalog.ts) into the original store, then write it to
 * Unified Memory in order: GeoNames places and parents, Natural Earth codes on those places, then the per-place
 * figures of the point datasets and the population grid. Each step is idempotent and skips a revision already kept,
 * so the job can stop at any slice and continue on the next run. One dataset at a time; slices wait for foreground
 * requests (`pause`). State per dataset is kept in `<dataset>/memory-state.json` for the status route.
 *
 * The same files feed the map layers (`WorldLayerCache`), read from compact copies beside each revision. No step calls a model; downloads happen only while intake is on. */

type Store = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject' | 'linkAdmittedWorldMemoryHierarchy' | 'linkWorldMemoryHierarchy' | 'readWorldMemoryHierarchyLinks' | 'closeWorldMemoryHierarchyLink'
  | 'upsertWorldMemoryObject' | 'upsertWorldMemoryObjects' | 'inWorldMemoryTransaction' | 'listWorldMemoryRelations' | 'deleteWorldMemoryRelation' | 'upsertWorldMemoryRelation' | 'getWorldMemoryRelation' | 'getWorldMemorySourceById'>
  & Partial<Pick<IntelRuntimeStore, 'setAutomaticCheckpoint' | 'datasetVersionSources' | 'datasetVersionTargets' | 'foldDatasetVersions'>>;

/** WAL size at which the run checkpoints in the archive worker before its next slice (commit checkpoints are off). */
const WAL_CHECKPOINT_BYTES = 128 * 1024 * 1024;

export interface DatasetMemoryState { datasetId: string; revision: string | null; state: 'not_fetched' | 'kept' | 'in_progress' | 'withdrawn' | 'failed' | 'waiting'; at: string; detail?: unknown; error?: string }

const ORDER: WorldDatasetId[] = ['geonames', 'naturalearth-admin', 'ourairports', 'wri-power-plants', 'ucdp-ged', 'kontur-population', 'submarine-cables', 'tectonic-plates'];
/** Datasets whose records stand on their own (no per-place figures), so they do not wait for the places. */
const PLACE_INDEPENDENT = new Set<WorldDatasetId>(['submarine-cables', 'tectonic-plates']);

interface OutlineSet { revision: string; countries: Outline[]; regions: Outline[] }

/** What the last views read stays for two quiet minutes, at most this much together (a map that moves asks again and
 * again). Everything else is read from files beside each revision, so nothing parsed stays with the server: one visit to
 * World Map left 88 MB of outlines, town names and events in it for eight hours (owner, 22 Dec 2026). */
const HELD_BYTES = 16 * 1024 * 1024, HELD_MS = 2 * 60_000;
type Limits = { features: number; vertices: number };

export class WorldLayerCache {
  private readonly held = new BoundedJsonTtlCache<{ revision: string; rows: PointRows }>({ maxEntries: 8, maxBytes: HELD_BYTES }, Date.now, (_key, item) => item.rows.bytes);
  private readonly parsing = new Map<PointLayerId, Promise<PointLayer>>();
  private readingOutlines: Promise<OutlineSet> | null = null;
  private writingOutlines: Promise<void> | null = null;
  constructor(private readonly files: WorldDatasetStore, private readonly pause: () => Promise<void>) {}

  revisionOf(id: WorldDatasetId) { return this.files.current(id)?.manifest.revision || null; }
  /** Nobody uses the map (src/server/power/idleMemory.ts), or its screen has closed. */
  release() { this.held.clear(); }
  stats() { return this.held.stats(); }

  /** Cables and landing stations of the kept revision. Read for each request: the map asks once and keeps the answer. */
  cables(): CableSet | null {
    const current = this.files.current('submarine-cables');
    return current && readCableSet(current.directory, current.manifest.revision);
  }

  /** Tectonic plates and boundaries of the kept revision. */
  plates(): PlateSet | null {
    const current = this.files.current('tectonic-plates');
    return current && readPlateSet(current.directory, current.manifest.revision);
  }

  /** Every outline at full precision, about 50 MB: for the intake, which lets it go after its pass. Never held here. */
  async outlineSet(): Promise<OutlineSet | null> {
    const current = this.files.current('naturalearth-admin');
    if (!current) return null;
    const set = await (this.readingOutlines ||= (async () => {
      const countries = readNaturalEarthOutlines(fs.readFileSync(path.join(current.directory, 'ne_10m_admin_0_countries.zip')), 'country');
      await this.pause();
      return { revision: current.manifest.revision, countries, regions: readNaturalEarthOutlines(fs.readFileSync(path.join(current.directory, 'ne_10m_admin_1_states_provinces.zip')), 'region') };
    })().finally(() => { this.readingOutlines = null; }));
    return set.revision === current.manifest.revision ? set : this.outlineSet();
  }

  /** The outlines as files beside their revision (outlineFiles.ts), written once. `again`: a damaged copy. */
  async outlineFiles(again = false) {
    const current = this.files.current('naturalearth-admin');
    if (!current) return null;
    const at = { directory: current.directory, revision: current.manifest.revision };
    if (again || !outlineFilesReady(at.directory)) await (this.writingOutlines ||= (async () => {
      const set = (await this.outlineSet())!;
      await writeOutlineFiles(at.directory, at.revision, { country: set.countries, region: set.regions }, this.pause);
    })().finally(() => { this.writingOutlines = null; }));
    return at;
  }
  private async fromOutlines<T>(read: (at: { directory: string; revision: string }) => T | null | undefined) {
    for (const again of [false, true]) {
      const at = await this.outlineFiles(again);
      if (!at) return null;
      const found = read(at);
      if (found) return { revision: at.revision, ...found };
    }
    throw Error('The kept outlines are not readable.');
  }
  drawnOutlines(level: OutlineLevel, detail: OutlineDetail, view: Box, limits: Limits) {
    return this.fromOutlines(at => readDrawnOutlines(at.directory, at.revision, level, detail, view, limits));
  }
  /** The division and country a position lies in, by outline (no snapping: at sea both are null). */
  locate(lng: number, lat: number) {
    return this.fromOutlines(at => {
      const region = locateOutline(at.directory, at.revision, 'region', lng, lat), country = locateOutline(at.directory, at.revision, 'country', lng, lat);
      return region === undefined || country === undefined ? null : { region, country };
    });
  }

  private pointFiles(id: PointLayerId) {
    const datasetId = id === 'airports' ? 'ourairports' : id === 'power-plants' ? 'wri-power-plants' : id === 'population' ? 'kontur-population' : id === 'towns' ? 'geonames' : 'ucdp-ged';
    const current = this.files.current(datasetId);
    // A population layer's revision names its resolution too ("<revision>:4").
    return current && { directory: current.directory, source: current.manifest.revision, revision: id === 'population' ? `${current.manifest.revision}:4` : current.manifest.revision,
      kept: path.join(current.directory, `.point-layer-${id}.v2.bin`), older: path.join(current.directory, `.point-layer-${id}.v1.bin`) };
  }

  /** Outlines and towns, which every opening of the map asks for, are ready to be read. */
  async prepare() {
    await this.outlineFiles();
    const towns = this.pointFiles('towns');
    if (towns && !fs.existsSync(towns.kept)) await this.pointLayer('towns');
  }

  /** The points of a layer for the map: numbers in memory, text read for the rows a view shows. */
  async pointRows(id: PointLayerId): Promise<PointRows | null> {
    const files = this.pointFiles(id);
    if (!files) return null;
    const kept = this.held.get(id);
    let rows = kept?.revision === files.revision ? kept.rows : openPointLayer(files.kept, files.revision);
    if (!rows) {
      const layer = await this.pointLayer(id);
      rows = openPointLayer(files.kept, files.revision) ?? (layer && pointRowsOf(layer, HELD_BYTES));
    }
    if (rows) this.held.set(id, { revision: files.revision, rows }, HELD_MS);
    return rows;
  }

  /** The whole layer with its text, for the intake; not held here. `population`: the coarse Kontur grid (resolution 4,
   * about 1,770 km² per hexagon) drawn as columns on the map; the per-place sums use the finer grid (resolution 6). */
  async pointLayer(id: PointLayerId): Promise<PointLayer | null> {
    const files = this.pointFiles(id);
    if (!files) return null;
    const { directory, source, revision, kept, older } = files;
    const running = this.parsing.get(id);
    if (running) { const layer = await running.catch(() => null); if (layer?.revision === revision) return layer; }
    // A parsed copy beside the revision loads in a fraction of the parse (pointLayerDiskCache.ts); written once after a
    // parse. A copy in the first format is read instead of parsing, rewritten in the compact one and removed.
    const parse = () => id === 'population' ? readKonturHexes(path.join(directory, 'kontur_population_20231101_r4.gpkg.gz'), source, '4', this.pause)
      : id === 'airports' ? Promise.resolve().then(() => readAirports(directory, source))
      : id === 'power-plants' ? Promise.resolve().then(() => readPowerPlants(directory, source))
      : id === 'towns' ? readGeoNamesRevision(directory, this.pause).then(parsed => townsLayer(parsed.cities, source))
      : readConflictEvents(directory, source, this.pause);
    const building = (async () => {
      const loaded = await loadPointLayer(kept, revision);
      if (loaded) { fs.rmSync(older, { force: true }); return loaded; }
      const parsed = (fs.existsSync(older) && await loadPointLayer(older, revision)) || await parse();
      try { savePointLayer(kept, parsed); fs.rmSync(older, { force: true }); } catch { /* the next start parses again */ }
      return parsed;
    })().finally(() => this.parsing.delete(id));
    this.parsing.set(id, building);
    return building;
  }
}

export class WorldDatasetIntake {
  private running: Promise<unknown> | null = null;
  /** `checkpoint` and `walBytes` (desktop app): during a run the main connection's commits skip their automatic WAL
   * checkpoint (on a cold or freshly cloned store one took 0.5-8 s inside a slice, measured 27 Nov 2026), and the archive
   * worker checkpoints off the main thread whenever the WAL passes 128 MB, and once at the end. Same pattern as the
   * per-source graph conversion (storage/sourceGraphs.ts). */
  constructor(private readonly deps: { store: () => Store; files: WorldDatasetStore; layers: WorldLayerCache; directory: string; pause: () => Promise<void>;
    checkpoint?: (signal: AbortSignal) => Promise<unknown>; walBytes?: () => number; log?: (line: Record<string, unknown>) => void;
    /** Reads per-cable details from the cable publisher (cableDataset.ts); without it the cable revision waits. */
    fetchUrl?: FetchUrl;
    /** Place pictures and positions from Wikidata, after the places are kept (wikidataPlaces.ts). */
    pictures?: () => WikidataPlacePictures }) {}

  private statePath(id: string) { return path.join(this.deps.directory, id, 'memory-state.json'); }
  memoryState(id: string): DatasetMemoryState | null { try { return JSON.parse(fs.readFileSync(this.statePath(id), 'utf8')); } catch { return null; } }
  private saveState(state: DatasetMemoryState) { fs.mkdirSync(path.dirname(this.statePath(state.datasetId)), { recursive: true }); fs.writeFileSync(this.statePath(state.datasetId), JSON.stringify(state, null, 1)); }

  status() {
    const usage = this.deps.files.usage();
    return { intake: this.deps.files.settings().intake, running: Boolean(this.running), datasets: WORLD_DATASETS.map(spec => {
      const current = this.deps.files.current(spec.id);
      return { id: spec.id, title: spec.title, publisher: spec.publisher, licence: spec.licence, licenceSeen: spec.licenceSeen, attribution: spec.attribution, gives: spec.gives,
        files: current ? { revision: current.manifest.revision, fetchedAt: current.manifest.fetchedAt, publishedAt: current.manifest.publishedAt, bytes: usage[spec.id] || 0 } : null,
        lastCheck: this.deps.files.lastCheck(spec.id)?.checkedAt || null, memory: this.memoryState(spec.id) };
    }), pictures: this.deps.pictures ? (() => { const state = this.deps.pictures!().state(); return { id: WIKIDATA_PLACES.id, title: WIKIDATA_PLACES.title, licence: WIKIDATA_PLACES.licence,
      attribution: WIKIDATA_PLACES.attribution, revision: state?.revision || null, done: state?.done || false, counts: state?.counts || null, prefetchLeft: state?.prefetch.length || 0 }; })() : null };
  }

  /** One pass over every dataset, until `signal` stops it. Returns whether work remains (an unfinished slice, a failed
   * fetch to retry, or a dataset waiting for one before it). */
  run(signal: AbortSignal): Promise<{ moreWork: boolean; results: Record<string, unknown> }> {
    if (this.running) return this.running as Promise<{ moreWork: boolean; results: Record<string, unknown> }>;
    const work = this.pass(signal).finally(() => { this.running = null; });
    this.running = work;
    return work;
  }

  private async pass(signal: AbortSignal) {
    const store = this.deps.store(), checkpoint = this.deps.checkpoint;
    if (!checkpoint) return this.passWith(signal, this.deps.pause);
    store.setAutomaticCheckpoint?.(false);
    try {
      return await this.passWith(signal, async () => {
        if ((this.deps.walBytes?.() ?? 0) > WAL_CHECKPOINT_BYTES && !signal.aborted) await checkpoint(signal).catch(() => undefined);
        await this.deps.pause();
      });
    } finally {
      // Whatever happened, the WAL is checkpointed off the main thread before commit checkpoints come back.
      await checkpoint(AbortSignal.timeout(180_000)).catch(() => undefined);
      store.setAutomaticCheckpoint?.(true);
    }
  }

  private async passWith(signal: AbortSignal, pause: () => Promise<void>) {
    const results: Record<string, unknown> = {};
    let moreWork = false;
    let resolver: PlaceResolver | null = null;
    const placeResolver = async () => {
      if (resolver) return resolver;
      const outlines = await this.deps.layers.outlineSet();
      const geonames = this.deps.files.current('geonames');
      if (!outlines || !geonames) return null;
      return resolver = createPlaceResolver(this.deps.store(), outlines.countries, outlines.regions, fs.readFileSync(path.join(geonames.directory, 'countryInfo.txt'), 'utf8'));
    };
    for (const id of ORDER) {
      if (signal.aborted) { moreWork = true; break; }
      const spec = worldDataset(id)!;
      const fetched = await this.deps.files.ensure(spec, signal);
      results[id] = { files: fetched.state };
      if (!fetched.manifest) { moreWork ||= fetched.state === 'failed'; this.note(spec, null, 'not_fetched', { files: fetched.state, reason: 'reason' in fetched ? fetched.reason : undefined }); continue; }
      const current = this.deps.files.current(id)!;
      const kept = this.memoryState(id);
      if (kept?.revision === current.manifest.revision && (kept.state === 'kept' || kept.state === 'withdrawn')) continue;
      // Places first: the figures and codes attach to place records, so they wait for GeoNames to be complete.
      if (!PLACE_INDEPENDENT.has(id) && id !== 'geonames' && this.memoryState('geonames')?.state !== 'kept') { this.note(spec, current.manifest.revision, 'waiting', { waitingFor: 'geonames' }); moreWork = true; continue; }
      if (!PLACE_INDEPENDENT.has(id) && !['geonames', 'naturalearth-admin'].includes(id) && this.memoryState('naturalearth-admin')?.state !== 'kept') { this.note(spec, current.manifest.revision, 'waiting', { waitingFor: 'naturalearth-admin' }); moreWork = true; continue; }
      this.note(spec, current.manifest.revision, 'in_progress');
      try {
        const result = await this.retain(spec, current, signal, placeResolver, pause);
        results[id] = { ...(results[id] as object), memory: result };
        if (result.status === 'stopped') { moreWork = true; this.note(spec, current.manifest.revision, 'in_progress', result); }
        else this.note(spec, current.manifest.revision, result.status === 'withdrawn' ? 'withdrawn' : 'kept', result);
      } catch (error) {
        moreWork = true;
        this.note(spec, current.manifest.revision, 'failed', undefined, error instanceof Error ? error.message : String(error));
      }
    }
    // Existing retained GeoNames revisions already have an administrative tree. Enrich their canonical country
    // records with the continent and neighbor fields in that same source, once per revision and contract version.
    if (!signal.aborted && this.memoryState('geonames')?.state === 'kept') {
      const geo = this.deps.files.current('geonames');
      if (geo && this.memoryState('geonames')?.revision === geo.manifest.revision) {
        const store = this.deps.store(), revision = datasetRevision(store, worldDataset('geonames')!, geo.manifest);
        const object = revision.kept, sourceId = String(object?.metadata?.originSourceId || '');
        if (revision.complete && object && object.metadata?.geoCountryConnectionVersion !== GEONAMES_COUNTRY_CONNECTION_VERSION && store.getWorldMemorySourceById(sourceId)) {
          try {
            const connections = await retainGeoNamesCountryConnections(store, { text: fs.readFileSync(path.join(geo.directory, 'countryInfo.txt'), 'utf8'), sourceId,
              revision: geo.manifest.revision, retrievedAt: geo.manifest.fetchedAt }, { pause, signal });
            moreWork ||= !connections.complete;
            if (connections.complete) store.upsertWorldMemoryObject({ ...object, metadata: { ...object.metadata, geoCountryConnectionVersion: GEONAMES_COUNTRY_CONNECTION_VERSION, countryConnections: connections.counts } });
            this.deps.log?.({kind: 'world-dataset-intake', dataset: 'geonames-country-connections', revision: geo.manifest.revision, state: connections.complete ? 'kept' : 'in_progress', ...connections.counts});
          } catch (error) {
            moreWork = true;
            this.deps.log?.({kind:'world-dataset-intake',dataset:'geonames-country-connections',revision:geo.manifest.revision,state:'failed',error:String(error).slice(0,200)});
          }
        }
      }
    }
    // What an earlier version of the same dataset said already is folded into the newest version's row (datasetVersionFold.ts).
    for (const id of ORDER) {
      if (signal.aborted) { moreWork = true; break; }
      const revision = this.deps.files.current(id)?.manifest.revision;
      if (!revision || this.memoryState(id)?.state !== 'kept' || this.memoryState(id)?.revision !== revision) continue;
      try {
        const fold = await foldDatasetRepeats(this.deps.store(), { datasetId: id, revision, stateFile: path.join(this.deps.directory, id, 'version-fold.json') }, { pause, signal });
        if (!fold) continue;
        moreWork ||= !fold.done;
        this.deps.log?.({ kind: 'world-dataset-intake', dataset: id, revision, state: fold.done ? 'versions-folded' : 'folding-versions', folded: fold.folded, rowsRemoved: fold.rowsRemoved });
      } catch (error) {
        moreWork = true;
        this.deps.log?.({ kind: 'world-dataset-intake', dataset: id, revision, state: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
      }
    }
    // The files the map opens with are written ahead: the first visit after a new revision read them for 4 to 9 s.
    if (!signal.aborted) await this.deps.layers.prepare().catch(() => undefined);
    // News place topics joined to the registry places they name, once the places are kept (a few dozen reads; links
    // only when a topic or place is new, or the reviewed table changed). Not reported as a dataset.
    if (!signal.aborted && this.memoryState('geonames')?.state === 'kept') {
      // Reported like a dataset (counts or failure), never silently dropped: a failure is retried on the next pass.
      try {
        const linked = linkPlaceConcepts(this.deps.store());
        if (linked.linked || linked.withdrawn) this.deps.log?.({ kind: 'world-dataset-intake', dataset: 'place-topics', state: 'kept', revision: `v${PLACE_CONCEPT_REGISTRY_VERSION}`, linked: linked.linked, withdrawn: linked.withdrawn });
      } catch (error) {
        this.deps.log?.({ kind: 'world-dataset-intake', dataset: 'place-topics', state: 'failed', revision: `v${PLACE_CONCEPT_REGISTRY_VERSION}`, failed: true });
        void error;
      }
    }
    // Pictures and positions once the places are kept; the photos themselves are fetched when a place is shown.
    if (this.deps.pictures && !signal.aborted && this.memoryState('geonames')?.state === 'kept' && this.deps.files.settings().intake === 'on') {
      try {
        const result = await this.deps.pictures().run(signal, pause);
        results[WIKIDATA_PLACES.id] = { files: 'query', memory: { status: result.status } };
        moreWork ||= result.moreWork;
        if (result.status !== 'stopped') this.deps.log?.({ kind: 'world-dataset-intake', dataset: WIKIDATA_PLACES.id, revision: this.deps.pictures().state()?.revision || null, state: result.status });
      } catch (error) {
        moreWork = true;
        results[WIKIDATA_PLACES.id] = { files: 'query', memory: { status: 'failed' } };
        this.deps.log?.({ kind: 'world-dataset-intake', dataset: WIKIDATA_PLACES.id, revision: null, state: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
      }
    }
    return { moreWork, results };
  }

  private async retain(spec: WorldDatasetSpec, current: NonNullable<ReturnType<WorldDatasetStore['current']>>, signal: AbortSignal, placeResolver: () => Promise<PlaceResolver | null>,
    pause: () => Promise<void>): Promise<any> {
    const store = this.deps.store(), input = { spec, manifest: current.manifest };
    if (spec.id === 'geonames') return retainGeoNamesRevision(store, { ...input, directory: current.directory }, { pause, signal });
    if (spec.id === 'submarine-cables') {
      if (!this.deps.fetchUrl) return { status: 'stopped', reason: 'Cable details need the dataset fetcher.' };
      return retainCableRevision(store, { ...input, directory: current.directory, fetchUrl: this.deps.fetchUrl }, signal, pause);
    }
    if (spec.id === 'tectonic-plates') return retainPlateRevision(store, { ...input, directory: current.directory }, pause);
    if (spec.id === 'naturalearth-admin') {
      const outlines = await this.deps.layers.outlineSet();
      if (!outlines) throw Error('Natural Earth outlines are not readable.');
      return retainNaturalEarthRevision(store, { ...input, countries: outlines.countries, regions: outlines.regions }, pause);
    }
    const resolver = await placeResolver();
    if (!resolver) throw Error('Places or outlines are not ready.');
    if (spec.id === 'kontur-population') {
      const layer = await readKonturHexes(path.join(current.directory, 'kontur_population_20231101_r6.gpkg.gz'), current.manifest.revision, '6', pause);
      return retainPointDataset(store, { ...input, layer, rule: populationRule('6'), resolver }, pause);
    }
    const layerId = spec.id === 'ourairports' ? 'airports' : spec.id === 'wri-power-plants' ? 'power-plants' : 'conflict-events';
    const layer = await this.deps.layers.pointLayer(layerId);
    if (!layer) throw Error(`${spec.title} is not readable.`);
    let firstYear = 9999, lastYear = 0;
    for (let index = 0; index < layer.count; index++) { const year = layer.year[index]; if (year) { if (year < firstYear) firstYear = year; if (year > lastYear) lastYear = year; } }
    const rule = spec.id === 'ourairports' ? airportRule() : spec.id === 'wri-power-plants' ? powerPlantRule() : conflictEventRule(firstYear, lastYear);
    return retainPointDataset(store, { ...input, layer, rule, resolver }, pause);
  }

  private note(spec: WorldDatasetSpec, revision: string | null, state: DatasetMemoryState['state'], detail?: unknown, error?: string) {
    const entry: DatasetMemoryState = { datasetId: spec.id, revision, state, at: new Date().toISOString(), ...(detail === undefined ? {} : { detail }), ...(error ? { error } : {}) };
    this.saveState(entry);
    if (state !== 'in_progress') this.deps.log?.({ kind: 'world-dataset-intake', dataset: spec.id, revision, state, ...(error ? { error: error.slice(0, 200) } : {}) });
  }
}
