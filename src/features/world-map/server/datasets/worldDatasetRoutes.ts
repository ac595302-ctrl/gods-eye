import { countryBaseline } from './countryBaseline';
import type { Express, RequestHandler } from 'express';
import { registryCanonicalKey } from '../../../../platform/memory/server/hierarchy/admissionLinker';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { countryCanonicalKey, countryCode } from '../../../../shared/countryIdentity';
import { worldDataset } from './catalog';
import type { WorldDatasetStore } from './datasetStore';
import { OUTLINE_DETAIL, type OutlineDetail } from './naturalEarth';
import { queryPointLayer } from './pointLayers';
import type { WorldDatasetIntake, WorldLayerCache } from './worldDatasetIntake';
import { TERRAIN_ATTRIBUTION, type TerrainTileCache } from './terrainTiles';
import { pointExposure } from './pointExposure';

/** World Map dataset routes: intake status and its switch, and the outline and point layers by view box. Layers are
 * public registry data drawn from the retained files; every response names its publisher, licence and revision.
 * Nothing here calls a model, and reads never start a download. */

const LIMITS = { outlines: { features: 600, vertices: 400_000 }, points: 3_000 };

function box(text: unknown) {
  const parts = String(text || '-180,-90,180,90').split(',').map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
  const [west, south, east, north] = parts;
  if (south < -90 || north > 90 || south >= north || west < -180 || west > 180 || east < -180 || east > 180) return null;
  return { west, south, east, north };
}

type PlaceLookup = { listWorldMemoryObjects(input: Record<string, unknown>): { exactMatches?: Array<{ id: string; displayLabel: string; kind: string; metadata?: Record<string, unknown> }> } };

/** The place record a searched name and point refer to: an exact label among Places whose kept point is within about
 * 50 km, the closest first. Nothing is matched by a similar name. */
export function placeNamedNear(store: PlaceLookup, name: string, lat: number, lng: number) {
  const matches = store.listWorldMemoryObjects({ query: name.slice(0, 120), collection: 'places', includeExactLabelMatches: true, exactMatchesOnly: true, includeTotal: false, limit: 8, policyProfile: 'operator-catalog' }).exactMatches || [];
  let best: { objectId: string; label: string; km: number } | null = null;
  for (const object of matches) {
    const metadata = (object.metadata || {}) as Record<string, any>;
    const point = typeof metadata.lat === 'number' && typeof metadata.lng === 'number' ? { lat: metadata.lat, lng: metadata.lng }
      : metadata.location && typeof metadata.location.lat === 'number' && typeof metadata.location.lng === 'number' ? metadata.location : null;
    if (!point || object.kind !== 'location') continue;
    const km = 6371 * 2 * Math.asin(Math.sqrt(Math.sin((point.lat - lat) * Math.PI / 360) ** 2 + Math.cos(lat * Math.PI / 180) * Math.cos(point.lat * Math.PI / 180) * Math.sin((point.lng - lng) * Math.PI / 360) ** 2));
    if (km <= 50 && (!best || km < best.km)) best = { objectId: object.id, label: object.displayLabel, km: Math.round(km * 10) / 10 };
  }
  return best;
}

export function registerWorldDatasetRoutes(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; intake: () => WorldDatasetIntake; files: () => WorldDatasetStore; layers: () => WorldLayerCache; store?: () => PlaceLookup; terrain?: () => TerrainTileCache }) {
  app.get('/api/world-map/datasets', deps.read, (_req, res) => { res.json(deps.intake().status()); });

  // Cables and landing stations, whole (about 15,000 route points): drawn once and kept by the map. Each carries the id
  // of its Unified Memory record, and `inMemory` says whether this revision's records are written yet.
  app.get('/api/world-map/layers/cables', deps.read, (_req, res) => {
    const spec = worldDataset('submarine-cables')!;
    let set;
    try { set = deps.layers().cables(); } catch (error) { return void res.status(500).json({ error: `Cable files could not be read: ${error instanceof Error ? error.message : error}` }); }
    if (!set) return void res.json({ state: 'not_fetched', reason: deps.files().settings().intake === 'off' ? 'World Map dataset intake is off.' : 'The cable files have not been fetched yet.', cables: [], landings: [] });
    const memory = deps.intake().memoryState(spec.id);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json({ state: 'ready', revision: set.revision, attribution: spec.attribution, licence: spec.licence, licenceNote: spec.licenceSeen.note, details: set.details,
      inMemory: memory?.revision === set.revision && memory.state === 'kept', cables: set.cables, landings: set.landings });
  });
  app.get('/api/world-map/layers/plates', deps.read, (_req, res) => {
    const spec = worldDataset('tectonic-plates')!;
    let set;
    try { set = deps.layers().plates(); } catch (error) { return void res.status(500).json({ error: `Plate files could not be read: ${error instanceof Error ? error.message : error}` }); }
    if (!set) return void res.json({ state: 'not_fetched', reason: deps.files().settings().intake === 'off' ? 'World Map dataset intake is off.' : 'The plate files have not been fetched yet.', plates: [], boundaries: [] });
    const memory = deps.intake().memoryState(spec.id);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.json({ state: 'ready', revision: set.revision, attribution: spec.attribution, licence: spec.licence, inMemory: memory?.revision === set.revision && memory.state === 'kept', plates: set.plates, boundaries: set.boundaries });
  });

  app.post('/api/world-map/datasets/intake', deps.mutate, (req, res) => {
    const intake = req.body?.intake;
    if (intake !== 'on' && intake !== 'off') return void res.status(400).json({ error: 'intake must be "on" or "off".' });
    deps.files().setIntake(intake);
    res.json(deps.intake().status());
  });

  app.get('/api/world-map/layers/outlines', deps.read, async (req, res) => {
    const level = req.query.level === 'region' ? 'region' : 'country';
    const detail = (OUTLINE_DETAIL.find(entry => entry.id === req.query.detail)?.id || 'globe') as OutlineDetail;
    const view = box(req.query.bbox);
    if (!view) return void res.status(400).json({ error: 'bbox is west,south,east,north in degrees.' });
    try {
      const set = await deps.layers().drawnOutlines(level, detail, view, LIMITS.outlines);
      if (!set && level === 'country') return void res.json(countryBaseline(view, LIMITS.outlines));
      if (!set) return void res.status(404).json({ error: 'Natural Earth outlines are not fetched yet.', state: 'not_fetched' });
      const spec = worldDataset('naturalearth-admin')!;
      // The rings are JSON text already: they go out as they lie in the file.
      const parts = [Buffer.from(`${JSON.stringify({ revision: set.revision, level, detail, attribution: spec.attribution, licence: spec.licence, vertices: set.vertices, truncated: set.truncated }).slice(0, -1)},"features":[`)];
      set.features.forEach(({ rings, geonamesId, ...outline }, index) => {
        const objectId = level === 'country'
          ? outline.countryIso3 ? canonicalObjectId(countryCanonicalKey(countryCode({ alpha3: outline.countryIso3, registry: 'naturalearth', code: outline.countryIso3 }))) : null
          : geonamesId ? canonicalObjectId(registryCanonicalKey('geonames', geonamesId)) : null;
        parts.push(Buffer.from(`${index ? ',' : ''}${JSON.stringify({ ...outline, level, objectId }).slice(0, -1)},"rings":`), rings, Buffer.from('}'));
      });
      parts.push(Buffer.from(']}'));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.type('json').send(Buffer.concat(parts));
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Outlines could not be read.' });
    }
  });

  /** The state/province and country a position lies in, by Natural Earth outline, with their Memory record IDs. */
  app.get('/api/world-map/places/at', deps.read, async (req, res) => {
    const lat = Number(req.query.lat), lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return void res.status(400).json({ error: 'lat and lng in degrees are required.' });
    try {
      // A searched name: the place record of that name near the point, if Memory keeps one.
      const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
      const place = name && deps.store ? placeNamedNear(deps.store(), name, lat, lng) : null;
      const found = await deps.layers().locate(lng, lat);
      if (!found) return void res.status(place ? 200 : 404).json(place ? { place, region: null, country: null } : { error: 'Natural Earth outlines are not fetched yet.', state: 'not_fetched' });
      const country = found.country, region = found.region;
      res.json({ revision: found.revision, attribution: worldDataset('naturalearth-admin')!.attribution, place,
        region: region ? { name: region.name, iso3166_2: region.iso3166_2, objectId: region.geonamesId ? canonicalObjectId(registryCanonicalKey('geonames', region.geonamesId)) : null } : null,
        country: country ? { name: country.name, countryIso3: country.countryIso3,
          objectId: country.countryIso3 ? canonicalObjectId(countryCanonicalKey(countryCode({ alpha3: country.countryIso3, registry: 'naturalearth', code: country.countryIso3 }))) : null } : null });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'The place could not be found.' });
    }
  });

  // Ground elevation for a located scene (Neural Map layer editing, Analytics): metres on a grid over the box, from
  // terrain tiles fetched for that box only and kept on disk (terrainTiles.ts). Any size up to the whole world (the zoom
  // drops until 16 tiles cover it); a box across 180 degrees is refused.
  app.get('/api/world-map/terrain', deps.read, async (req, res) => {
    const view = box(req.query.bbox);
    if (!view || !deps.terrain) return void res.status(400).json({ error: 'bbox is west,south,east,north in degrees.' });
    if (view.west >= view.east) return void res.status(400).json({ error: 'A terrain box does not cross 180 degrees.' });
    const owner = new AbortController();
    res.on('close', () => { if (!res.writableEnded) owner.abort(); });
    try {
      const grid = await deps.terrain().grid(view, Number(req.query.columns) || 128, owner.signal);
      const metres = new Int16Array(grid.metres.length);
      for (let index = 0; index < metres.length; index++) { const value = grid.metres[index]; metres[index] = Number.isNaN(value) ? -32768 : Math.max(-32767, Math.min(32767, Math.round(value))); }
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.json({ west: grid.west, south: grid.south, east: grid.east, north: grid.north, columns: grid.columns, rows: grid.rows, zoom: grid.zoom, tiles: grid.tiles, missingTiles: grid.missingTiles,
        min: Math.round(grid.min), max: Math.round(grid.max), encoding: 'int16le-metres', missing: -32768, metres: Buffer.from(metres.buffer).toString('base64'), attribution: TERRAIN_ATTRIBUTION });
    } catch (error) {
      if (!owner.signal.aborted) res.status(502).json({ error: error instanceof Error ? error.message : 'Elevation could not be read.' });
    }
  });

  // What the World data layers hold around a point (Weather panel, Ask Map): people, plants, airports, recent conflict.
  app.get('/api/world-map/layers/exposure', deps.read, async (req, res) => {
    const lat = Number(req.query.lat), lng = Number(req.query.lng), radiusKm = Number(req.query.radiusKm) || 50;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return void res.status(400).json({ error: 'lat and lng are degrees.' });
    try {
      const cache = deps.layers(), read = (id: 'population' | 'power-plants' | 'airports' | 'conflict-events') => cache.pointRows(id).then(layer => layer?.columns ?? null, () => null);
      const [population, plants, airports, conflict] = await Promise.all([read('population'), read('power-plants'), read('airports'), read('conflict-events')]);
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.json({ ...pointExposure(lat, lng, radiusKm, { population, 'power-plants': plants, airports, 'conflict-events': conflict }),
        sources: ['Kontur Population (CC BY 4.0)', 'WRI Global Power Plant Database v1.3.0 (CC BY 4.0)', 'OurAirports (public domain)', 'UCDP GED 26.1 (CC BY 4.0)'] });
    } catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'Exposure could not be read.' }); }
  });

  app.get('/api/world-map/layers/points/:layer', deps.read, async (req, res) => {
    const id = String(req.params.layer);
    if (id !== 'airports' && id !== 'power-plants' && id !== 'conflict-events' && id !== 'population' && id !== 'towns') return void res.status(404).json({ error: 'Unknown layer.' });
    const view = box(req.query.bbox);
    if (!view) return void res.status(400).json({ error: 'bbox is west,south,east,north in degrees.' });
    let areas: Array<NonNullable<ReturnType<typeof box>>> | undefined;
    if (req.query.areas !== undefined) {
      const parts = typeof req.query.areas === 'string' ? req.query.areas.split('|') : [];
      if (id !== 'conflict-events' || !parts.length || parts.length > 4) return void res.status(400).json({error:'Expected one to four watch areas.'});
      areas = [];
      for (const part of parts) {
        const area = part.split(',').every(field => field.trim()) && box(part);
        if (!area || area.west === area.east) return void res.status(400).json({error:'Invalid watch area.'});
        areas.push(area);
      }
    }
    const limit = Math.max(1, Math.min(LIMITS.points, Number(req.query.limit) || 500));
    const kinds = typeof req.query.kinds === 'string' && req.query.kinds ? new Set(req.query.kinds.split(',').slice(0, 40)) : undefined;
    const year = (value: unknown) => { const number = Number(value); return Number.isInteger(number) && number > 1800 && number < 2200 ? number : undefined; };
    try {
      const points = await deps.layers().pointRows(id);
      if (!points) return void res.status(404).json({ error: 'This dataset is not fetched yet.', state: 'not_fetched' });
      const layer = points.columns, spec = worldDataset(layer.datasetId)!;
      let lastYear = 0;
      for (let index = 0; index < layer.count; index++) if (layer.year[index] > lastYear) lastYear = layer.year[index];
      // `recent=N`: the publisher's last N years (UCDP: the newest release year and the ones before it).
      const recent = Math.max(0, Math.min(60, Math.round(Number(req.query.recent) || 0)));
      const yearFrom = recent && lastYear ? lastYear - recent + 1 : year(req.query.from), yearTo = recent && lastYear ? lastYear : year(req.query.to);
      const keepUndated = req.query.undated === 'keep';
      const { inBox, undated, rows } = queryPointLayer(layer, view, { limit, kinds, yearFrom, yearTo, keepUndated, areas }), texts = points.text(rows);
      const size = (index: number) => Number.isNaN(layer.size[index]) ? null : Math.round(layer.size[index] * 10) / 10;
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.json({ layer: id, revision: layer.revision, attribution: spec.attribution, publisher: spec.publisher, licence: spec.licence, licenceSeen: spec.licenceSeen, total: layer.count, unplaced: layer.unplaced,
        kinds: layer.kinds, sizeUnit: layer.sizeUnit, years: lastYear ? { last: lastYear, from: yearFrom ?? null, to: yearTo ?? null } : null, inBox, shown: rows.length, ...(keepUndated ? { undatedInBox: undated } : {}),
        // Population hexagons carry no IDs or names: the row index within this revision names one.
        rows: rows.map((index, at) => ({ id: texts[at].id ?? `hex-${index}`, label: texts[at].label ?? `${Math.round(layer.size[index]).toLocaleString('en-US')} people`, lng: Math.round(layer.lng[index] * 1e5) / 1e5, lat: Math.round(layer.lat[index] * 1e5) / 1e5,
          kind: layer.kinds[layer.kind[index]], size: size(index), year: layer.year[index] || null, country: texts[at].country, region: texts[at].region, detail: texts[at].detail })) });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'The layer could not be read.' });
    }
  });
}
