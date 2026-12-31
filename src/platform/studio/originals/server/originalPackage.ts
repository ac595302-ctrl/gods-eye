import { listZipEntries } from '../../../../features/world-map/server/datasets/zipEntries';
import { createZipStream } from '../../../export/server/zipStream';
import { SHEET_FILE_LIMITS } from '../../../sheets/server/sheetFiles';
import type { PartChanges } from '../shared/packageParts';

/** A file package with some parts changed (21 Dec 2026). Every other part is copied as it is compressed in the file, so
 * it stays byte for byte and a large file with one changed sheet is written in the time that sheet needs. */
export async function withPartChanges(bytes: Buffer, changes: PartChanges, modified?: Date): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const zip = createZipStream({ async write(chunk) { chunks.push(chunk); } }, { modified });
  const left = new Map(changes);
  for (const entry of listZipEntries(bytes, { entries: SHEET_FILE_LIMITS.entries, entryBytes: SHEET_FILE_LIMITS.entryBytes })) {
    if (!left.has(entry.name)) { await zip.addRaw(entry.name, { method: entry.method, crc: entry.crc, size: entry.size, data: bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize) }); continue; }
    const next = left.get(entry.name)!;
    left.delete(entry.name);
    if (next !== null) await zip.add(entry.name, [next]);
  }
  for (const [name, content] of left) if (content !== null) await zip.add(name, [content]);
  await zip.finish();
  return Buffer.concat(chunks);
}
