export type CanonicalNewsRevisionCursor = {
  createdAt: string;
  id: string;
};

const CURSOR_VERSION = 1;

export function encodeCanonicalNewsRevisionCursor(cursor: CanonicalNewsRevisionCursor): string {
  return Buffer.from(JSON.stringify({
    v: CURSOR_VERSION,
    c: cursor.createdAt,
    id: cursor.id,
  }), 'utf8').toString('base64url');
}

export function decodeCanonicalNewsRevisionCursor(value: unknown): CanonicalNewsRevisionCursor | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      v?: number;
      c?: unknown;
      id?: unknown;
    };
    if (parsed?.v !== CURSOR_VERSION) return null;
    const createdAt = String(parsed.c || '').trim();
    const id = String(parsed.id || '').trim();
    if (!createdAt || !id) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}
