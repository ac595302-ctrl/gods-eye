/** Minimal ESRI shapefile reader (`.shp` geometry + `.dbf` attributes) for registry boundary and point files such as
 * Natural Earth. Supports null, point, multipoint, polyline and polygon shapes (types 0, 1, 3, 5, 8 and their Z/M
 * forms, whose extra values are ignored). Coordinates are kept as written (Natural Earth: WGS 84 degrees).
 * Publisher files are untrusted: every length and count is checked against the buffer before it is read. */

export type ShapeGeometry =
  | { type: 'null' }
  | { type: 'point'; x: number; y: number }
  | { type: 'multipoint'; points: Float64Array }
  | { type: 'polyline' | 'polygon'; bbox: [number, number, number, number]; rings: Float64Array[] };

export interface ShapeFeature { index: number; geometry: ShapeGeometry; properties: Record<string, string | number | null> }

const fail = (what: string) => new Error(`The shapefile is not readable: ${what}.`);

/** Parts of a polyline/polygon record as interleaved x,y arrays (one array per ring or line). */
function readParts(view: DataView, at: number, end: number): { bbox: [number, number, number, number]; rings: Float64Array[] } {
  if (at + 40 > end) throw fail('short record');
  const bbox: [number, number, number, number] = [view.getFloat64(at, true), view.getFloat64(at + 8, true), view.getFloat64(at + 16, true), view.getFloat64(at + 24, true)];
  const parts = view.getInt32(at + 32, true), points = view.getInt32(at + 36, true);
  if (parts < 0 || points < 0 || parts > points + 1 || at + 40 + parts * 4 + points * 16 > end) throw fail('part counts outside the record');
  const starts: number[] = [];
  for (let index = 0; index < parts; index++) starts.push(view.getInt32(at + 40 + index * 4, true));
  const base = at + 40 + parts * 4, rings: Float64Array[] = [];
  for (let index = 0; index < parts; index++) {
    const from = starts[index], to = index + 1 < parts ? starts[index + 1] : points;
    if (from < 0 || to < from || to > points) throw fail('part offsets out of order');
    const ring = new Float64Array((to - from) * 2);
    for (let point = from; point < to; point++) {
      ring[(point - from) * 2] = view.getFloat64(base + point * 16, true);
      ring[(point - from) * 2 + 1] = view.getFloat64(base + point * 16 + 8, true);
    }
    rings.push(ring);
  }
  return { bbox, rings };
}

export function readShp(buffer: Buffer): ShapeGeometry[] {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buffer.length < 100 || view.getInt32(0, false) !== 9994 || view.getInt32(28, true) !== 1000) throw fail('missing header');
  const declared = view.getInt32(24, false) * 2;
  const end = Math.min(buffer.length, declared > 0 ? declared : buffer.length);
  const shapes: ShapeGeometry[] = [];
  let offset = 100;
  while (offset + 8 <= end) {
    const length = view.getInt32(offset + 4, false) * 2, start = offset + 8, stop = start + length;
    if (length < 4 || stop > end) throw fail('record length outside the file');
    const type = view.getInt32(start, true);
    const at = start + 4;
    if (type === 0) shapes.push({ type: 'null' });
    else if (type === 1 || type === 11 || type === 21) {
      if (at + 16 > stop) throw fail('short point');
      shapes.push({ type: 'point', x: view.getFloat64(at, true), y: view.getFloat64(at + 8, true) });
    } else if (type === 8 || type === 18 || type === 28) {
      if (at + 36 > stop) throw fail('short multipoint');
      const count = view.getInt32(at + 32, true);
      if (count < 0 || at + 36 + count * 16 > stop) throw fail('multipoint count');
      const points = new Float64Array(count * 2);
      for (let index = 0; index < count * 2; index++) points[index] = view.getFloat64(at + 36 + index * 8, true);
      shapes.push({ type: 'multipoint', points });
    } else if ([3, 13, 23, 5, 15, 25].includes(type)) {
      shapes.push({ type: type % 10 === 3 ? 'polyline' : 'polygon', ...readParts(view, at, stop) });
    } else throw fail(`unsupported shape type ${type}`);
    offset = stop;
  }
  return shapes;
}

export interface DbfField { name: string; type: string; length: number; decimals: number }

export function readDbf(buffer: Buffer, encoding: 'utf-8' | 'latin1' = 'utf-8'): { fields: DbfField[]; rows: Array<Record<string, string | number | null>> } {
  if (buffer.length < 33) throw fail('short attribute table');
  const count = buffer.readUInt32LE(4), headerLength = buffer.readUInt16LE(8), recordLength = buffer.readUInt16LE(10);
  if (headerLength < 33 || recordLength < 1 || headerLength + count * recordLength > buffer.length) throw fail('attribute table sizes');
  const fields: DbfField[] = [];
  for (let at = 32; at + 32 <= headerLength && buffer[at] !== 0x0d; at += 32) {
    const name = buffer.subarray(at, at + 11).toString('latin1').replace(/\0.*$/s, '').trim();
    fields.push({ name, type: String.fromCharCode(buffer[at + 11]), length: buffer[at + 16], decimals: buffer[at + 17] });
  }
  if (fields.reduce((sum, field) => sum + field.length, 1) !== recordLength) throw fail('field widths do not match the record length');
  const decoder = new TextDecoder(encoding === 'utf-8' ? 'utf-8' : 'latin1');
  const rows: Array<Record<string, string | number | null>> = [];
  for (let index = 0; index < count; index++) {
    let at = headerLength + index * recordLength;
    const deleted = buffer[at] === 0x2a;
    at += 1;
    const row: Record<string, string | number | null> = {};
    for (const field of fields) {
      const text = decoder.decode(buffer.subarray(at, at + field.length)).replace(/\0+$/, '').trim();
      at += field.length;
      if (field.type === 'N' || field.type === 'F') { const value = text === '' ? NaN : Number(text); row[field.name] = Number.isFinite(value) ? value : null; }
      else if (field.type === 'L') row[field.name] = /^[YyTt]$/.test(text) ? 1 : /^[NnFf]$/.test(text) ? 0 : null;
      else row[field.name] = text === '' ? null : text;
    }
    if (!deleted) rows.push(row);
    else rows.push(Object.fromEntries(fields.map(field => [field.name, null])));
  }
  return { fields, rows };
}

/** Geometry and attributes joined by record order (the shapefile rule). Different counts are refused. */
export function readShapefile(shp: Buffer, dbf: Buffer, encoding: 'utf-8' | 'latin1' = 'utf-8'): ShapeFeature[] {
  const shapes = readShp(shp), table = readDbf(dbf, encoding);
  if (shapes.length !== table.rows.length) throw fail(`${shapes.length} shapes but ${table.rows.length} attribute rows`);
  return shapes.map((geometry, index) => ({ index, geometry, properties: table.rows[index] }));
}
