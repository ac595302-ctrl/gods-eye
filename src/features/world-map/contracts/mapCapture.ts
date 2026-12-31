/** A desktop snap and its retained bytes share the same bounds. The native window's
 * size can be in points. Use PNG pixels for the record, clipboard and export. */
export const MAP_CAPTURE_FEATURE = 'world-map-captures';
export const MAP_PNG_BYTES = 32 * 1024 * 1024;

export function mapPngSize(bytes: Uint8Array) {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 33 || bytes.byteLength > MAP_PNG_BYTES ||
      header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452)
    throw Error('The map picture is not a readable PNG.');
  const width = header.getUint32(16), height = header.getUint32(20);
  if (!width || !height || width > 16_384 || height > 16_384 || width * height > 48_000_000)
    throw Error('The map picture is too large to open. Use a smaller frame.');
  // Native screenshots are complete PNG streams. A header alone proves no pixels.
  let data = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = header.getUint32(offset), type = header.getUint32(offset + 4);
    const end = offset + size + 12;
    if (end > bytes.length) break;
    if (type === 0x49444154 && size > 0) data = true; // IDAT
    if (type === 0x49454e44) { // IEND
      if (data && size === 0 && end === bytes.length) return { width, height };
      break;
    }
    offset = end;
  }
  throw Error('The map picture is incomplete. Take the picture again.');
}
