import { tokenize } from './hybridRanking';
import { nameSkeleton } from '../../../../shared/spellingVariants';

/** Ranked lexical candidates from the record FTS index (migration 61): BM25 over title (x2), summary and
 * aliases, with adjacent word pairs as phrases, then weighted by query coverage so a record matching more of
 * the query beats one matching a single rare word. Policy and scope are applied by the caller's catalog re-read. */
export interface LexicalRecordHit { id: string; score: number; coverage: number }
export interface LexicalReader { prepare(sql: string): { all(...params: unknown[]): unknown[] } }

const QUERY_WORDS = (value: string) => ((value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) as string[]).filter((word) => word.length > 1).slice(0, 12);

export function lexicalMatchExpression(query: string, variants: string[] = []): string {
  const words = QUERY_WORDS(query);
  const content = words.filter((word) => tokenize(word).length > 0);
  const terms = [...new Set([...content, ...variants])].map((word) => `"${word}"`);
  const pairs = [...new Set(content.slice(1).map((word, index) => `"${content[index]} ${word}"`))];
  return [...terms, ...pairs].join(' OR ');
}

/** Transliteration spellings of a name (23 Nov 2026). The same name is romanised differently by different sources:
 * Zelensky, Zelenskyy, Zelenskiy, Zelenskyj; Netanyahu, Netanjahu. The index stems each into a different term, so a
 * search for one missed the others (on the operator's data: 62 records found, 57 missed). Two terms are spellings of
 * one name when they share a skeleton: lower case, y/i/j as one letter, k/c/q as one, s/z, w/v, ph/f, doubled letters
 * once. Nothing here lists names; inflections (Putin, Putina) and different words (market, marker) keep different
 * skeletons. Only words of five or more letters are expanded, and only into spellings the index holds in at least
 * two records, so a typo seen once never widens a search. */
// The skeleton rule is shared with identity review (src/shared/spellingVariants.ts, F-259).
export { nameSkeleton };
const FIRST_LETTER: Record<string, string[]> = { y: ['y', 'i', 'j'], i: ['i', 'y', 'j'], j: ['j', 'i', 'y'], k: ['k', 'c', 'q'], c: ['c', 'k', 'q'], q: ['q', 'k', 'c'], s: ['s', 'z'], z: ['z', 's'], w: ['w', 'v'], v: ['v', 'w'] };
export function spellingVariants(db: LexicalReader & { exec?(sql: string): unknown }, query: string, limit = 6): Array<{ word: string; variants: string[] }> {
  ensureVocabulary(db);
  const out: Array<{ word: string; variants: string[] }> = [];
  for (const word of [...new Set(QUERY_WORDS(query))].filter((value) => value.length >= 5 && /^\p{L}+$/u.test(value)).slice(0, 4)) {
    const skeleton = nameSkeleton(word), found = new Set<string>();
    for (const first of FIRST_LETTER[word[0]] || [word[0]]) {
      const prefix = first + word.slice(1, 3);
      let rows: Array<{ term: string; doc: number }>;
      try { rows = db.prepare('SELECT term, doc FROM temp.wm_fts_vocab WHERE term >= ? AND term < ? AND doc >= 2 ORDER BY doc DESC LIMIT 400').all(prefix, prefix + '\uffff') as typeof rows; } catch { return []; }
      for (const row of rows) if (row.term !== word && row.term.length >= 5 && nameSkeleton(row.term) === skeleton) found.add(row.term);
    }
    if (found.size) out.push({ word, variants: [...found].slice(0, limit) });
  }
  return out;
}
const vocabReady = new WeakSet<object>();
/** A per-connection (temp) view of the index vocabulary; nothing is added to the database file. */
export function ensureVocabulary(db: LexicalReader & { exec?(sql: string): unknown }) {
  if (vocabReady.has(db) || !db.exec) return;
  try { db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.wm_fts_vocab USING fts5vocab(main, 'intel_world_memory_objects_fts', 'row')"); vocabReady.add(db); } catch { /* no FTS index: no variants */ }
}

export function lexicalRecordSearch(db: LexicalReader & { exec?(sql: string): unknown }, query: string, options: { limit?: number; kinds?: string[]; spellings?: Array<{ word: string; variants: string[] }> } = {}): LexicalRecordHit[] {
  ensureVocabulary(db);
  const spellings = options.spellings ?? spellingVariants(db, query);
  const expression = lexicalMatchExpression(query, spellings.flatMap((item) => item.variants));
  if (!expression) return [];
  const limit = Math.max(1, Math.min(400, options.limit ?? 150));
  const kinds = (options.kinds || []).filter((kind) => /^[a-z_]{2,40}$/.test(kind)).slice(0, 13);
  let rows: Array<{ id: string; label: string; description: string; rank: number }>;
  try {
    // Rank inside the FTS index first (its ORDER BY rank LIMIT path), then join the few winners to records. CROSS JOIN
    // keeps the winners first: a plain JOIN walked every live record to find them (1.4 s on the operator's store, 21 Dec 2026).
    rows = db.prepare(`WITH ranked AS (SELECT rowid, rank FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ? ORDER BY rank LIMIT ?)
      SELECT o.id, o.display_label label, o.description, ranked.rank rank FROM ranked CROSS JOIN intel_world_memory_objects o ON o.rowid = ranked.rowid
      WHERE o.deleted_at IS NULL ${kinds.length ? `AND o.kind IN (${kinds.map(() => '?').join(',')})` : ''} ORDER BY ranked.rank`).all(expression, limit * 2, ...kinds) as typeof rows;
    rows = rows.slice(0, limit);
  } catch { return []; }
  const queryTerms = [...new Set(tokenize(query))];
  if (!queryTerms.length) return [];
  // A spelling of a query word counts as that word for coverage (Zelenskyy covers "Zelensky").
  const spellingOf = new Map(spellings.flatMap((item) => item.variants.map((variant) => [nameSkeleton(variant), tokenize(item.word)[0]] as const)));
  return rows.map((row) => {
    const present = new Set(tokenize(row.label + ' ' + row.description).map((term) => spellingOf.get(nameSkeleton(term)) || term));
    const coverage = queryTerms.filter((term) => present.has(term)).length / queryTerms.length;
    return { id: row.id, score: -row.rank * (0.4 + 0.6 * coverage), coverage };
  }).sort((left, right) => right.score - left.score);
}
