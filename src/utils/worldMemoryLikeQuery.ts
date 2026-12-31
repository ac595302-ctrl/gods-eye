export const WORLD_MEMORY_LIKE_MIN_TOKEN_LENGTH = 3;
export const WORLD_MEMORY_LIKE_MAX_TOKENS = 8;
export const WORLD_MEMORY_LIKE_ESCAPE = '!';

const LATIN_OR_DIGIT = /^[a-z0-9]+$/;
const TOKEN_SPLIT = /[^\p{L}\p{N}$@._:-]+/u;

export type WorldMemoryLikeMode = 'substring' | 'prefix';

export type WorldMemoryLikeToken = {
  token: string;
  mode: WorldMemoryLikeMode;
};

/** Lexical LIKE tokens only — no synonym or stem expansion, which would AND extra patterns. */
export function tokenizeWorldMemoryLikeQuery(text: string): string[] {
  return classifyWorldMemoryLikeTokens(text).map((entry) => entry.token);
}

export function classifyWorldMemoryLikeTokens(text: string): WorldMemoryLikeToken[] {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw) return [];

  const compact = raw.replace(TOKEN_SPLIT, '');
  if (compact.length === 2 && LATIN_OR_DIGIT.test(compact)) {
    return [{ token: compact, mode: 'prefix' }];
  }

  const tokens: WorldMemoryLikeToken[] = [];
  const seen = new Set<string>();
  for (const piece of raw.split(TOKEN_SPLIT)) {
    const token = piece.trim();
    if (!token || token.length >= 96 || seen.has(token)) continue;
    const latin = LATIN_OR_DIGIT.test(token);
    if (latin && token.length < WORLD_MEMORY_LIKE_MIN_TOKEN_LENGTH) continue;
    seen.add(token);
    tokens.push({ token, mode: 'substring' });
    if (tokens.length >= WORLD_MEMORY_LIKE_MAX_TOKENS) break;
  }
  return tokens;
}

export function worldMemoryLikePattern(token: string, mode: WorldMemoryLikeMode = 'substring'): string {
  const escaped = token.replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_');
  return mode === 'prefix' ? `${escaped}%` : `%${escaped}%`;
}

export function pushWorldMemoryLikeQuery(
  clauses: string[],
  params: unknown[],
  query: string | undefined,
  columns: string[],
): 'none' | 'match' | 'empty' {
  if (!String(query || '').trim()) return 'none';
  const tokens = classifyWorldMemoryLikeTokens(query || '');
  if (!tokens.length) return 'empty';
  for (const { token, mode } of tokens) {
    clauses.push(`(${columns.map((column) => `${column} LIKE ? ESCAPE '${WORLD_MEMORY_LIKE_ESCAPE}'`).join(' OR ')})`);
    const pattern = worldMemoryLikePattern(token, mode);
    for (let index = 0; index < columns.length; index += 1) params.push(pattern);
  }
  return 'match';
}
