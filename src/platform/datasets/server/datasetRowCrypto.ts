import crypto from 'node:crypto';

/** Row sealing for live datasets, shared by the store (main thread) and the dataset worker. Each dataset has its own
 * random 256-bit data key (sealed by the workspace vault in `live_datasets`). A row is AES-256-GCM sealed with the
 * dataset ID as associated data; its key is stored only as a 128-bit HMAC so rows can be found by key without the key
 * text. Plain text of a row: `<key text>\u001e<row JSON>` (key text never holds U+001E; see keyText). */

export const ROW_KEY_HASH_BYTES = 16, ROW_IV_BYTES = 12, ROW_TAG_BYTES = 16;

export function rowKeyHash(dataKey: Buffer, keyText: string): Buffer {
  return crypto.createHmac('sha256', dataKey).update(keyText, 'utf8').digest().subarray(0, ROW_KEY_HASH_BYTES);
}

export function sealRow(dataKey: Buffer, datasetId: string, keyText: string, text: string) {
  const iv = crypto.randomBytes(ROW_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', dataKey, iv);
  cipher.setAAD(Buffer.from(datasetId, 'utf8'));
  const sealed = Buffer.concat([cipher.update(`${keyText}\u001e${text}`, 'utf8'), cipher.final()]);
  return { keyHash: rowKeyHash(dataKey, keyText), cipher: sealed, iv, tag: cipher.getAuthTag() };
}

export function openRow(dataKey: Buffer, datasetId: string, row: { cipher: Buffer; iv: Buffer; tag: Buffer }): { key: string; text: string } {
  const decipher = crypto.createDecipheriv('aes-256-gcm', dataKey, row.iv);
  decipher.setAAD(Buffer.from(datasetId, 'utf8'));
  decipher.setAuthTag(row.tag);
  const plain = Buffer.concat([decipher.update(row.cipher), decipher.final()]).toString('utf8');
  const split = plain.indexOf('\u001e');
  return { key: plain.slice(0, split), text: plain.slice(split + 1) };
}

/** Packs sealed rows into one buffer for a worker transfer: per row hash(16) iv(12) tag(16) length(u32 LE) cipher. */
export function packRows(rows: ReadonlyArray<ReturnType<typeof sealRow>>): Uint8Array {
  let size = 0;
  for (const row of rows) size += ROW_KEY_HASH_BYTES + ROW_IV_BYTES + ROW_TAG_BYTES + 4 + row.cipher.length;
  // Its own ArrayBuffer (never the shared Buffer pool), so it can be transferred.
  const out = Buffer.from(new ArrayBuffer(size));
  let at = 0;
  for (const row of rows) {
    row.keyHash.copy(out, at); at += ROW_KEY_HASH_BYTES;
    row.iv.copy(out, at); at += ROW_IV_BYTES;
    row.tag.copy(out, at); at += ROW_TAG_BYTES;
    out.writeUInt32LE(row.cipher.length, at); at += 4;
    row.cipher.copy(out, at); at += row.cipher.length;
  }
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

export function unpackRows(packed: Uint8Array): Array<{ keyHash: Buffer; iv: Buffer; tag: Buffer; cipher: Buffer }> {
  const data = Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength);
  const rows: Array<{ keyHash: Buffer; iv: Buffer; tag: Buffer; cipher: Buffer }> = [];
  let at = 0;
  while (at < data.length) {
    const keyHash = data.subarray(at, at += ROW_KEY_HASH_BYTES);
    const iv = data.subarray(at, at += ROW_IV_BYTES);
    const tag = data.subarray(at, at += ROW_TAG_BYTES);
    const length = data.readUInt32LE(at); at += 4;
    if (at + length > data.length) throw new Error('A packed dataset row is cut short.');
    rows.push({ keyHash, iv, tag, cipher: data.subarray(at, at += length) });
  }
  return rows;
}
