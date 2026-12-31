import fs from 'node:fs';
import zlib from 'node:zlib';
import { readExactly } from './boxedPieces';
import type { PointColumns, PointLayer } from './pointLayers';

/** A parsed point layer kept on disk beside its dataset revision (a rebuildable projection of the publisher's file).
 * Reading it takes a few hundred milliseconds for the 418,000 UCDP events, where parsing the publisher's file took 2.3 s
 * uncontended and 13.9 s at a busy start-up (native, 28 Nov 2026). It lives in the revision's directory, so pruning a
 * revision removes it, and it names its revision and format, so a stale or damaged copy is ignored and rebuilt.
 *
 * Format 2 (28 Nov 2026): numeric columns as raw arrays; each text column as a row index into one table of distinct
 * strings (UTF-8 bytes with offsets). Format 1 kept the text as one gzip JSON; parsing it left the loaded layer holding
 * about 400 MB (each string a slice of the 81 MB text, so all of it stayed). Distinct strings are decoded one by one
 * and shared by every row that has them: the event layer's dyad names, countries, dates and places repeat. Format 1
 * copies are still read, so the caller can rewrite them once. */

const VERSION = 2, NONE = 0xffffffff;
type NumericName = 'lng' | 'lat' | 'kind' | 'size' | 'year';
const TYPES = { Float32Array, Uint8Array, Int16Array, Uint32Array } as const;
type Column = { offset: number; length: number; type: keyof typeof TYPES };
type Text = ReadonlyArray<string | null | undefined>;
type Header = { version: number; id: string; datasetId: string; revision: string; count: number; unplaced: number; kinds: string[]; sizeUnit: string;
  columns: Record<string, Column>; detailKeys?: string[]; tableOffset?: number; textOffset?: number };

function textColumns(layer: PointLayer): Array<[string, Text]> {
  return [['ids', layer.ids], ['labels', layer.labels], ['country', layer.country], ['region', layer.region],
    ...Object.entries(layer.detail).map(([key, values]): [string, Text] => [`detail.${key}`, values])];
}

export function savePointLayer(file: string, layer: PointLayer) {
  const table: string[] = [], at = new Map<string, number>();
  const encode = (values: Text) => {
    const index = new Uint32Array(values.length);
    for (let row = 0; row < values.length; row++) {
      const value = values[row];
      if (value === null || value === undefined) { index[row] = NONE; continue; }
      let position = at.get(value);
      if (position === undefined) { position = table.length; table.push(value); at.set(value, position); }
      index[row] = position;
    }
    return index;
  };
  const arrays: Array<[string, Float32Array | Uint8Array | Int16Array | Uint32Array]> = [['lng', layer.lng], ['lat', layer.lat], ['kind', layer.kind], ['size', layer.size], ['year', layer.year],
    ...textColumns(layer).map(([name, values]): [string, Uint32Array] => [`text:${name}`, encode(values)])];
  const bytes = table.map(value => Buffer.from(value, 'utf8'));
  const offsets = new Uint32Array(table.length + 1);
  let total = 0;
  bytes.forEach((piece, index) => { offsets[index] = total; total += piece.length; });
  offsets[table.length] = total;
  arrays.push(['table', offsets]);
  const parts: Buffer[] = [];
  const columns: Header['columns'] = {};
  let offset = 0;
  for (const [name, array] of arrays) {
    const piece = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    columns[name] = { offset, length: array.length, type: array.constructor.name as keyof typeof TYPES };
    parts.push(piece);
    offset += piece.length;
    const pad = (8 - (offset % 8)) % 8;
    if (pad) { parts.push(Buffer.alloc(pad)); offset += pad; }
  }
  const header: Header = { version: VERSION, id: layer.id, datasetId: layer.datasetId, revision: layer.revision, count: layer.count, unplaced: layer.unplaced, kinds: layer.kinds,
    sizeUnit: layer.sizeUnit, columns, detailKeys: Object.keys(layer.detail), tableOffset: offset };
  const head = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4); length.writeUInt32LE(head.length, 0);
  const incoming = `${file}.incoming-${process.pid}`;
  fs.writeFileSync(incoming, Buffer.concat([length, head, ...parts, ...bytes]));
  fs.renameSync(incoming, file);
}

/** The kept layer for exactly this revision, or null (missing, another revision or format, or unreadable). Read in one
 * synchronous call: a local file of at most a few tens of megabytes reads in tens of milliseconds, where an async read
 * waited behind DNS lookups in the I/O thread pool for 8-14 s when World Map opened (native, 28 Nov 2026). */
export async function loadPointLayer(file: string, revision: string): Promise<PointLayer | null> {
  try {
    const buffer = fs.readFileSync(file);
    const headLength = buffer.readUInt32LE(0);
    const header = JSON.parse(buffer.subarray(4, 4 + headLength).toString('utf8')) as Header;
    if ((header.version !== VERSION && header.version !== 1) || header.revision !== revision) return null;
    const base = 4 + headLength;
    const column = (name: string) => {
      const { offset, length, type } = header.columns[name];
      const Type = TYPES[type];
      if (!Type) throw Error('Unknown column type.');
      // Copied into its own aligned buffer: a view into the file buffer may not sit on the type's alignment.
      const bytes = buffer.subarray(base + offset, base + offset + length * Type.BYTES_PER_ELEMENT);
      if (bytes.length !== length * Type.BYTES_PER_ELEMENT) throw Error('The kept layer is cut short.');
      const out = new Type(length);
      Buffer.from(out.buffer).set(bytes);
      return out;
    };
    let text: Pick<PointLayer, 'ids' | 'labels' | 'country' | 'region' | 'detail'>;
    if (header.version === 1) {
      text = JSON.parse(zlib.gunzipSync(buffer.subarray(base + header.textOffset!)).toString('utf8'));
    } else {
      const offsets = column('table') as Uint32Array, start = base + header.tableOffset!;
      if (start + offsets[offsets.length - 1] > buffer.length) throw Error('The kept layer is cut short.');
      const strings = new Array<string>(offsets.length - 1);
      for (let index = 0; index < strings.length; index++) strings[index] = buffer.toString('utf8', start + offsets[index], start + offsets[index + 1]);
      const decode = (name: string) => {
        const index = column(`text:${name}`) as Uint32Array, out = new Array<string | null>(index.length);
        for (let row = 0; row < index.length; row++) { const at = index[row]; out[row] = at === NONE ? null : strings[at]; }
        return out;
      };
      text = { ids: decode('ids') as string[], labels: decode('labels') as string[], country: decode('country') as string[], region: decode('region'),
        detail: Object.fromEntries((header.detailKeys || []).map(key => [key, decode(`detail.${key}`) as string[]])) };
    }
    const layer: PointLayer = { id: header.id as PointLayer['id'], datasetId: header.datasetId, revision: header.revision, count: header.count, unplaced: header.unplaced,
      lng: column('lng') as Float32Array, lat: column('lat') as Float32Array, kind: column('kind') as Uint8Array, kinds: header.kinds, size: column('size') as Float32Array, sizeUnit: header.sizeUnit,
      year: column('year') as Int16Array, ...text };
    if (layer.lng.length !== layer.count || layer.lat.length !== layer.count) return null;
    return layer;
  } catch {
    return null;
  }
}

export interface PointText { id: string | null; label: string | null; country: string | null; region: string | null; detail: Record<string, string> }
/** A layer whose numbers are in memory and whose text stays where it is: `text` reads the rows a view shows. The parsed
 * strings of 230,000 towns and 418,000 events stayed in the server for as long as it ran (owner, 22 Dec 2026). */
export interface PointRows { columns: PointColumns; bytes: number; text(rows: readonly number[]): PointText[] }

const TEXTS = ['ids', 'labels', 'country', 'region'] as const;
const pointText = (rows: readonly number[], keys: readonly string[], value: (name: string, at: number) => string | null | undefined): PointText[] => rows.map((_, at) => ({
  id: value('ids', at) ?? null, label: value('labels', at) ?? null, country: value('country', at) || null, region: value('region', at) || null,
  detail: Object.fromEntries(keys.flatMap(key => { const text = value(`detail.${key}`, at); return text ? [[key, text]] : []; })) }));

/** The same reading over a parsed layer, for a disk that cannot take the kept copy. */
export function pointRowsOf(layer: PointLayer, bytes: number): PointRows {
  const { ids, labels, country, region, detail, ...columns } = layer, texts = new Map(textColumns(layer));
  return { columns, bytes, text: rows => pointText(rows, Object.keys(detail), (name, at) => texts.get(name)?.[rows[at]]) };
}

/** Neighbouring strings are read together: in pieces of up to 256 KB, over gaps of up to 4 KB. */
const RUN_BYTES = 256 * 1024, GAP_BYTES = 4096;
export function openPointLayer(file: string, revision: string): PointRows | null {
  const reading = <T>(use: (handle: number) => T) => { const handle = fs.openSync(file, 'r'); try { return use(handle); } finally { fs.closeSync(handle); } };
  try {
    const { header, base, columns } = reading(handle => {
      const headLength = readExactly(handle, 0, 4).readUInt32LE(0);
      if (headLength > 256 * 1024) throw Error('The kept layer has no head.');
      const header = JSON.parse(readExactly(handle, 4, headLength).toString('utf8')) as Header, base = 4 + headLength;
      if (header.version !== VERSION || header.revision !== revision) throw Error('Another revision or format.');
      return { header, base, columns: Object.fromEntries((['lng', 'lat', 'kind', 'size', 'year'] as const).map(name => [name, column(handle, base, header, name)])) as Record<NumericName, any> };
    });
    if (columns.lng.length !== header.count || columns.lat.length !== header.count) return null;
    const keys = header.detailKeys || [], names = [...TEXTS, ...keys.map(key => `detail.${key}`)];
    return {
      columns: { id: header.id as PointLayer['id'], datasetId: header.datasetId, revision: header.revision, count: header.count, unplaced: header.unplaced, kinds: header.kinds, sizeUnit: header.sizeUnit, ...columns },
      bytes: Object.values(columns).reduce((sum, array) => sum + array.byteLength, 0),
      text: rows => reading(handle => {
        const wanted = new Map(names.map(name => { const index = column(handle, base, header, `text:${name}`); return [name, rows.map(row => row < index.length ? index[row] : NONE)]; }));
        const table = column(handle, base, header, 'table'), start = base + header.tableOffset!, strings = new Map<number, string>();
        const need = [...new Set([...wanted.values()].flat())].filter(position => position !== NONE).sort((a, b) => a - b);
        for (let from = 0; from < need.length;) {
          let to = from + 1;
          while (to < need.length && table[need[to]] - table[need[to - 1] + 1] <= GAP_BYTES && table[need[to] + 1] - table[need[from]] <= RUN_BYTES) to += 1;
          const first = table[need[from]], bytes = readExactly(handle, start + first, table[need[to - 1] + 1] - first);
          for (; from < to; from++) strings.set(need[from], bytes.toString('utf8', table[need[from]] - first, table[need[from] + 1] - first));
        }
        return pointText(rows, keys, (name, at) => strings.get(wanted.get(name)![at]));
      }),
    };
  } catch { return null; }
}

function column(handle: number, base: number, header: Header, name: string) {
  const { offset, length, type } = header.columns[name], Type = TYPES[type];
  if (!Type) throw Error('Unknown column type.');
  return new Type(readExactly(handle, base + offset, length * Type.BYTES_PER_ELEMENT).buffer as ArrayBuffer, 0, length);
}
