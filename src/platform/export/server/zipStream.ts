import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createDeflateRaw, crc32 } from 'node:zlib';

/** A compressed ZIP archive written as it is made (F-407 A5), for packages too large to build in memory: an Excel file
 * of a 250,000-row dataset. Each entry is deflated as its pieces arrive, and its checksum and sizes follow it in a data
 * descriptor (ZIP "bit 3"), so nothing waits for the whole entry. The archive is refused before it would need ZIP64
 * (4 GiB or 65,535 entries); every reader that opens Office files reads this form. */
export type ZipSink = { write(chunk: Buffer): Promise<void> };
type Central = { name: Buffer; crc: number; compressed: number; size: number; offset: number; time: number; date: number; flags: number; method: number };

const LIMIT = 0xffff_ffff;

/** A sink for an HTTP response or any writable stream: waits when the stream asks for it, fails once it is closed. */
export function writableSink(stream: NodeJS.WritableStream & { destroyed?: boolean; writableEnded?: boolean }): ZipSink {
  return {
    async write(chunk) {
      if (stream.destroyed || stream.writableEnded) throw new Error('The download was closed.');
      if (stream.write(chunk)) return;
      // Both listeners go once either fires, so a long download does not gather listeners.
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => { stream.removeListener('drain', drained); stream.removeListener('close', closed); };
        const drained = () => { cleanup(); resolve(); };
        const closed = () => { cleanup(); reject(new Error('The download was closed.')); };
        stream.on('drain', drained); stream.on('close', closed);
      });
    },
  };
}

function dosTime(at: Date) {
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
    date: (Math.max(0, at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

export function createZipStream(sink: ZipSink, options: { modified?: Date; level?: number } = {}) {
  const stamp = dosTime(options.modified ?? new Date());
  const entries: Central[] = [];
  let offset = 0, finished = false;
  const emit = async (chunk: Buffer) => { offset += chunk.length; if (offset > LIMIT) throw new Error('The file would be larger than 4 GB.'); await sink.write(chunk); };

  /** Adds one entry from its pieces (text is written as UTF-8). Entries are written one after another. */
  async function add(name: string, pieces: AsyncIterable<string | Uint8Array> | Iterable<string | Uint8Array>) {
    if (finished) throw new Error('The archive is finished.');
    if (entries.length >= 0xffff) throw new Error('Too many files in one archive.');
    const encodedName = Buffer.from(name, 'utf8');
    const start = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0808, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(stamp.time, 10); local.writeUInt16LE(stamp.date, 12); // checksum and sizes: in the data descriptor
    local.writeUInt16LE(encodedName.length, 26);
    await emit(Buffer.concat([local, encodedName]));
    let crc = 0, size = 0, compressed = 0;
    const counted = async function* () {
      for await (const piece of pieces) {
        const bytes = typeof piece === 'string' ? Buffer.from(piece, 'utf8') : Buffer.from(piece.buffer, piece.byteOffset, piece.byteLength);
        if (!bytes.length) continue;
        crc = crc32(bytes, crc); size += bytes.length;
        if (size > LIMIT) throw new Error('One part of the file would be larger than 4 GB.');
        yield bytes;
      }
    };
    await pipeline(Readable.from(counted()), createDeflateRaw({ level: options.level ?? 6 }), new Writable({
      write(chunk: Buffer, _encoding, done) { compressed += chunk.length; emit(chunk).then(() => done(), done); },
    }));
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0); descriptor.writeUInt32LE(crc >>> 0, 4); descriptor.writeUInt32LE(compressed, 8); descriptor.writeUInt32LE(size, 12);
    await emit(descriptor);
    entries.push({ name: encodedName, crc: crc >>> 0, compressed, size, offset: start, ...stamp, flags: 0x0808, method: 8 });
  }

  /** Adds one small entry uncompressed, with its checksum and sizes in its own header and no extra field: the form an
   * OpenDocument package needs for its first entry, "mimetype" (ODF 1.3 Part 2, 3.3). */
  async function addStored(name: string, content: string | Uint8Array) {
    if (finished) throw new Error('The archive is finished.');
    if (entries.length >= 0xffff) throw new Error('Too many files in one archive.');
    const encodedName = Buffer.from(name, 'utf8');
    const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
    if (bytes.length > LIMIT) throw new Error('One part of the file would be larger than 4 GB.');
    const crc = crc32(bytes) >>> 0;
    const flags = /^[\x20-\x7e]*$/.test(name) ? 0 : 0x0800;
    const start = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(10, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(stamp.time, 10); local.writeUInt16LE(stamp.date, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(encodedName.length, 26);
    await emit(Buffer.concat([local, encodedName, bytes]));
    entries.push({ name: encodedName, crc, compressed: bytes.length, size: bytes.length, offset: start, ...stamp, flags, method: 0 });
  }

  /** Adds an entry that is compressed already, as another archive holds it: nothing is unpacked or packed again. */
  async function addRaw(name: string, entry: { method: 0 | 8; crc: number; size: number; data: Uint8Array }) {
    if (finished) throw new Error('The archive is finished.');
    if (entries.length >= 0xffff) throw new Error('Too many files in one archive.');
    const encodedName = Buffer.from(name, 'utf8'), data = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength);
    const flags = /^[\x20-\x7e]*$/.test(name) ? 0 : 0x0800;
    const start = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(entry.method ? 20 : 10, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(entry.method, 8);
    local.writeUInt16LE(stamp.time, 10); local.writeUInt16LE(stamp.date, 12); local.writeUInt32LE(entry.crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(entry.size, 22); local.writeUInt16LE(encodedName.length, 26);
    await emit(Buffer.concat([local, encodedName]));
    await emit(data);
    entries.push({ name: encodedName, crc: entry.crc, compressed: data.length, size: entry.size, offset: start, ...stamp, flags, method: entry.method });
  }

  /** Writes the central directory. The archive is complete only after this. */
  async function finish() {
    if (finished) return;
    finished = true;
    const start = offset;
    for (const entry of entries) {
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(entry.method ? 20 : 10, 6); header.writeUInt16LE(entry.flags, 8); header.writeUInt16LE(entry.method, 10);
      header.writeUInt16LE(entry.time, 12); header.writeUInt16LE(entry.date, 14); header.writeUInt32LE(entry.crc, 16); header.writeUInt32LE(entry.compressed, 20); header.writeUInt32LE(entry.size, 24);
      header.writeUInt16LE(entry.name.length, 28); header.writeUInt32LE(entry.offset, 42);
      await emit(Buffer.concat([header, entry.name]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(offset - start, 12); end.writeUInt32LE(start, 16);
    await emit(end);
  }
  return { add, addStored, addRaw, finish, get bytes() { return offset; } };
}
