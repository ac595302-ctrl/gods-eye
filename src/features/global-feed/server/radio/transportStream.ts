const PACKET = 188, SYNC = 0x47;
/** Sound kinds a transport stream names: MPEG audio (MP3 and its relatives) and AAC with its own frame headers. */
const SOUND = new Set([0x03, 0x04, 0x0f]);

/** The sound inside an MPEG transport stream (live radio's HLS segments), without its wrapping: AAC or MP3 frames that a
 * page can open. Null when the bytes are not a transport stream or hold no such sound; the caller then uses them as they
 * are. Several segments joined one after another are read as one stream. */
export function transportStreamSound(bytes: Uint8Array): Uint8Array | null {
  let at = 0;
  while (at < PACKET && !(bytes[at] === SYNC && (at + PACKET >= bytes.length || bytes[at + PACKET] === SYNC))) at += 1;
  if (at >= PACKET || bytes.length - at < PACKET * 2) return null;
  let map = -1, sound = -1, started = false;
  const parts: Uint8Array[] = [];
  for (; at + PACKET <= bytes.length; at += PACKET) {
    if (bytes[at] !== SYNC) { while (at < bytes.length && !(bytes[at] === SYNC && (at + PACKET >= bytes.length || bytes[at + PACKET] === SYNC))) at += 1; if (at + PACKET > bytes.length) break; }
    const id = (bytes[at + 1] & 0x1f) << 8 | bytes[at + 2], first = Boolean(bytes[at + 1] & 0x40), kind = bytes[at + 3] >> 4 & 3;
    if (!(kind & 1)) continue; // no payload
    let from = at + 4 + (kind & 2 ? 1 + bytes[at + 4] : 0);
    const end = at + PACKET;
    if (from >= end) continue;
    if (id === 0 && first) {
      const table = from + 1 + bytes[from], size = (bytes[table + 1] & 0x0f) << 8 | bytes[table + 2];
      for (let entry = table + 8; entry + 4 <= Math.min(end, table + 3 + size - 4); entry += 4) if (bytes[entry] || bytes[entry + 1]) { map = (bytes[entry + 2] & 0x1f) << 8 | bytes[entry + 3]; break; }
    } else if (id === map && first) {
      const table = from + 1 + bytes[from], size = (bytes[table + 1] & 0x0f) << 8 | bytes[table + 2];
      let entry = table + 12 + ((bytes[table + 10] & 0x0f) << 8 | bytes[table + 11]);
      for (; entry + 5 <= Math.min(end, table + 3 + size - 4); entry += 5 + ((bytes[entry + 3] & 0x0f) << 8 | bytes[entry + 4]))
        if (SOUND.has(bytes[entry])) { sound = (bytes[entry + 1] & 0x1f) << 8 | bytes[entry + 2]; break; }
    } else if (id === sound) {
      // A packet that starts a new part begins with a header of variable length; the frames follow it.
      if (first) { if (bytes[from] || bytes[from + 1] || bytes[from + 2] !== 1) continue; from += 9 + bytes[from + 8]; started = true; }
      if (started && from < end) parts.push(bytes.subarray(from, end));
    }
  }
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  if (!size) return null;
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
