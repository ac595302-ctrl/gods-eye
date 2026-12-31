/** Rows of one table as bytes, the same bytes for the same rows on every machine and in every version.
 *
 * Column by column: values of one column are alike, so they compress far better than whole rows. SQLite's own five kinds of
 * value are kept exactly (an integer 1 is not a real 1.0), which is why integers are read and written as BigInt. */
export type CellValue = null | bigint | number | string | Buffer;
const NULL = 0, INT = 1, REAL = 2, TEXT = 3, BLOB = 4;
const MAGIC = Buffer.from('GER1');

class Bytes {
  private buffer = Buffer.allocUnsafe(1 << 18);
  private length = 0;
  private room(size: number) {
    if (this.length + size <= this.buffer.length) return;
    const larger = Buffer.allocUnsafe(Math.max(this.buffer.length * 2, this.length + size));
    this.buffer.copy(larger, 0, 0, this.length);
    this.buffer = larger;
  }
  byte(value: number) { this.room(1); this.buffer[this.length++] = value; }
  varint(value: number) { this.room(8); while (value >= 128) { this.buffer[this.length++] = (value % 128) | 128; value = Math.floor(value / 128); } this.buffer[this.length++] = value; }
  bigVarint(value: bigint) { this.room(10); while (value >= 128n) { this.buffer[this.length++] = Number(value & 127n) | 128; value >>= 7n; } this.buffer[this.length++] = Number(value); }
  double(value: number) { this.room(8); this.buffer.writeDoubleLE(value, this.length); this.length += 8; }
  raw(bytes: Buffer) { this.room(bytes.length); bytes.copy(this.buffer, this.length); this.length += bytes.length; }
  end() { return Buffer.from(this.buffer.subarray(0, this.length)); }
}

const zigzag = (value: bigint) => (value >= 0n ? value << 1n : ((-value) << 1n) - 1n);
const unzigzag = (value: bigint) => (value & 1n ? -((value + 1n) >> 1n) : value >> 1n);

export function encodeRows(columns: number, rows: readonly CellValue[][]): Buffer {
  const out = new Bytes();
  out.raw(MAGIC); out.varint(columns); out.varint(rows.length);
  for (let column = 0; column < columns; column++) {
    for (const row of rows) { const value = row[column]; out.byte(value === null ? NULL : typeof value === 'bigint' ? INT : typeof value === 'number' ? REAL : typeof value === 'string' ? TEXT : BLOB); }
    const texts: Buffer[] = [];
    for (const row of rows) {
      const value = row[column];
      if (value === null) continue;
      if (typeof value === 'bigint') { const coded = zigzag(value); if (coded < 1n << 50n) out.varint(Number(coded)); else out.bigVarint(coded); }
      else if (typeof value === 'number') out.double(value);
      else { const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : value; out.varint(bytes.length); texts.push(bytes); }
    }
    for (const bytes of texts) out.raw(bytes);
  }
  return out.end();
}

export function decodeRows(bytes: Buffer): CellValue[][] {
  if (!bytes.subarray(0, 4).equals(MAGIC)) throw Error('These are not stored rows.');
  let at = 4;
  const varint = () => { let value = 0, scale = 1; for (;;) { const byte = bytes[at++]; value += (byte & 127) * scale; if (byte < 128) return value; scale *= 128; } };
  const bigVarint = () => { let value = 0n, shift = 0n; for (;;) { const byte = bytes[at++]; value |= BigInt(byte & 127) << shift; if (byte < 128) return value; shift += 7n; } };
  const columns = varint(), count = varint(), rows: CellValue[][] = Array.from({ length: count }, () => new Array(columns).fill(null));
  for (let column = 0; column < columns; column++) {
    const kinds = bytes.subarray(at, at + count), sized: Array<[number, number]> = [];
    at += count;
    for (let row = 0; row < count; row++) {
      if (kinds[row] === INT) rows[row][column] = unzigzag(bigVarint());
      else if (kinds[row] === REAL) { rows[row][column] = bytes.readDoubleLE(at); at += 8; }
      else if (kinds[row] !== NULL) sized.push([row, varint()]);
    }
    for (const [row, size] of sized) { rows[row][column] = kinds[row] === TEXT ? bytes.toString('utf8', at, at + size) : Buffer.from(bytes.subarray(at, at + size)); at += size; }
  }
  if (at !== bytes.length) throw Error('Stored rows have a wrong length.');
  return rows;
}
