export type WorldMemoryIdentityCandidateCursor = {
  candidateScore: number;
  updatedAt: string;
  id: string;
};

const CURSOR_VERSION = 1;

export function encodeWorldMemoryIdentityCandidateCursor(cursor: WorldMemoryIdentityCandidateCursor): string {
  return Buffer.from(JSON.stringify({
    v: CURSOR_VERSION,
    s: cursor.candidateScore,
    u: cursor.updatedAt,
    id: cursor.id,
  }), 'utf8').toString('base64url');
}

export function decodeWorldMemoryIdentityCandidateCursor(value: unknown): WorldMemoryIdentityCandidateCursor | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      v?: number;
      s?: unknown;
      u?: unknown;
      id?: unknown;
    };
    const candidateScore = Number(parsed.s);
    const updatedAt = String(parsed.u || '').trim();
    const id = String(parsed.id || '').trim();
    if (parsed.v !== CURSOR_VERSION || !Number.isFinite(candidateScore) || !updatedAt || !id) return null;
    return { candidateScore, updatedAt, id };
  } catch {
    return null;
  }
}
