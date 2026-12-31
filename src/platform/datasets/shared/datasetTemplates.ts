import type { ColumnRole, ColumnType, DatasetTransaction, EntityKind, EntityScheme, PlaceMatch } from './datasetVocabulary';
import type { DatasetCheck, DatasetColumn, DatasetCreateInput, DatasetGraph, DatasetPlaces, DatasetRead, DatasetSource } from './datasetContract';
import { PLACES_REF } from './datasetPlaces';

/**
 * Dataset templates (F-407 Phase B): typed recipes for a kind of live data. A template says which tables it needs, the
 * columns each holds (their meaning, unit and the header words that usually name them), the key, the checks, how often
 * new data is expected, how it goes on Neural Map and World Map, which alerts to offer and what a first report shows.
 * Applying one never invents data: the operator's own file (or an existing dataset) is matched to the template's
 * columns, the operator reviews the match, and each use is made through its own feature (Report Studio, Alerts,
 * Neural Map, World Map) with the same canonical dataset ID. Pure and zod-free: the server, the client and tests share it.
 *
 * What a template does not do is part of it (`limits`): the parking-lot template accepts delivered car counts and never
 * estimates them from imagery; the equity template has no valuation sheet until the Sheet editor exists.
 */
export const DATASET_TEMPLATE_CONTRACT = 'gods-eye.dataset-template.v1' as const;

export type TemplateColumn = {
  slot: string;
  name: string;
  type: ColumnType;
  role: ColumnRole;
  unit?: string;
  direction?: 'up-good' | 'up-bad' | 'neutral';
  place?: { match: PlaceMatch };
  entity?: { kind: EntityKind; scheme: EntityScheme };
  required: boolean;
  /** Header words that name this column in common files, compared without case, spaces, punctuation or units. */
  headers: readonly string[];
  /** One sentence for the operator: what goes in the column. */
  meaning: string;
  /** A made-up value for the blank workbook's example row (labelled as an example there). */
  example: string | number | boolean;
};

type Severity = 'warn' | 'hold';
export type TemplateCheck =
  | { kind: 'required-columns'; columns: readonly string[]; severity: Severity }
  | { kind: 'range'; column: string; min?: number; max?: number; severity: Severity }
  | { kind: 'not-blank'; column: string; severity: Severity }
  | { kind: 'not-future'; column: string; toleranceHours: number; severity: Severity }
  | { kind: 'row-drop'; maxDropPercent: number; severity: Severity }
  | { kind: 'compare'; left: string; op: '<' | '<=' | '=' | '>=' | '>'; right: string; severity: Severity };

export type TemplateTable = {
  slot: string;
  title: string;
  purpose: string;
  required: boolean;
  transaction: DatasetTransaction;
  columns: readonly TemplateColumn[];
  /** At least one column of each group must be matched (a port named by its code, its source ID or its name). */
  oneOf?: ReadonlyArray<readonly string[]>;
  /** Keys in order of preference; the first whose columns are all matched is used. */
  keys: ReadonlyArray<readonly string[]>;
  checks: readonly TemplateCheck[];
  cadence?: { expectedHours: number; staleAfterHours: number };
  graph?: { nodes: ReadonlyArray<{ column: string; label?: string }>; links: ReadonlyArray<{ from: string; to: string; label: string }>; numbers: readonly string[] };
  /** How the source counts or measures, carried into the dataset description and the report's caveats. */
  notes: readonly string[];
  /** This table is another template's table (the disruption brief reads a port activity dataset). */
  sameAs?: { template: string; table: string };
  /** A source the app can read for this table itself (F-407 B3): SEC company facts by ticker or CIK. */
  feeds?: 'sec-company-facts';
};

export type TemplateViewBlock = {
  table: string;
  title: string;
  note?: string;
  view: 'table' | 'chart' | 'compare';
  columns?: readonly string[];
  where?: { column: string; equals: readonly string[] };
  range?: { column: string; min?: number; max?: number };
  sort?: { column: string; order: 'asc' | 'desc' };
  rows?: number;
  chart?: { kind: 'line' | 'bar'; x: string; y: string; series?: string; aggregate: 'sum' | 'mean' | 'last' };
  compare?: { value: string; time: string; by?: readonly string[]; days?: number; against?: 'average' | 'year-ago'; period?: 'day' | 'week'; aggregate?: 'sum' | 'mean' };
};
/** needs: slots that must be set up; without: slots that must not be (a fallback section for files that lack them). */
export type TemplateSection = { heading: string; text?: string; blocks?: readonly TemplateViewBlock[]; needs?: readonly string[]; without?: readonly string[] };

export type TemplateAlert = {
  table: string;
  name: string;
  condition:
    | { kind: 'change'; column: string; direction: 'falls' | 'rises'; percent: number; days: number }
    | { kind: 'threshold'; column: string; op: 'above' | 'below'; value: number }
    /** Slots: the figure, the key slot that tells reports apart, and the date slot that orders them. */
    | { kind: 'revised'; column: string; edition: string; order: string; percent: number }
    | { kind: 'health'; events: ReadonlyArray<'held' | 'check-failed' | 'stale' | 'source-error'> };
  importance: 'interrupt' | 'digest';
};

export type TemplateSource = { name: string; url: string; covers: string; terms: string; citation?: string };

export type DatasetTemplate = {
  id: string;
  version: number;
  title: string;
  summary: string;
  /** Who it is for, in the professional-workflow review's words. */
  audience: readonly string[];
  tables: readonly TemplateTable[];
  report: { title: string; sections: readonly TemplateSection[] };
  alerts: readonly TemplateAlert[];
  /** Neural Map and World Map uses, by table. */
  graph: readonly string[];
  map: readonly string[];
  /** A table that names places by a code takes its World Map points from another table (B2), by the first code pair
   * both have matched: [this table's slot, the places table's slot]. */
  places?: ReadonlyArray<{ table: string; from: string; by: ReadonlyArray<readonly [string, string]> }>;
  sources: readonly TemplateSource[];
  limits: readonly string[];
};

export const templateKey = (template: Pick<DatasetTemplate, 'id' | 'version'>) => `${template.id}.v${template.version}`;

const PORT_CALL_NOTE = 'Port calls counted from ship position (AIS) reports are estimates: a call is a ship that stops in the port area, and the counting rule belongs to the source. Gaps in AIS coverage lower counts; they are not filled in.';

export const DATASET_TEMPLATES: readonly DatasetTemplate[] = Object.freeze([
  {
    id: 'port-activity', version: 1,
    title: 'Port activity monitor',
    summary: 'Daily port calls and trade estimates for the ports you watch: which ports fall below their usual level, the trend over time, the same week last year, and chokepoint transits.',
    audience: ['Data analysts', 'Stock researchers', 'News researchers', 'General researchers'],
    tables: [
      {
        slot: 'port_calls', title: 'Daily port calls', required: true, transaction: 'snapshot',
        purpose: 'One row per port and day: how many ships called, by kind of ship, and estimated import and export volume.',
        columns: [
          { slot: 'port_code', name: 'Port code', type: 'text', role: 'place', place: { match: 'un-locode' }, required: false, headers: ['port code', 'locode', 'unlocode', 'un/locode', 'port locode', 'port_locode'], meaning: 'The port’s UN/LOCODE: two letters for the country and three for the place, such as NLRTM.', example: 'NLRTM' },
          { slot: 'port_id', name: 'Port ID', type: 'text', role: 'dimension', required: false, headers: ['port id', 'portid', 'port_id', 'port number'], meaning: 'The source’s own code for the port, when the file has no UN/LOCODE.', example: 'port1114' },
          { slot: 'port_name', name: 'Port name', type: 'text', role: 'place', place: { match: 'name' }, required: false, headers: ['port name', 'portname', 'port', 'harbour', 'harbor'], meaning: 'The port’s readable name.', example: 'Rotterdam' },
          { slot: 'date', name: 'Date', type: 'date', role: 'time', required: true, headers: ['date', 'day', 'observation date', 'date utc'], meaning: 'The day the calls were counted (UTC).', example: '2026-12-01' },
          { slot: 'calls', name: 'Port calls', type: 'number', role: 'measure', direction: 'neutral', required: true, headers: ['port calls', 'portcalls', 'calls', 'calls total', 'n total', 'n_total', 'vessel calls', 'total calls'], meaning: 'Ships that called at the port that day, all kinds together.', example: 41 },
          { slot: 'calls_container', name: 'Container ship calls', type: 'number', role: 'measure', required: false, headers: ['container calls', 'portcalls container', 'calls container', 'n container', 'n_container'], meaning: 'Container ships among the calls.', example: 12 },
          { slot: 'calls_tanker', name: 'Tanker calls', type: 'number', role: 'measure', required: false, headers: ['tanker calls', 'portcalls tanker', 'calls tanker', 'n tanker', 'n_tanker'], meaning: 'Tankers among the calls.', example: 9 },
          { slot: 'calls_dry_bulk', name: 'Dry bulk calls', type: 'number', role: 'measure', required: false, headers: ['dry bulk calls', 'portcalls dry bulk', 'calls dry bulk', 'n dry bulk', 'n_dry_bulk'], meaning: 'Dry bulk carriers among the calls.', example: 7 },
          { slot: 'import_t', name: 'Import volume', type: 'number', role: 'measure', unit: 't', required: false, headers: ['import', 'imports', 'import volume', 'import volume t', 'import_volume_t'], meaning: 'Estimated imported cargo in metric tons, as the source estimates it.', example: 120000 },
          { slot: 'export_t', name: 'Export volume', type: 'number', role: 'measure', unit: 't', required: false, headers: ['export', 'exports', 'export volume', 'export volume t', 'export_volume_t'], meaning: 'Estimated exported cargo in metric tons, as the source estimates it.', example: 95000 },
          { slot: 'lat', name: 'Latitude', type: 'number', role: 'latitude', required: false, headers: ['latitude', 'lat', 'y'], meaning: 'The port’s latitude in decimal degrees, when the file has it.', example: 51.95 },
          { slot: 'lng', name: 'Longitude', type: 'number', role: 'longitude', required: false, headers: ['longitude', 'lon', 'lng', 'long', 'x'], meaning: 'The port’s longitude in decimal degrees, when the file has it.', example: 4.14 },
        ],
        oneOf: [['port_code', 'port_id', 'port_name']],
        keys: [['port_code', 'date'], ['port_id', 'date'], ['port_name', 'date']],
        checks: [
          { kind: 'required-columns', columns: ['date', 'calls'], severity: 'hold' },
          { kind: 'range', column: 'calls', min: 0, severity: 'hold' },
          { kind: 'not-future', column: 'date', toleranceHours: 24, severity: 'hold' },
          { kind: 'not-blank', column: 'date', severity: 'warn' },
          { kind: 'row-drop', maxDropPercent: 50, severity: 'hold' },
        ],
        cadence: { expectedHours: 24, staleAfterHours: 72 },
        graph: { nodes: [{ column: 'port_code', label: 'port_name' }], links: [], numbers: ['calls', 'import_t', 'export_t'] },
        notes: [PORT_CALL_NOTE],
      },
      {
        slot: 'transits', title: 'Chokepoint transits', required: false, transaction: 'snapshot',
        purpose: 'One row per chokepoint and day (and kind of ship, when the file splits it): how many ships passed through.',
        columns: [
          { slot: 'chokepoint', name: 'Chokepoint', type: 'text', role: 'entity', entity: { kind: 'facility', scheme: 'name' }, required: true, headers: ['chokepoint', 'chokepoint name', 'portname', 'strait', 'canal', 'passage'], meaning: 'The strait or canal, by the source’s name for it.', example: 'Example Strait' },
          { slot: 'date', name: 'Date', type: 'date', role: 'time', required: true, headers: ['date', 'day', 'date utc'], meaning: 'The day of the transits (UTC).', example: '2026-12-01' },
          { slot: 'vessel_class', name: 'Kind of ship', type: 'text', role: 'dimension', required: false, headers: ['vessel class', 'vessel type', 'ship type', 'class'], meaning: 'Container, tanker, dry bulk or another kind of ship, when the file has one row per kind.', example: 'Tanker' },
          { slot: 'transits', name: 'Transits', type: 'number', role: 'measure', required: true, headers: ['transits', 'transit calls', 'n total', 'n_total', 'crossings'], meaning: 'Ships that crossed the chokepoint that day.', example: 54 },
          { slot: 'capacity_t', name: 'Capacity', type: 'number', role: 'measure', unit: 't', required: false, headers: ['capacity', 'capacity t', 'trade volume', 'volume t'], meaning: 'Estimated cargo carried through, in metric tons, as the source estimates it.', example: 3100000 },
        ],
        keys: [['chokepoint', 'date', 'vessel_class'], ['chokepoint', 'date']],
        checks: [{ kind: 'range', column: 'transits', min: 0, severity: 'hold' }, { kind: 'not-future', column: 'date', toleranceHours: 24, severity: 'hold' }],
        cadence: { expectedHours: 24, staleAfterHours: 72 },
        notes: ['A transit is a ship crossing the chokepoint boundary; each source counts one crossing once in its own way. Show the source’s own list of chokepoints; never add up lists from different sources.'],
      },
      {
        slot: 'port_places', title: 'Port locations', required: false, transaction: 'snapshot',
        purpose: 'One row per port: its codes and where it is. Daily port calls that name ports only by a code take their World Map points from it.',
        columns: [
          { slot: 'port_id', name: 'Port ID', type: 'text', role: 'dimension', required: false, headers: ['port id', 'portid', 'port_id'], meaning: 'The source’s own code for the port, the same code the daily port calls use.', example: 'port1114' },
          { slot: 'port_code', name: 'Port code', type: 'text', role: 'place', place: { match: 'un-locode' }, required: false, headers: ['port code', 'locode', 'unlocode', 'un/locode', 'port locode'], meaning: 'The port’s UN/LOCODE, such as NLRTM, when the list has one.', example: 'NLRTM' },
          { slot: 'port_name', name: 'Port name', type: 'text', role: 'place', place: { match: 'name' }, required: false, headers: ['port name', 'portname', 'port', 'harbour', 'harbor'], meaning: 'The port’s readable name.', example: 'Rotterdam' },
          { slot: 'country', name: 'Country', type: 'text', role: 'dimension', required: false, headers: ['country', 'country name'], meaning: 'The country the port is in.', example: 'Netherlands' },
          { slot: 'lat', name: 'Latitude', type: 'number', role: 'latitude', required: true, headers: ['latitude', 'lat', 'y'], meaning: 'The port’s latitude in decimal degrees.', example: 51.95 },
          { slot: 'lng', name: 'Longitude', type: 'number', role: 'longitude', required: true, headers: ['longitude', 'lon', 'lng', 'long', 'x'], meaning: 'The port’s longitude in decimal degrees.', example: 4.14 },
        ],
        oneOf: [['port_id', 'port_code']],
        keys: [['port_id'], ['port_code']],
        checks: [
          { kind: 'range', column: 'lat', min: -90, max: 90, severity: 'hold' },
          { kind: 'range', column: 'lng', min: -180, max: 180, severity: 'hold' },
          { kind: 'row-drop', maxDropPercent: 20, severity: 'hold' },
        ],
        notes: ['Port points are the list’s own; a port the list does not have stays off the map, and a code it gives two points for is not placed.'],
      },
    ],
    report: {
      title: 'Port activity brief',
      sections: [
        { heading: 'What changed', text: 'Each watched port’s latest day against the average of the 28 days before it. A fall can be a real slowdown, a holiday, weather or a gap in ship position coverage: check the trend before drawing a conclusion.', blocks: [{ table: 'port_calls', title: 'Ports against their 28-day average', view: 'compare', compare: { value: 'calls', time: 'date', by: ['port_code'], days: 28 }, rows: 20 }] },
        { heading: 'Port calls over time', blocks: [{ table: 'port_calls', title: 'Daily port calls', view: 'chart', chart: { kind: 'line', x: 'date', y: 'calls', series: 'port_code', aggregate: 'sum' } }] },
        { heading: 'Against last year', blocks: [{ table: 'port_calls', title: 'Latest week against the same week last year', view: 'compare', compare: { value: 'calls', time: 'date', by: ['port_code'], against: 'year-ago', period: 'week', aggregate: 'sum' }, rows: 20 }] },
        { heading: 'Trade estimates', needs: ['import_t'], blocks: [{ table: 'port_calls', title: 'Estimated imports', view: 'chart', chart: { kind: 'line', x: 'date', y: 'import_t', series: 'port_code', aggregate: 'sum' } }] },
        { heading: 'Chokepoints', needs: ['transits.transits'], blocks: [{ table: 'transits', title: 'Daily transits', view: 'chart', chart: { kind: 'line', x: 'date', y: 'transits', series: 'chokepoint', aggregate: 'sum' } }, { table: 'transits', title: 'Chokepoints against their 28-day average', view: 'compare', compare: { value: 'transits', time: 'date', by: ['chokepoint'], days: 28, period: 'day', aggregate: 'sum' } }] },
      ],
    },
    alerts: [
      { table: 'port_calls', name: 'Port calls fall', condition: { kind: 'change', column: 'calls', direction: 'falls', percent: 30, days: 28 }, importance: 'interrupt' },
      { table: 'transits', name: 'Chokepoint transits fall', condition: { kind: 'change', column: 'transits', direction: 'falls', percent: 30, days: 28 }, importance: 'interrupt' },
      { table: 'port_calls', name: 'Port data needs attention', condition: { kind: 'health', events: ['held', 'check-failed', 'stale', 'source-error'] }, importance: 'digest' },
    ],
    graph: ['port_calls'],
    map: ['port_calls', 'port_places'],
    places: [{ table: 'port_calls', from: 'port_places', by: [['port_id', 'port_id'], ['port_code', 'port_code']] }],
    sources: [{
      name: 'IMF PortWatch', url: 'https://portwatch.imf.org/',
      covers: 'Daily port calls, trade volume estimates and chokepoint transits from ship position (AIS) data; its port IDs are its own codes. Its ports table gives each port ID with its UN/LOCODE, latitude and longitude.',
      terms: 'The data names the IMF terms of use (imf.org/external/terms.htm) as its licence. Read them before you use the data.',
      citation: 'Sources: UN Global Platform; IMF PortWatch (portwatch.imf.org).',
    }],
    limits: [
      'Counts come from ship position (AIS) reports as the source counts them. Coverage gaps lower counts and are not filled in.',
      'Trade volumes are the source’s estimates, not customs figures.',
      'Ship positions themselves (AIS messages) are not part of this template: one day of them for one port can pass a dataset’s 250,000 rows.',
      'A port named only by its name goes on World Map only when the file has a latitude and a longitude; a port named by a code can take its point from the Port locations table.',
    ],
  },
  {
    id: 'parking-nowcast', version: 1,
    title: 'Retail parking-lot counts',
    summary: 'Car counts at retail sites, delivered by an imagery provider or counted by your team: fill rate by site and retailer, the same week last year, and coverage gaps shown as gaps.',
    audience: ['Stock researchers', 'Data analysts'],
    tables: [
      {
        slot: 'observations', title: 'Site observations', required: true, transaction: 'snapshot',
        purpose: 'One row per site and image: when it was taken, how sharp it was, cloud cover, the cars counted and the method that counted them.',
        columns: [
          { slot: 'site', name: 'Site', type: 'text', role: 'entity', entity: { kind: 'facility', scheme: 'name' }, required: true, headers: ['site', 'site id', 'site_id', 'store', 'store id', 'location id'], meaning: 'Your code for the site, the same in every file.', example: 'SITE-0001' },
          { slot: 'retailer', name: 'Retailer', type: 'text', role: 'entity', entity: { kind: 'organization', scheme: 'name' }, required: false, headers: ['retailer', 'company', 'chain', 'brand', 'tenant'], meaning: 'The retailer the site belongs to, when the file names it.', example: 'Synthetic Retail' },
          { slot: 'observed_at', name: 'Observed', type: 'datetime', role: 'time', required: true, headers: ['observed at', 'observed_at', 'acquired at', 'acquired', 'acquisition time', 'datetime', 'timestamp', 'date'], meaning: 'When the image was taken (UTC).', example: '2026-12-01T15:20:00Z' },
          { slot: 'scene_id', name: 'Scene ID', type: 'text', role: 'dimension', required: false, headers: ['scene id', 'scene_id', 'image id', 'item id', 'stac id'], meaning: 'The image’s ID at the provider (a STAC item ID where the provider uses one).', example: 'scene-20261201-a' },
          { slot: 'sensor', name: 'Sensor', type: 'text', role: 'dimension', required: false, headers: ['sensor', 'satellite', 'platform', 'constellation'], meaning: 'The satellite or sensor that took the image.', example: 'Example-1' },
          { slot: 'gsd_m', name: 'Ground resolution', type: 'number', role: 'measure', unit: 'm', required: true, headers: ['gsd', 'gsd m', 'gsd_m', 'resolution', 'resolution m', 'ground sample distance'], meaning: 'The size of one pixel on the ground, in metres. Cars need well under a metre.', example: 0.5 },
          { slot: 'cloud_pct', name: 'Cloud cover', type: 'number', role: 'measure', unit: '%', required: false, headers: ['cloud cover', 'cloud cover pct', 'cloud_cover_pct', 'cloud', 'clouds'], meaning: 'How much of the site the clouds hid, in percent.', example: 5 },
          { slot: 'cars', name: 'Cars counted', type: 'number', role: 'measure', required: true, headers: ['car count', 'car_count', 'cars', 'vehicles', 'vehicle count'], meaning: 'Cars counted in the site’s lot in that image.', example: 312 },
          { slot: 'capacity', name: 'Spaces', type: 'number', role: 'measure', required: false, headers: ['capacity', 'spaces', 'parking spaces', 'lot capacity'], meaning: 'Parking spaces in the lot.', example: 640 },
          { slot: 'fill_rate', name: 'Fill rate', type: 'number', role: 'measure', required: false, headers: ['fill rate', 'fill_rate', 'occupancy', 'utilization', 'utilisation'], meaning: 'Cars divided by spaces, from 0 to 1.', example: 0.49 },
          { slot: 'confidence', name: 'Confidence', type: 'number', role: 'measure', required: false, headers: ['confidence', 'score', 'quality'], meaning: 'The provider’s own confidence for the count, as it states it.', example: 0.9 },
          { slot: 'method', name: 'Method version', type: 'text', role: 'dimension', required: true, headers: ['method version', 'method_version', 'model version', 'method', 'algorithm'], meaning: 'Which counting method and version made the number. A new method is a break in the series.', example: 'counter-2.1' },
          { slot: 'lat', name: 'Latitude', type: 'number', role: 'latitude', required: false, headers: ['latitude', 'lat'], meaning: 'The site’s latitude, when the file has it.', example: 40.71 },
          { slot: 'lng', name: 'Longitude', type: 'number', role: 'longitude', required: false, headers: ['longitude', 'lon', 'lng'], meaning: 'The site’s longitude, when the file has it.', example: -74.0 },
        ],
        keys: [['site', 'scene_id'], ['site', 'observed_at', 'sensor'], ['site', 'observed_at']],
        checks: [
          { kind: 'range', column: 'cars', min: 0, severity: 'hold' },
          { kind: 'compare', left: 'cars', op: '<=', right: 'capacity', severity: 'warn' },
          { kind: 'range', column: 'fill_rate', min: 0, max: 1, severity: 'hold' },
          { kind: 'range', column: 'cloud_pct', min: 0, max: 100, severity: 'hold' },
          { kind: 'range', column: 'cloud_pct', max: 30, severity: 'warn' },
          { kind: 'not-blank', column: 'method', severity: 'warn' },
          { kind: 'not-future', column: 'observed_at', toleranceHours: 24, severity: 'hold' },
        ],
        cadence: { expectedHours: 24 * 7, staleAfterHours: 24 * 21 },
        graph: { nodes: [{ column: 'site' }, { column: 'retailer' }], links: [{ from: 'site', to: 'retailer', label: 'operated by' }], numbers: ['fill_rate', 'cars'] },
        notes: ['Counts come from delivered imagery analysis; images with cloud cover above 30 % are left out of the report tables and counted.'],
      },
    ],
    report: {
      title: 'Parking-lot activity',
      sections: [
        { heading: 'Retailers against last year', needs: ['retailer', 'fill_rate'], text: 'Each retailer’s average fill rate for its latest week against the same week 52 weeks earlier, over the sites with an image in both weeks’ files. Images with more than 30 % cloud are left out and counted below the table.', blocks: [{ table: 'observations', title: 'Fill rate by retailer, same week last year', view: 'compare', range: { column: 'cloud_pct', max: 30 }, compare: { value: 'fill_rate', time: 'observed_at', by: ['retailer'], against: 'year-ago', period: 'week', aggregate: 'mean' }, rows: 30 }] },
        { heading: 'Sites against last year', needs: ['fill_rate'], blocks: [{ table: 'observations', title: 'Fill rate by site, same week last year', view: 'compare', range: { column: 'cloud_pct', max: 30 }, compare: { value: 'fill_rate', time: 'observed_at', by: ['site'], against: 'year-ago', period: 'week', aggregate: 'mean' }, rows: 30 }] },
        { heading: 'Cars counted over time', blocks: [{ table: 'observations', title: 'Cars counted by week', view: 'chart', range: { column: 'cloud_pct', max: 30 }, chart: { kind: 'line', x: 'observed_at', y: 'cars', series: 'retailer', aggregate: 'sum' } }] },
        { heading: 'What this can and cannot say', text: 'A peer-reviewed finance study using provider counts from 2011 to 2017 found that changes in fill rate were associated with earnings surprises, with falls a stronger signal than rises. That is a historical association, not a forecast for this quarter. Coverage changes (sites added, images missed) move an index: read the site count beside each figure.' },
      ],
    },
    alerts: [
      { table: 'observations', name: 'Fill rate falls', condition: { kind: 'change', column: 'fill_rate', direction: 'falls', percent: 15, days: 28 }, importance: 'digest' },
      { table: 'observations', name: 'Parking data needs attention', condition: { kind: 'health', events: ['held', 'check-failed', 'stale', 'source-error'] }, importance: 'digest' },
    ],
    graph: ['observations'],
    map: ['observations'],
    sources: [],
    limits: [
      'Counts are delivered by a provider or counted by your team. Free 10 m and 30 m imagery cannot count cars (a car is smaller than a pixel), so this template never estimates counts from imagery.',
      'Sites are drawn on World Map as points, from a latitude and a longitude; lot outlines are not drawn yet.',
      'A retailer index here is an average of the sites in the file, not a measure of the whole company.',
    ],
  },
  {
    id: 'equity-model', version: 1,
    title: 'Equity model facts',
    summary: 'Filed financial facts, analyst estimates and your own assumptions for a company, kept apart: what was filed and when, restatements as new rows, and estimates never mixed with actuals.',
    audience: ['Stock researchers', 'Data analysts'],
    tables: [
      {
        slot: 'facts', title: 'Filed facts', required: true, transaction: 'snapshot', feeds: 'sec-company-facts',
        purpose: 'One row per filed figure: the concept, value, unit, period, the form and the date it was filed. A restatement is a new row with a later filed date.',
        columns: [
          { slot: 'cik', name: 'CIK', type: 'text', role: 'entity', entity: { kind: 'organization', scheme: 'cik' }, required: false, headers: ['cik', 'cik number', 'central index key'], meaning: 'The company’s SEC Central Index Key.', example: '0000000001' },
          { slot: 'company', name: 'Company', type: 'text', role: 'entity', entity: { kind: 'organization', scheme: 'name' }, required: false, headers: ['company', 'entity name', 'issuer', 'registrant', 'entityname'], meaning: 'The company’s name, when the file has no CIK.', example: 'Synthetic Corp' },
          { slot: 'concept', name: 'Concept', type: 'text', role: 'dimension', required: true, headers: ['concept', 'tag', 'element', 'line item', 'metric', 'account'], meaning: 'What the figure is, by its reporting tag or your line item (such as Revenues or NetIncomeLoss).', example: 'Revenues' },
          { slot: 'line', name: 'Statement line', type: 'text', role: 'dimension', required: false, headers: ['line', 'statement line'], meaning: 'The statement line the figure belongs to, such as Revenue: several reporting tags can mean the same line.', example: 'Revenue' },
          { slot: 'value', name: 'Value', type: 'number', role: 'measure', required: true, headers: ['value', 'val', 'amount', 'figure'], meaning: 'The figure as filed, in its unit.', example: 1250000000 },
          { slot: 'unit', name: 'Unit', type: 'text', role: 'dimension', required: true, headers: ['unit', 'units', 'uom', 'currency'], meaning: 'The figure’s unit as filed: USD, shares, USD/shares.', example: 'USD' },
          { slot: 'period_start', name: 'Period start', type: 'date', role: 'time', required: false, headers: ['start', 'period start', 'start date'], meaning: 'The first day of the period, for figures over a period.', example: '2026-07-01' },
          { slot: 'period_end', name: 'Period end', type: 'date', role: 'time', required: true, headers: ['end', 'period end', 'end date', 'period', 'as of date'], meaning: 'The last day of the period, or the date of a balance.', example: '2026-09-30' },
          { slot: 'interval', name: 'Period', type: 'text', role: 'dimension', required: false, headers: ['interval', 'period interval'], meaning: 'The period as start/end dates (ISO 8601), or the date of a balance. It keeps a quarterly report’s 3-month and 9-month figures apart.', example: '2026-07-01/2026-09-30' },
          { slot: 'months', name: 'Months', type: 'number', role: 'dimension', required: false, headers: ['months', 'period months', 'duration months'], meaning: 'The period’s length in whole months: 3 for a quarter, 12 for a year. Blank for a balance.', example: 3 },
          { slot: 'fy', name: 'Fiscal year', type: 'number', role: 'dimension', required: false, headers: ['fy', 'fiscal year'], meaning: 'The fiscal year the filing gives.', example: 2026 },
          { slot: 'fp', name: 'Fiscal period', type: 'text', role: 'dimension', required: false, headers: ['fp', 'fiscal period', 'quarter'], meaning: 'FY, Q1, Q2, Q3 or Q4, as the filing gives it.', example: 'Q3' },
          { slot: 'form', name: 'Form', type: 'text', role: 'dimension', required: false, headers: ['form', 'form type', 'filing type'], meaning: 'The filing form, such as 10-K, 10-Q, 8-K or 20-F.', example: '10-Q' },
          { slot: 'filed', name: 'Filed', type: 'date', role: 'time', required: true, headers: ['filed', 'filed date', 'filing date', 'date filed'], meaning: 'The day the filing was made. A later filed date for the same figure is a restatement.', example: '2026-10-30' },
          { slot: 'accession', name: 'Accession number', type: 'text', role: 'dimension', required: true, headers: ['accn', 'accession', 'accession number', 'accession no'], meaning: 'The filing’s accession number, so every figure can be found in its filing.', example: '0000000001-26-000123' },
        ],
        // The period as an interval when the file gives one, else its end date (a block listing Period falls back to it).
        oneOf: [['cik', 'company'], ['interval', 'period_end']],
        // A quarterly report gives the quarter and the year to date with the same end date: the period keeps them apart.
        keys: [['concept', 'unit', 'interval', 'accession'], ['concept', 'unit', 'period_end', 'accession']],
        checks: [
          { kind: 'not-blank', column: 'value', severity: 'warn' },
          { kind: 'not-future', column: 'filed', toleranceHours: 24, severity: 'hold' },
          { kind: 'row-drop', maxDropPercent: 20, severity: 'hold' },
        ],
        notes: ['The report says which filing each figure comes from.'],
      },
      {
        slot: 'estimates', title: 'Estimates', required: false, transaction: 'snapshot',
        purpose: 'Consensus or analyst estimates, kept apart from filed actuals, each with the date it was made and how many estimates it averages.',
        columns: [
          { slot: 'metric', name: 'Metric', type: 'text', role: 'dimension', required: true, headers: ['metric', 'measure', 'item', 'concept'], meaning: 'What is estimated, such as revenue or EPS.', example: 'EPS' },
          { slot: 'period', name: 'Period', type: 'text', role: 'dimension', required: true, headers: ['period', 'fiscal period', 'quarter'], meaning: 'The period the estimate is for (2026 Q4).', example: '2026 Q4' },
          { slot: 'kind', name: 'Kind', type: 'text', role: 'dimension', required: true, headers: ['kind', 'type', 'source type'], meaning: 'Consensus or a named analyst.', example: 'Consensus' },
          { slot: 'value', name: 'Estimate', type: 'number', role: 'measure', required: true, headers: ['value', 'estimate', 'mean', 'consensus'], meaning: 'The estimate in its unit.', example: 1.42 },
          { slot: 'unit', name: 'Unit', type: 'text', role: 'dimension', required: false, headers: ['unit', 'currency'], meaning: 'The estimate’s unit.', example: 'USD/shares' },
          { slot: 'count', name: 'Estimates', type: 'number', role: 'measure', required: false, headers: ['n', 'count', 'n estimates', 'number of estimates', 'estimates'], meaning: 'How many estimates a consensus averages.', example: 14 },
          { slot: 'as_of', name: 'As of', type: 'date', role: 'time', required: true, headers: ['as of', 'as_of', 'date', 'estimate date'], meaning: 'The day the estimate stood.', example: '2026-11-20' },
        ],
        keys: [['metric', 'period', 'kind', 'as_of']],
        checks: [{ kind: 'range', column: 'count', min: 0, severity: 'hold' }],
        notes: ['An estimate is never shown as an actual; a consensus shows how many estimates it averages.'],
      },
      {
        slot: 'assumptions', title: 'Assumptions', required: false, transaction: 'snapshot',
        purpose: 'Your inputs to the model, each with who set it, when, and why.',
        columns: [
          { slot: 'name', name: 'Assumption', type: 'text', role: 'dimension', required: true, headers: ['assumption', 'name', 'input', 'driver'], meaning: 'The input’s name, such as revenue growth 2027 or the discount rate.', example: 'Revenue growth 2027' },
          { slot: 'value', name: 'Value', type: 'number', role: 'measure', required: true, headers: ['value', 'amount'], meaning: 'The input’s value.', example: 0.06 },
          { slot: 'unit', name: 'Unit', type: 'text', role: 'dimension', required: false, headers: ['unit'], meaning: 'Its unit, such as a fraction, % or USD.', example: 'fraction' },
          { slot: 'owner', name: 'Set by', type: 'text', role: 'dimension', required: false, headers: ['owner', 'set by', 'author', 'analyst'], meaning: 'Who set it.', example: 'Research team' },
          { slot: 'as_of', name: 'As of', type: 'date', role: 'time', required: true, headers: ['as of', 'as_of', 'date', 'updated'], meaning: 'When it was set.', example: '2026-12-01' },
          { slot: 'why', name: 'Reason', type: 'text', role: 'note', required: false, headers: ['why', 'reason', 'note', 'rationale', 'comment'], meaning: 'Why this value.', example: 'Guidance midpoint' },
        ],
        keys: [['name', 'as_of']],
        checks: [{ kind: 'not-blank', column: 'value', severity: 'warn' }],
        notes: ['Assumptions are the operator’s inputs, not observations.'],
      },
    ],
    report: {
      title: 'Equity model facts',
      sections: [
        // With period lengths, years and quarters are charted apart (a 9-month figure is never drawn as a quarter).
        { heading: 'Revenue as filed', needs: ['facts.months'], blocks: [
          { table: 'facts', title: 'Revenue by year', note: 'Twelve-month periods, each from its latest filing.', view: 'chart', where: { column: 'concept', equals: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'Revenue'] }, range: { column: 'months', min: 11, max: 13 }, chart: { kind: 'line', x: 'period_end', y: 'value', aggregate: 'last' } },
          { table: 'facts', title: 'Revenue by quarter', note: 'Three-month periods, each from its latest filing. The fourth quarter is not filed on its own: it is in the year.', view: 'chart', where: { column: 'concept', equals: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'Revenue'] }, range: { column: 'months', min: 2, max: 4 }, chart: { kind: 'line', x: 'period_end', y: 'value', aggregate: 'last' } },
        ] },
        { heading: 'Revenue as filed', without: ['facts.months'], blocks: [{ table: 'facts', title: 'Revenue by period', view: 'chart', where: { column: 'concept', equals: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'Revenue'] }, chart: { kind: 'line', x: 'period_end', y: 'value', aggregate: 'last' } }] },
        { heading: 'Net income as filed', needs: ['facts.months'], blocks: [
          { table: 'facts', title: 'Net income by year', note: 'Twelve-month periods, each from its latest filing.', view: 'chart', where: { column: 'concept', equals: ['NetIncomeLoss', 'ProfitLoss', 'Net income'] }, range: { column: 'months', min: 11, max: 13 }, chart: { kind: 'line', x: 'period_end', y: 'value', aggregate: 'last' } },
        ] },
        { heading: 'Net income as filed', without: ['facts.months'], blocks: [{ table: 'facts', title: 'Net income by period', view: 'chart', where: { column: 'concept', equals: ['NetIncomeLoss', 'ProfitLoss', 'Net income'] }, chart: { kind: 'line', x: 'period_end', y: 'value', aggregate: 'last' } }] },
        { heading: 'Latest filings', blocks: [{ table: 'facts', title: 'Most recently filed figures', view: 'table', columns: ['concept', 'value', 'unit', 'interval', 'form', 'filed', 'accession'], sort: { column: 'filed', order: 'desc' }, rows: 25 }] },
        { heading: 'Estimates', needs: ['estimates.value'], blocks: [{ table: 'estimates', title: 'Estimates, newest first', view: 'table', sort: { column: 'as_of', order: 'desc' }, rows: 25 }] },
        { heading: 'Assumptions', needs: ['assumptions.value'], blocks: [{ table: 'assumptions', title: 'Model inputs', view: 'table', sort: { column: 'as_of', order: 'desc' }, rows: 40 }] },
        { heading: 'What would change the view', text: 'Write the facts that would change your view here: a restated figure, a guidance change, an estimate revision beyond a threshold.' },
      ],
    },
    alerts: [
      { table: 'facts', name: 'Filed facts need attention', condition: { kind: 'health', events: ['held', 'check-failed', 'stale', 'source-error'] }, importance: 'interrupt' },
      // A later filing (an amendment, or next year's comparatives) that reports a figure with another value: a restatement.
      { table: 'facts', name: 'A filed figure is restated', condition: { kind: 'revised', column: 'value', edition: 'accession', order: 'filed', percent: 0 }, importance: 'interrupt' },
      { table: 'estimates', name: 'An estimate moves', condition: { kind: 'revised', column: 'value', edition: 'as_of', order: 'as_of', percent: 5 }, importance: 'digest' },
    ],
    graph: [],
    map: [],
    sources: [{
      name: 'SEC EDGAR company facts', url: 'https://www.sec.gov/search-filings/edgar-application-programming-interfaces',
      covers: 'Every XBRL fact a US filer reported, with concept, unit, period, form, filed date and accession number.',
      terms: 'Public, no key. The SEC asks automated clients to name themselves in the User-Agent and to stay under 10 requests a second.',
    }],
    limits: [
      'Valuation, projections and a sensitivity table need the Sheet editor (with formulas), which comes next. This template keeps the facts those sheets will read.',
      'Read from SEC filings, the table holds the statement lines Stock Desk reads (revenue, profit, EPS, shares, cash, assets, liabilities, debt, equity, cash flow and capital expenditure) in the US GAAP taxonomy; a filer that reports in another taxonomy has none of them.',
      'An instrument (ticker) and its issuer (CIK) stay separate records: a ticker can be reused by another company later.',
    ],
  },
  {
    id: 'disruption-brief', version: 1,
    title: 'Supply-chain disruption brief',
    summary: 'Which companies are exposed to the ports that fall: port calls joined with company exposure from cited evidence, as a report and a graph that update when port data does.',
    audience: ['Stock researchers', 'News researchers', 'OSINT researchers', 'General researchers'],
    tables: [
      {
        slot: 'exposure', title: 'Company exposure', required: true, transaction: 'snapshot',
        purpose: 'One row per company and port: how much of its trade goes through the port, as of when, and the evidence that says so.',
        columns: [
          { slot: 'company', name: 'Company', type: 'text', role: 'entity', entity: { kind: 'organization', scheme: 'name' }, required: true, headers: ['company', 'issuer', 'shipper', 'importer', 'exporter', 'firm'], meaning: 'The exposed company.', example: 'Synthetic Corp' },
          { slot: 'ticker', name: 'Ticker', type: 'text', role: 'entity', entity: { kind: 'instrument', scheme: 'ticker' }, required: false, headers: ['ticker', 'symbol'], meaning: 'The company’s listed instrument, when it has one. Kept apart from the company.', example: 'SYNC' },
          { slot: 'port_code', name: 'Port code', type: 'text', role: 'place', place: { match: 'un-locode' }, required: true, headers: ['port code', 'locode', 'unlocode', 'port'], meaning: 'The port’s UN/LOCODE, the same code the port calls use.', example: 'NLRTM' },
          { slot: 'share', name: 'Share through port', type: 'number', role: 'measure', unit: '%', required: false, headers: ['share', 'share pct', 'exposure', 'percent', 'share of volume'], meaning: 'The share of the company’s trade or revenue through the port, as the evidence states it.', example: 18 },
          { slot: 'evidence', name: 'Evidence', type: 'text', role: 'note', required: true, headers: ['evidence', 'source', 'citation', 'reference', 'url'], meaning: 'Where the exposure is stated: a filing, a report or a web address.', example: 'Annual report 2025, page 42' },
          { slot: 'as_of', name: 'As of', type: 'date', role: 'time', required: true, headers: ['as of', 'as_of', 'date'], meaning: 'When the evidence says it was true.', example: '2026-06-30' },
        ],
        keys: [['company', 'port_code']],
        checks: [{ kind: 'range', column: 'share', min: 0, max: 100, severity: 'hold' }, { kind: 'not-blank', column: 'evidence', severity: 'hold' }],
        graph: { nodes: [{ column: 'company' }, { column: 'port_code' }, { column: 'ticker' }], links: [{ from: 'company', to: 'port_code', label: 'ships through' }, { from: 'company', to: 'ticker', label: 'traded as' }], numbers: ['share'] },
        notes: ['Exposure is what the cited evidence states, as of its date; it is not inferred from shared names.'],
      },
      { slot: 'port_calls', title: 'Daily port calls', required: true, transaction: 'snapshot', purpose: 'The port activity dataset this brief reads: choose one you already follow, or set one up from a file.', sameAs: { template: 'port-activity', table: 'port_calls' }, columns: [], keys: [], checks: [], notes: [] },
    ],
    report: {
      title: 'Supply-chain disruption brief',
      sections: [
        { heading: 'Ports that fell', text: 'Watched ports against their 28-day average. Read the exposure table below with it: a company is exposed to a fall only through the ports its evidence names.', blocks: [{ table: 'port_calls', title: 'Ports against their 28-day average', view: 'compare', compare: { value: 'calls', time: 'date', by: ['port_code'], days: 28, period: 'day', aggregate: 'sum' }, rows: 20 }] },
        { heading: 'Who is exposed', blocks: [{ table: 'exposure', title: 'Company exposure by port', view: 'table', columns: ['company', 'ticker', 'port_code', 'share', 'as_of', 'evidence'], sort: { column: 'share', order: 'desc' }, rows: 50 }] },
        { heading: 'Port calls over time', blocks: [{ table: 'port_calls', title: 'Daily port calls', view: 'chart', chart: { kind: 'line', x: 'date', y: 'calls', series: 'port_code', aggregate: 'sum' } }] },
        { heading: 'Caveats', text: 'Exposure shares are as the evidence states them, as of its date. A fall in port calls is not by itself a loss for a company: inventories, other ports and contracts matter. Neural Map shows the companies and ports as linked records.' },
      ],
    },
    alerts: [
      { table: 'port_calls', name: 'An exposed port falls', condition: { kind: 'change', column: 'calls', direction: 'falls', percent: 30, days: 28 }, importance: 'interrupt' },
    ],
    graph: ['exposure'],
    map: ['port_calls'],
    sources: [],
    limits: ['The brief reads the two datasets side by side; it does not join rows across them, so the exposure table lists every company’s ports whether or not they fell.'],
  },
] satisfies DatasetTemplate[]);

export function datasetTemplate(id: string): DatasetTemplate | undefined {
  return DATASET_TEMPLATES.find(template => template.id === id || templateKey(template) === id);
}

// ---------- matching a file's columns to a template table ----------

/** Header text compared without case, spaces, punctuation or a trailing unit in brackets. */
export const headerWords = (text: string) => text.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9]+/g, '');

export type FileColumn = { id: string; name: string; sourceHeader: string; type: ColumnType };
export type TableMatch = {
  /** Template column slot → file column ID (or null). */
  mapping: Record<string, string | null>;
  missing: string[];
  /** A oneOf group with no column matched, by the slots' names. */
  missingOneOf: string[][];
  /** Slot → why the column the operator chose does not fit. */
  problems: Record<string, string>;
  key: string[] | null;
  unused: string[];
};

const fits = (want: ColumnType, have: ColumnType) => want === have || want === 'text' || (want === 'datetime' && have === 'date') || (want === 'date' && have === 'datetime');
const typeWords: Record<ColumnType, string> = { number: 'numbers', text: 'text', boolean: 'true or false values', date: 'dates', datetime: 'dates and times' };

/** Suggests a file column for each template column by its header words (exact first, then a header that contains the
 * words), never the same file column twice. `chosen` keeps the operator's own choices, including "none". */
export function matchTemplateTable(table: TemplateTable, columns: readonly FileColumn[], chosen: Record<string, string | null> = {}): TableMatch {
  const mapping: Record<string, string | null> = {};
  const used = new Set<string>(Object.values(chosen).filter((id): id is string => Boolean(id)));
  const words = new Map(columns.map(column => [column.id, headerWords(column.sourceHeader || column.name)]));
  for (const slot of table.columns) if (slot.slot in chosen) mapping[slot.slot] = chosen[slot.slot];
  for (const pass of ['exact', 'contains'] as const) {
    for (const slot of table.columns) {
      if (slot.slot in mapping && (mapping[slot.slot] !== undefined)) continue;
      // The template's own column name counts as a header, so its blank workbook matches itself.
      const wanted = [slot.name, ...slot.headers].map(headerWords).filter(Boolean);
      const found = columns.find(column => !used.has(column.id) && fits(slot.type, column.type) && wanted.some(word => pass === 'exact' ? words.get(column.id) === word : word.length >= 4 && (words.get(column.id) ?? '').includes(word)));
      if (found) { mapping[slot.slot] = found.id; used.add(found.id); }
    }
  }
  for (const slot of table.columns) if (!(slot.slot in mapping)) mapping[slot.slot] = null;
  const problems: Record<string, string> = {};
  for (const slot of table.columns) {
    const id = mapping[slot.slot];
    const column = id ? columns.find(item => item.id === id) : undefined;
    if (id && !column) { problems[slot.slot] = 'That column is not in this file.'; continue; }
    if (column && !fits(slot.type, column.type)) problems[slot.slot] = `“${column.name}” reads as ${typeWords[column.type]}; ${slot.name} needs ${typeWords[slot.type]}.`;
  }
  const missing = table.columns.filter(slot => slot.required && !mapping[slot.slot]).map(slot => slot.slot);
  const missingOneOf = (table.oneOf ?? []).filter(group => !group.some(slot => mapping[slot])).map(group => [...group]);
  const keySlots = table.keys.find(key => key.every(slot => mapping[slot] && !problems[slot])) ?? null;
  const mappedIds = new Set(Object.values(mapping).filter(Boolean));
  return { mapping, missing, missingOneOf, problems, key: keySlots ? keySlots.map(slot => mapping[slot]!) : null, unused: columns.filter(column => !mappedIds.has(column.id)).map(column => column.id) };
}

export const tableMatchReady = (match: TableMatch) => !match.missing.length && !match.missingOneOf.length && !Object.keys(match.problems).length && Boolean(match.key);

/** The table as it is matched and built: another template's table when this one says `sameAs`. */
export function templateTable(template: DatasetTemplate, slot: string): TemplateTable | undefined {
  const table = template.tables.find(item => item.slot === slot);
  if (!table?.sameAs) return table;
  const other = datasetTemplate(table.sameAs.template)?.tables.find(item => item.slot === table.sameAs!.table);
  return other ? { ...other, slot: table.slot, title: table.title, purpose: table.purpose, required: table.required } : undefined;
}

// ---------- building the dataset, its uses and the first report ----------


/** The dataset a reviewed match makes: template columns take the template's name, meaning and unit and count as
 * confirmed (the operator reviewed the match); the file's other columns keep the reader's suggestion. Nothing is
 * renamed in the source: each column keeps its header in the original. */
export function templateCreateInput(template: DatasetTemplate, table: TemplateTable, file: { original: string; read: DatasetRead; columns: readonly DatasetColumn[] },
  match: TableMatch, options: { name: string; sensitivity: 'normal' | 'private' | 'local_only'; source: DatasetSource; places?: DatasetPlaces }): DatasetCreateInput {
  if (!tableMatchReady(match)) throw Error('The match is not complete yet.');
  const bySlot = new Map(table.columns.map(slot => [slot.slot, slot]));
  const slotOf = new Map(Object.entries(match.mapping).filter((entry): entry is [string, string] => Boolean(entry[1])).map(([slot, id]) => [id, bySlot.get(slot)!]));
  const taken = new Set([...slotOf.values()].map(slot => slot.name.toLowerCase()));
  const columns = file.columns.map((column): DatasetColumn => {
    const slot = slotOf.get(column.id);
    if (!slot) return taken.has(column.name.toLowerCase()) ? { ...column, name: `${column.name} (file)`.slice(0, 120) } : { ...column };
    const { place: _place, entity: _entity, unit: _unit, direction: _direction, ...rest } = column;
    // A code read as a number (a CIK, a port number) is kept as text, so leading zeros survive.
    return { ...rest, name: slot.name, type: slot.type === 'text' ? 'text' : column.type, role: slot.role, confirmed: true, ...(slot.unit ? { unit: slot.unit } : {}), ...(slot.direction ? { direction: slot.direction } : {}),
      ...(slot.place ? { place: slot.place } : {}), ...(slot.entity ? { entity: slot.entity } : {}) };
  });
  const id = (slot: string) => match.mapping[slot] ?? null;
  const checks: DatasetCheck[] = [];
  for (const check of table.checks) {
    const next = `k${checks.length + 1}`;
    if (check.kind === 'required-columns') { const ids = check.columns.map(id).filter((value): value is string => Boolean(value)); if (ids.length) checks.push({ id: next, kind: 'required-columns', columns: ids, severity: check.severity }); }
    else if (check.kind === 'row-drop') checks.push({ id: next, kind: 'row-drop', maxDropPercent: check.maxDropPercent, severity: check.severity });
    else if (check.kind === 'compare') { const left = id(check.left), right = id(check.right); if (left && right) checks.push({ id: next, kind: 'compare', left, op: check.op, right, severity: check.severity }); }
    else { const column = id(check.column); if (!column) continue;
      if (check.kind === 'range') checks.push({ id: next, kind: 'range', column, ...(check.min !== undefined ? { min: check.min } : {}), ...(check.max !== undefined ? { max: check.max } : {}), severity: check.severity });
      else if (check.kind === 'not-future') checks.push({ id: next, kind: 'not-future', column, toleranceHours: check.toleranceHours, severity: check.severity });
      else checks.push({ id: next, kind: 'not-blank', column, severity: check.severity }); }
  }
  const description = [`${template.title}: ${table.title}. ${table.purpose}`, ...table.notes].join(' ').slice(0, 2000);
  return {
    name: options.name, description, original: file.original, read: file.read, transaction: table.transaction, columns, key: match.key!, source: options.source,
    ...(table.cadence ? { cadence: table.cadence } : {}), checks, sensitivity: options.sensitivity, template: templateKey(template),
    ...(options.places ? { places: options.places } : {}),
  };
}

const hasOwnPoint = (table: TemplateTable, mapping: Record<string, string | null>) => {
  const lat = table.columns.find(column => column.role === 'latitude'), lng = table.columns.find(column => column.role === 'longitude');
  return Boolean(lat && lng && mapping[lat.slot] && mapping[lng.slot]);
};

/** How a table takes its World Map points from the template's places table (B2): the first code pair both have matched,
 * as slots. Null when the table has its own latitude and longitude, or the places table is not set up. */
export function templatePlacesLink(template: DatasetTemplate, slot: string, mappings: Readonly<Record<string, Record<string, string | null> | undefined>>): { from: string; column: string; key: string } | null {
  const link = template.places?.find(item => item.table === slot);
  const own = mappings[slot], list = link ? mappings[link.from] : undefined;
  const table = templateTable(template, slot);
  if (!link || !own || !list || !table || hasOwnPoint(table, own)) return null;
  const listTable = templateTable(template, link.from);
  if (!listTable || !hasOwnPoint(listTable, list)) return null;
  const pair = link.by.find(([column, key]) => own[column] && list[key]);
  return pair ? { from: link.from, column: pair[0], key: pair[1] } : null;
}

/** The Neural Map graph the template suggests, over the matched columns; null when none of its node columns matched.
 * Nodes are only Thing and Place columns: a port known only by the source's own ID is not a node (its identity would be
 * a guess). A table placed by the template's places table (`list`, its mapping) takes a node column it lacks from the
 * list (B2b): a PortWatch file then makes port nodes keyed by the list's UN/LOCODE, named by the list's port name. */
export function templateGraph(table: TemplateTable, mapping: Record<string, string | null>, list?: Record<string, string | null>): DatasetGraph | null {
  if (!table.graph) return null;
  const nodes = table.graph.nodes.flatMap(node => {
    if (mapping[node.column]) return [{ column: mapping[node.column]!, ...(node.label && mapping[node.label] ? { label: mapping[node.label]! } : {}) }];
    if (!list?.[node.column]) return [];
    const label = node.label ? (list[node.label] ? PLACES_REF + list[node.label] : mapping[node.label]) : null;
    return [{ column: PLACES_REF + list[node.column], ...(label ? { label } : {}) }];
  });
  if (!nodes.length) return null;
  const links = table.graph.links.filter(link => mapping[link.from] && mapping[link.to]).map(link => ({ from: mapping[link.from]!, to: mapping[link.to]!, label: link.label }));
  const numbers = table.graph.numbers.filter(slot => mapping[slot]).map(slot => mapping[slot]!);
  return { nodes, links, numbers };
}

/** What a matched table can feed, and what it still needs, in the operator's words. World Map draws rows that have a
 * latitude and a longitude; a place given only as a code takes its point from a places list (`placed`) or waits for one. */
export type TemplateUses = { graph: DatasetGraph | null; graphNeeds: string | null; map: boolean; mapNeeds: string | null };
export function templateUses(template: DatasetTemplate, table: TemplateTable, mapping: Record<string, string | null>, placed = false, listMapping?: Record<string, string | null>): TemplateUses {
  const name = (slot: string) => table.columns.find(column => column.slot === slot)?.name ?? slot;
  const graph = template.graph.includes(table.slot) ? templateGraph(table, mapping, placed ? listMapping : undefined) : null;
  const listSlot = template.places?.find(item => item.table === table.slot)?.from;
  const listTable = listSlot ? templateTable(template, listSlot) : undefined;
  const graphNeeds = !template.graph.includes(table.slot) || graph ? null
    : `Neural Map needs a ${table.graph!.nodes.map(node => name(node.column)).join(' or ')} column${listTable ? `, or a ${listTable.title} table that gives it` : ''}.`;
  const wantsMap = template.map.includes(table.slot);
  const lat = table.columns.find(column => column.role === 'latitude'), lng = table.columns.find(column => column.role === 'longitude');
  const map = wantsMap && (placed || Boolean(lat && lng && mapping[lat.slot] && mapping[lng.slot]));
  const coded = table.columns.find(column => column.role === 'place' && column.place?.match !== 'name' && mapping[column.slot]);
  const mapNeeds = !wantsMap || map ? null
    : listTable ? `World Map needs a latitude and a longitude column, or a ${listTable.title} table that gives them.`
    : coded ? `World Map needs a latitude and a longitude: “${coded.name}” holds codes, so choose a places list for them in the dataset’s Columns.`
    : 'World Map needs a latitude and a longitude column.';
  return { graph, graphNeeds, map, mapNeeds };
}

/** A table of the template as it was set up: its dataset and the column each slot became (by column ID and name). */
export type TemplateTableSetup = { datasetId: string; name: string; mapping: Record<string, string | null>; columnNames: Record<string, string> };

/** An alert rule input as the Alerts feature takes it (POST /api/alerts/dataset-rules); conditions name column IDs. */
export type TemplateAlertRule = {
  name: string; datasetId: string; importance: 'interrupt' | 'digest'; enabled: boolean; notifyAt: 'interrupt' | 'digest' | 'off';
  sendTo: Array<{ channelId: string; minTier: 'interrupt' | 'digest' }>;
  condition: { kind: 'change'; column: string; direction: 'falls' | 'rises'; percent: number; days: number } | { kind: 'threshold'; column: string; op: 'above' | 'below'; value: number }
    | { kind: 'revised'; column: string; edition: string; order: string; percent: number }
    | { kind: 'health'; events: Array<'held' | 'check-failed' | 'stale' | 'source-error'> };
};

/** The slots an alert reads: it is offered only when each was matched. */
export function templateAlertSlots(alert: TemplateAlert): string[] {
  const condition = alert.condition;
  return condition.kind === 'health' ? [] : condition.kind === 'revised' ? [condition.column, condition.edition, condition.order] : [condition.column];
}

/** The alert rules the template offers, for the tables that were set up and whose columns matched. They are sent to no
 * channel: the operator adds channels in Alerts. */
export function templateAlertRules(template: DatasetTemplate, setups: Record<string, TemplateTableSetup>, include: (index: number) => boolean = () => true): TemplateAlertRule[] {
  return template.alerts.flatMap((alert, index): TemplateAlertRule[] => {
    const setup = setups[alert.table];
    if (!setup || !include(index)) return [];
    const condition = alert.condition;
    if (templateAlertSlots(alert).some(slot => !setup.mapping[slot])) return [];
    const resolved: TemplateAlertRule['condition'] = condition.kind === 'health' ? { kind: 'health', events: [...condition.events] }
      : condition.kind === 'revised' ? { ...condition, column: setup.mapping[condition.column]!, edition: setup.mapping[condition.edition]!, order: setup.mapping[condition.order]! }
      : { ...condition, column: setup.mapping[condition.column]! };
    return [{ name: `${alert.name} · ${setup.name}`.slice(0, 80), datasetId: setup.datasetId, condition: resolved, importance: alert.importance, enabled: true, notifyAt: alert.importance, sendTo: [] }];
  });
}

/** Whether a section's needs (`slot` in the first table, or `table.slot`) are all set up. */
function sectionReady(template: DatasetTemplate, section: TemplateSection, setups: Record<string, TemplateTableSetup>) {
  const mapped = (need: string) => {
    const [table, slot] = need.includes('.') ? need.split('.') : [template.tables[0].slot, need];
    return Boolean(setups[table]?.mapping[slot]);
  };
  return (section.needs ?? []).every(mapped) && !(section.without ?? []).some(mapped);
}

/** One godseye-dataset block, with every slot turned into its column's name; null when a column it needs is missing. */
export function templateBlock(block: TemplateViewBlock, setup: TemplateTableSetup | undefined): Record<string, unknown> | null {
  if (!setup) return null;
  const name = (slot: string) => setup.columnNames[slot];
  const names = (slots: readonly string[] | undefined) => slots?.map(name).filter(Boolean);
  const out: Record<string, unknown> = { version: 1, dataset: setup.datasetId, view: block.view, title: block.title, ...(block.note ? { note: block.note } : {}) };
  if (block.columns) { const columns = names(block.columns)!; if (!columns.length) return null; out.columns = columns; }
  if (block.where) { if (!name(block.where.column)) return null; out.where = { column: name(block.where.column), equals: [...block.where.equals] }; }
  if (block.range && name(block.range.column)) out.range = { ...block.range, column: name(block.range.column) };
  if (block.sort) { const column = name(block.sort.column); if (column) out.sort = { column, order: block.sort.order }; }
  if (block.rows) out.rows = block.rows;
  if (block.chart) {
    const x = name(block.chart.x), y = name(block.chart.y);
    if (!x || !y) return null;
    const series = block.chart.series ? name(block.chart.series) : undefined;
    out.chart = { kind: block.chart.kind, x, y, ...(series ? { series } : {}), aggregate: block.chart.aggregate };
  }
  if (block.compare) {
    const value = name(block.compare.value), time = name(block.compare.time);
    if (!value || !time) return null;
    const by = names(block.compare.by) ?? [];
    out.compare = { value, time, ...(by.length ? { by } : {}), ...(block.compare.days ? { days: block.compare.days } : {}), ...(block.compare.against ? { against: block.compare.against } : {}),
      ...(block.compare.period ? { period: block.compare.period } : {}), ...(block.compare.aggregate ? { aggregate: block.compare.aggregate } : {}) };
  }
  return out;
}

/** A grouping column that is not matched is replaced by the matched columns of its oneOf group, so a port known by the
 * source's ID and name still gets one comparison row per port, labelled with both. A oneOf group lists identifiers from
 * the most exact to the most readable: a chart's series (one column) takes the most readable one that matched. */
function withGroupFallback(block: TemplateViewBlock, table: TemplateTable | undefined, setup: TemplateTableSetup | undefined): TemplateViewBlock {
  if (!setup || !table?.oneOf) return block;
  const others = (slot: string) => setup.columnNames[slot] ? [slot] : (table.oneOf!.find(item => item.includes(slot))?.filter(other => setup.columnNames[other]) ?? [slot]);
  const readable = (slot: string) => others(slot).at(-1) ?? slot;
  const all = (slots: readonly string[]) => [...new Set(slots.flatMap(others))];
  return {
    ...block,
    ...(block.compare?.by ? { compare: { ...block.compare, by: all(block.compare.by).slice(0, 3) } } : {}),
    ...(block.chart?.series ? { chart: { ...block.chart, series: readable(block.chart.series) } } : {}),
    ...(block.columns ? { columns: all(block.columns) } : {}),
  };
}

/** The first report: the template's sections whose needs are set up, each live block naming the dataset by its ID, then
 * the sources (with the citation a source asks for) and the template's limits. It holds no figures of its own. */
export function templateReport(template: DatasetTemplate, setups: Record<string, TemplateTableSetup>, madeOn: string): { title: string; markdown: string } {
  const lines: string[] = [`*Made from the ${template.title} template on ${madeOn}. Every table and chart below reads a live dataset and changes when a new version is accepted.*`];
  for (const section of template.report.sections) {
    if (!sectionReady(template, section, setups)) continue;
    const blocks = (section.blocks ?? []).map(block => templateBlock(withGroupFallback(block, templateTable(template, block.table), setups[block.table]), setups[block.table])).filter((block): block is Record<string, unknown> => Boolean(block));
    if (section.blocks?.length && !blocks.length) continue;
    lines.push('', `## ${section.heading}`);
    if (section.text) lines.push('', section.text);
    for (const block of blocks) lines.push('', '```godseye-dataset', JSON.stringify(block), '```');
  }
  const notes = [...new Set(Object.keys(setups).flatMap(slot => templateTable(template, slot)?.notes ?? []))];
  if (template.sources.length || notes.length || template.limits.length) {
    lines.push('', '## Sources and limits', '');
    for (const source of template.sources) lines.push(`- **${source.name}** (${source.url}): ${source.covers} ${source.terms}${source.citation ? ` Cite as: “${source.citation}”` : ''}`);
    for (const setup of Object.values(setups)) lines.push(`- Live dataset “${setup.name}” in Analytics, with its versions, checks and original files.`);
    for (const note of notes) lines.push(`- ${note}`);
    for (const limit of template.limits) lines.push(`- ${limit}`);
  }
  return { title: template.report.title, markdown: lines.join('\n') };
}
