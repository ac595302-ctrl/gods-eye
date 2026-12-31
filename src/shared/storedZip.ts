/** A ZIP archive with stored (uncompressed) entries (moved here 7 Dec 2026 from the node engine's 3MF export, so Word,
 * slide and 3MF files share it): all an Office or 3MF package needs, with no compression library. Text entries are
 * written as UTF-8; byte entries (a picture) as they are. */
const CRC_TABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
export const crc32 = (bytes: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function storedZip(entries: ReadonlyArray<readonly [string, string | Uint8Array]>): ArrayBuffer {
  const encoder = new TextEncoder();
  const files = entries.map(([name, data]) => ({ name: encoder.encode(name), data: typeof data === 'string' ? encoder.encode(data) : data }));
  const size = files.reduce((sum, file) => sum + 30 + file.name.length + file.data.length + 46 + file.name.length, 0) + 22;
  const out = new Uint8Array(size), view = new DataView(out.buffer);
  let at = 0;
  const central: Array<{ offset: number; crc: number; file: typeof files[number] }> = [];
  for (const file of files) {
    const crc = crc32(file.data);
    central.push({ offset: at, crc, file });
    view.setUint32(at, 0x04034b50, true); view.setUint16(at + 4, 20, true); view.setUint16(at + 6, 0x0800, true); view.setUint16(at + 8, 0, true); view.setUint32(at + 10, 0, true);
    view.setUint32(at + 14, crc, true); view.setUint32(at + 18, file.data.length, true); view.setUint32(at + 22, file.data.length, true); view.setUint16(at + 26, file.name.length, true); view.setUint16(at + 28, 0, true);
    out.set(file.name, at + 30); out.set(file.data, at + 30 + file.name.length); at += 30 + file.name.length + file.data.length;
  }
  const start = at;
  for (const { offset, crc, file } of central) {
    view.setUint32(at, 0x02014b50, true); view.setUint16(at + 4, 20, true); view.setUint16(at + 6, 20, true); view.setUint16(at + 8, 0x0800, true); view.setUint16(at + 10, 0, true); view.setUint32(at + 12, 0, true);
    view.setUint32(at + 16, crc, true); view.setUint32(at + 20, file.data.length, true); view.setUint32(at + 24, file.data.length, true); view.setUint16(at + 28, file.name.length, true);
    view.setUint32(at + 30, 0, true); view.setUint32(at + 34, 0, true); view.setUint32(at + 38, 0, true); view.setUint32(at + 42, offset, true); out.set(file.name, at + 46); at += 46 + file.name.length;
  }
  view.setUint32(at, 0x06054b50, true); view.setUint16(at + 4, 0, true); view.setUint16(at + 6, 0, true); view.setUint16(at + 8, files.length, true); view.setUint16(at + 10, files.length, true);
  view.setUint32(at + 12, at - start, true); view.setUint32(at + 16, start, true); view.setUint16(at + 20, 0, true);
  return out.buffer;
}
