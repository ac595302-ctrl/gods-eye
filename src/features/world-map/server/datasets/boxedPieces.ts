import fs from 'node:fs';
import zlib from 'node:zlib';

/** Many shapes in one file, each with its box, read one by one: a view of the map reads the shapes inside it and nothing
 * else, and nothing stays in memory (22 Dec 2026: the parsed outlines held about 50 MB of the server for as long as the
 * app ran after one visit to World Map).
 *
 * Owner: the dataset revision whose directory it lies in (removed with it). Rebuildable: it names its revision and
 * format, so a stale or damaged file is ignored and written again from the publisher's file.
 *
 * Layout: u32 head length, JSON head padded to 8 bytes, seven doubles per piece (west, south, east, north, weight,
 * offset, length), then the pieces, each deflated. */

const VERSION = 1, FIELDS = 7;
export type Box = { west: number; south: number; east: number; north: number };
export interface Piece { box: readonly [number, number, number, number]; weight: number; bytes: Uint8Array }

/** Whether a piece's box touches a view; a view may cross 180 degrees (west > east). */
export const touches = (west: number, south: number, east: number, north: number, view: Box) => {
  if (south > view.north || north < view.south) return false;
  return view.west <= view.east ? !(west > view.east || east < view.west) : east >= view.west || west <= view.east;
};

export async function writeBoxedPieces(file: string, revision: string, pieces: Iterable<Piece>, step: () => Promise<void>) {
  const index: number[] = [], packed: Buffer[] = [];
  let offset = 0;
  for (const piece of pieces) {
    const bytes = zlib.deflateRawSync(piece.bytes, { level: 6 });
    index.push(...piece.box, piece.weight, offset, bytes.length); packed.push(bytes); offset += bytes.length;
    await step();
  }
  let head = JSON.stringify({ version: VERSION, revision, count: packed.length });
  while ((4 + Buffer.byteLength(head)) % 8) head += ' ';
  const length = Buffer.alloc(4); length.writeUInt32LE(Buffer.byteLength(head), 0);
  const incoming = `${file}.incoming-${process.pid}`;
  fs.writeFileSync(incoming, Buffer.concat([length, Buffer.from(head), Buffer.from(Float64Array.from(index).buffer), ...packed]));
  fs.renameSync(incoming, file);
}

/** Exactly these bytes of an open file, in a buffer of their own (a number column needs its type's alignment). */
export function readExactly(handle: number, at: number, length: number) {
  const bytes = Buffer.allocUnsafeSlow(length);
  for (let done = 0; done < length;) { const got = fs.readSync(handle, bytes, done, length - done, at + done); if (!got) throw Error('The kept file is cut short.'); done += got; }
  return bytes;
}

export interface BoxedPieces { count: number; touches(at: number, view: Box): boolean; weight(at: number): number; read(at: number): Buffer }

/** Opens the file for one read (`use` is synchronous); null when it is missing, damaged or of another revision. */
export function readBoxedPieces<T>(file: string, revision: string, use: (pieces: BoxedPieces) => T): T | null {
  let handle: number;
  try { handle = fs.openSync(file, 'r'); } catch { return null; }
  try {
    const headLength = readExactly(handle, 0, 4).readUInt32LE(0);
    if (headLength > 4096) return null;
    const head = JSON.parse(readExactly(handle, 4, headLength).toString('utf8')) as { version: number; revision: string; count: number };
    if (head.version !== VERSION || head.revision !== revision || !Number.isSafeInteger(head.count) || head.count < 0 || head.count > 100_000) return null;
    const start = 4 + headLength, bytes = readExactly(handle, start, head.count * FIELDS * 8), index = new Float64Array(bytes.buffer, bytes.byteOffset, head.count * FIELDS), pieces = start + bytes.length;
    return use({ count: head.count,
      touches: (at, view) => touches(index[at * FIELDS], index[at * FIELDS + 1], index[at * FIELDS + 2], index[at * FIELDS + 3], view),
      weight: at => index[at * FIELDS + 4],
      read: at => zlib.inflateRawSync(readExactly(handle, pieces + index[at * FIELDS + 5], index[at * FIELDS + 6])) });
  } catch { return null; } finally { fs.closeSync(handle); }
}
