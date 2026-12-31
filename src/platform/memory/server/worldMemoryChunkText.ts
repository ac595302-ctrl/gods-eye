import crypto from 'node:crypto';
import type Database from 'better-sqlite3';

/** F-085: retained chunk text is encrypted at rest, so its searchable form is derived
 * in process instead of a plaintext preview column. Every connection that runs passage
 * or provenance text predicates registers this function with the writer's key. */
export const WORLD_MEMORY_CHUNK_TEXT_FUNCTION = 'gods_eye_world_chunk_text';

export const worldMemoryChunkTextSql = (alias: string) =>
  `${WORLD_MEMORY_CHUNK_TEXT_FUNCTION}(${alias}.content_text,${alias}.content_ciphertext,${alias}.content_iv,${alias}.content_tag)`;

type ChunkTextColumns = { content_text?: unknown; content_ciphertext?: unknown; content_iv?: unknown; content_tag?: unknown };

/** Plaintext rows return their text; encrypted rows decrypt with the key. A missing key
 * or a failed authentication returns null so callers can tell "unreadable" from "empty". */
export function readWorldMemoryChunkText(key: Buffer | null, row: ChunkTextColumns): string | null {
  if (row.content_text != null && row.content_text !== '') return String(row.content_text);
  if (!row.content_ciphertext) return row.content_text == null ? null : '';
  if (!key || !row.content_iv || !row.content_tag) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(String(row.content_iv), 'base64'));
    decipher.setAuthTag(Buffer.from(String(row.content_tag), 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(String(row.content_ciphertext), 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function registerWorldMemoryChunkText(db: Database.Database, key: () => Buffer | null) {
  db.function(WORLD_MEMORY_CHUNK_TEXT_FUNCTION, { varargs: false },
    (contentText: unknown, ciphertext: unknown, iv: unknown, tag: unknown) =>
      readWorldMemoryChunkText(key(), { content_text: contentText, content_ciphertext: ciphertext, content_iv: iv, content_tag: tag }) ?? '');
}
