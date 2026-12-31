export type CanonicalNewsQueueSort = 'oldest' | 'newest';

export type CanonicalNewsQueueCursor = {
  updatedAt: string;
  id: string;
};

const CURSOR_VERSION = 1;

export function encodeCanonicalNewsQueueCursor(cursor: CanonicalNewsQueueCursor): string {
  return Buffer.from(JSON.stringify({
    v: CURSOR_VERSION,
    u: cursor.updatedAt,
    id: cursor.id,
  }), 'utf8').toString('base64url');
}

export function decodeCanonicalNewsQueueCursor(value: unknown): CanonicalNewsQueueCursor | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      v?: number;
      u?: unknown;
      id?: unknown;
    };
    if (parsed?.v !== CURSOR_VERSION) return null;
    const updatedAt = String(parsed.u || '').trim();
    const id = String(parsed.id || '').trim();
    if (!updatedAt || !id) return null;
    return { updatedAt, id };
  } catch {
    return null;
  }
}

export function normalizeCanonicalNewsQueueSort(value: unknown): CanonicalNewsQueueSort {
  return value === 'newest' ? 'newest' : 'oldest';
}
