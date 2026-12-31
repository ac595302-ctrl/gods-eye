/** Hybrid ranking for Unified Memory search (21 Nov 2026): BM25 over each record's plaintext title and
 * summary, fused with the meaning (embedding) lane, plus a relevance floor so a weak meaning match with no
 * shared concept words cannot fill the top of the list. Pure functions, shared by the search route and
 * scripts/evaluateMemorySearchRanking.ts. Encrypted passage text is never indexed here. */

const STOP = new Set('a an the and or of to in on at for from by with without about into over after before under between is are was were be been being it its this that these those as than then there their they them he she his her we our you your i me my not no but if so do does did has have had will would can could should may might must new news says said say report reports latest live update updates how what why who when where which while also just more most very'.split(' '));

/** Lowercase, accent-free word stems; plural and common verb endings removed (light, predictable stemming). */
export function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 5 && /(ches|shes|sses|xes|zes)$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1);
  if (w.length > 6 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith('ed')) w = w.slice(0, -2);
  return w;
}
export function tokenize(value: string): string[] {
  return (value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((word: string) => word.length > 1 && !STOP.has(word)).map(stem);
}

export interface LexicalDoc { id: string; title: string; text: string }
export interface LexicalIndex { n: number; avgLen: number; df: Map<string, number>; docs: Array<{ id: string; tf: Map<string, number>; len: number; terms: Set<string> }> }
const TITLE_WEIGHT = 2;

export const lexicalTokens = {
  /** In-memory BM25F index (title counted twice). Used by the evaluation and by the bounded query-time scorer. */
  index(docs: LexicalDoc[]): LexicalIndex {
    const df = new Map<string, number>();
    const rows = docs.map((doc) => {
      const tf = new Map<string, number>();
      const title = tokenize(doc.title), text = tokenize(doc.text);
      for (const term of title) tf.set(term, (tf.get(term) || 0) + TITLE_WEIGHT);
      for (const term of text) tf.set(term, (tf.get(term) || 0) + 1);
      // Adjacent word pairs are indexed as phrase terms, so "air traffic" is not just "air" + "traffic".
      for (let i = 1; i < title.length; i++) { const pair = title[i - 1] + '_' + title[i]; tf.set(pair, (tf.get(pair) || 0) + TITLE_WEIGHT); }
      for (let i = 1; i < text.length; i++) { const pair = text[i - 1] + '_' + text[i]; tf.set(pair, (tf.get(pair) || 0) + 1); }
      const terms = new Set(tf.keys());
      terms.forEach((term) => df.set(term, (df.get(term) || 0) + 1));
      return { id: doc.id, tf, len: title.length * TITLE_WEIGHT + text.length, terms };
    });
    return { n: rows.length, avgLen: rows.reduce((sum, row) => sum + row.len, 0) / Math.max(1, rows.length), df, docs: rows };
  },
};

export interface LexicalHit { id: string; score: number; coverage: number }
/** BM25 (k1 1.2, b 0.75) with OR semantics; coverage = share of the query's distinct terms present. */
export function bm25Scores(index: LexicalIndex, query: string, k1 = 1.2, b = 0.75): LexicalHit[] {
  const tokens = tokenize(query);
  const terms = [...new Set(tokens)];
  if (!terms.length) return [];
  const pairs = [...new Set(tokens.slice(1).map((term, i) => tokens[i] + '_' + term))];
  const idfOf = (term: string) => { const df = index.df.get(term) || 0; return Math.log(1 + (index.n - df + 0.5) / (df + 0.5)); };
  const idf = new Map([...terms, ...pairs].map((term) => [term, idfOf(term)]));
  const hits: LexicalHit[] = [];
  for (const doc of index.docs) {
    let score = 0, present = 0;
    const norm = k1 * (1 - b + b * doc.len / index.avgLen);
    for (const term of terms) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      present++;
      score += idf.get(term)! * (tf * (k1 + 1)) / (tf + norm);
    }
    for (const pair of pairs) { const tf = doc.tf.get(pair); if (tf) score += idf.get(pair)! * (tf * (k1 + 1)) / (tf + norm); }
    if (score <= 0) continue;
    const coverage = present / terms.length;
    // A record that matches more of the query beats one that matches a single rare word.
    hits.push({ id: doc.id, score: score * (0.4 + 0.6 * coverage), coverage });
  }
  return hits.sort((left, right) => right.score - left.score);
}

export interface HybridCandidate { id: string; dense?: number; lexical?: number; coverage?: number }
export interface HybridHit extends HybridCandidate { score: number; keep: boolean }
export interface HybridOptions { lexicalWeight?: number; denseWindow?: number; floorMargin?: number; absoluteFloor?: number }

/** Score fusion: the meaning score is scaled within a window below the best meaning match, the lexical score
 * by the best lexical score; both are combined with a coverage bonus. keep=false marks results that should not
 * be shown: a meaning-only match (no shared concept word) clearly weaker than the best meaning match, or any
 * match below the absolute floor with no lexical support. */
export function fuseHybrid(candidates: HybridCandidate[], options: HybridOptions = {}): HybridHit[] {
  const weight = options.lexicalWeight ?? 0.5, window = options.denseWindow ?? 0.15, margin = options.floorMargin ?? 0.035, floor = options.absoluteFloor ?? 0.45;
  const denseScores = candidates.map((item) => item.dense).filter((value): value is number => value !== undefined).sort((a, b) => b - a);
  const topDense = denseScores[0] ?? 0;
  // The floor is measured from the second-best meaning score: one near-copy of the query (such as the operator's
  // own earlier question) must not push every real result below it (seen on nov21m).
  const reference = denseScores[Math.min(1, denseScores.length - 1)] ?? 0;
  const topLexical = Math.max(0, ...candidates.map((item) => item.lexical ?? 0));
  return candidates.map((item) => {
    const dense = item.dense === undefined ? 0 : Math.max(0, Math.min(1, (item.dense - (topDense - window)) / window));
    const lexical = topLexical > 0 && item.lexical ? item.lexical / topLexical : 0;
    const coverage = item.coverage ?? 0;
    const score = (1 - weight) * dense + weight * lexical + 0.15 * coverage;
    const lexicalSupport = (item.lexical ?? 0) > 0;
    const keep = lexicalSupport ? true : item.dense !== undefined && item.dense >= Math.max(floor, reference - margin);
    return { ...item, score, keep };
  }).sort((left, right) => right.score - left.score);
}
