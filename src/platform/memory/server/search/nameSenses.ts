/** Name senses for Unified Memory search (22 Nov 2026). A short name can be part of longer, different names:
 * "Premier League" (English football) and "Indian Premier League" (cricket); "Supreme Court" and "Brazilian
 * Supreme Court"; "World Cup" and "Club World Cup". Searching the short name returned both, mixed together.
 *
 * Nothing here lists leagues or courts. For a name-like query, each result is read for how the phrase is used:
 * standing alone ("the Premier League") or inside a longer name, where a capitalised word is attached before
 * or after it in sentence-case text ("The Indian Premier League remains..."). Each longer name is a candidate
 * sense. A candidate is kept as a separate sense only when the corpus says it is different: the meaning vectors
 * of its results point elsewhere than those of the plain-name results (centroid cosine below a threshold). When
 * vectors are missing, the longer name must be seen in sentence-case text in at least two results. Results of a
 * separate sense move after the results for the name the query asked for, and the senses are returned so a
 * surface can offer them ("Indian Premier League (2)"). Title Case headlines are not used to find qualifiers,
 * because every word is capitalised there. */

export interface SenseDoc { id: string; title: string; text: string }
export interface NameSense { label: string; count: number; asked: boolean; similarity?: number }
export interface NameSenseResult { order: string[]; senses: NameSense[]; senseOf: Map<string, string>; candidates?: NameSense[]; cut?: number }

const LEAD_STOP = new Set(['the', 'a', 'an', 'this', 'that', 'these', 'those', 'its', 'his', 'her', 'their', 'our', 'your', 'my', 'in', 'on', 'at', 'for', 'of', 'and', 'or', 'to', 'with', 'as', 'by', 'from', 'into', 'after', 'before', 'during', 'about', 'new', 'latest', 'live', 'watch', 'how', 'why', 'what', 'when', 'where', 'who', 'is', 'are', 'was', 'were', 'but', 'if', 'than']);
const SAME_SENSE_COSINE = 0.9;
const words = (value: string) => value.normalize('NFKC').replace(/[’]/g, "'").split(/\s+/).filter(Boolean);
const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, '').replace(/'s$/i, '');
const capitalised = (word: string) => /^\p{Lu}/u.test(word) || /^[\p{Lu}\p{N}]{2,}$/u.test(word);
/** A qualifier is a word (proper adjective, place, sport, acronym), not a year, number or dotted abbreviation. */
const qualifierWord = (raw: string) => { const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, ''); return /^\p{Lu}[\p{L}']{2,}$/u.test(w) || /^\p{Lu}{2,6}$/u.test(w) ? w : ''; };
const endsSentence = (word: string) => /[.!?:;]["')\]]*$/.test(word);
/** Title Case headline: most longer words capitalised. Sentence-case headlines are read like summaries. */
const titleCase = (value: string) => { const long = words(value).map(bare).filter((w) => w.length > 3); return long.length > 0 && long.filter((w) => /^\p{Lu}/u.test(w)).length / long.length >= 0.6; };

/** How a document uses the phrase: 'plain', a longer name containing it, or null when the phrase is absent. */
export function phraseUse(text: string, phrase: string[], sentenceCase: boolean): { plain: boolean; names: string[]; proper: boolean } {
  const tokens = words(text), want = phrase.map((w) => w.toLowerCase());
  const names: string[] = [];
  let plain = false, proper = false;
  for (let i = 0; i + want.length <= tokens.length; i++) {
    if (!want.every((w, k) => bare(tokens[i + k]).toLowerCase() === w)) continue;
    const span = tokens.slice(i, i + want.length).map(bare);
    if (span.every(capitalised)) proper = true;
    if (!sentenceCase) { plain = true; continue; }
    const before = i > 0 ? tokens[i - 1] : '', after = tokens[i + want.length] || '';
    const lastInSpan = tokens[i + want.length - 1];
    const prefix = before && !endsSentence(before) && !LEAD_STOP.has(bare(before).toLowerCase()) ? qualifierWord(before) : '';
    const suffix = after && !endsSentence(lastInSpan) && !LEAD_STOP.has(bare(after).toLowerCase()) ? qualifierWord(after) : '';
    if (prefix) names.push(`${prefix} ${span.join(' ')}`);
    else if (suffix) names.push(`${span.join(' ')} ${suffix}`);
    else plain = true;
  }
  return { plain, names, proper };
}

const centroid = (vectors: Float32Array[]) => {
  const out = new Float32Array(vectors[0].length);
  for (const v of vectors) for (let i = 0; i < out.length; i++) out[i] += v[i];
  const norm = Math.hypot(...out) || 1;
  return out.map((x) => x / norm);
};
const cosine = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Reorders ids (already ranked) so results of a different, longer name follow the asked name's results. */
export function separateNameSenses(query: string, ranked: SenseDoc[], vectorOf: (id: string) => Float32Array | undefined = () => undefined, corpusCount: (name: string) => number = () => 0): NameSenseResult {
  const phrase = words(query).map(bare).filter(Boolean);
  const keep = { order: ranked.map((doc) => doc.id), senses: [] as NameSense[], senseOf: new Map<string, string>() };
  if (phrase.length < 1 || phrase.length > 4 || ranked.length < 2) return keep;
  const uses = ranked.map((doc) => {
    // Feed summaries often repeat the Title Case headline; only the summary's own sentences are read for qualifiers.
    const title = phraseUse(doc.title, phrase, !titleCase(doc.title)), body = phraseUse(doc.title.trim().length > 12 ? doc.text.split(doc.title.trim()).join(' . ') : doc.text, phrase, true);
    const names = [...title.names, ...body.names];
    return { doc, present: title.plain || body.plain || names.length > 0, plain: body.plain || (title.plain && !names.length), sentencePlain: body.plain || (!titleCase(doc.title) && title.plain), names, proper: title.proper || body.proper };
  });
  // Only name-like queries: the phrase is written as a proper name somewhere in the results.
  if (!uses.some((use) => use.proper)) return keep;
  const display = phrase.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const groups = new Map<string, typeof uses>();
  for (const use of uses) {
    if (!use.present || use.plain || !use.names.length) continue;
    const counts = new Map<string, number>();
    for (const name of use.names) counts.set(name, (counts.get(name) || 0) + 1);
    const name = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const list = groups.get(name.toLowerCase()) || []; list.push(use); groups.set(name.toLowerCase(), list);
  }
  if (!groups.size) return keep;
  // A category phrase ("Grand Prix", "Night Football") is mostly used inside longer names: those are instances, not
  // other things with the same name. Separate only when the plain name is the dominant use, as with Premier League.
  const plainCount = uses.filter((use) => use.present && use.plain).length, qualifiedCount = [...groups.values()].reduce((sum, list) => sum + list.length, 0);
  const largest = Math.max(...[...groups.values()].map((list) => list.length));
  if (plainCount < 2 * largest || plainCount < qualifiedCount) return { ...keep, candidates: [...groups.entries()].map(([key, list]) => ({ label: key, count: list.length, asked: false })) };
  const plainVectors = uses.filter((use) => use.present && use.plain).map((use) => vectorOf(use.doc.id)).filter((v): v is Float32Array => Boolean(v));
  const plainCentroid = plainVectors.length ? centroid(plainVectors) : undefined;
  // How close plain-name results are to their own average (leave one out). A longer name is a different thing
  // only when its results sit clearly outside that spread, so the cut adapts to how varied the topic is.
  let cut = SAME_SENSE_COSINE, near = SAME_SENSE_COSINE;
  if (plainVectors.length >= 4) {
    const own = plainVectors.map((v, i) => cosine(v, centroid(plainVectors.filter((_, j) => j !== i))));
    const mean = own.reduce((a, b) => a + b, 0) / own.length, sd = Math.sqrt(own.reduce((a, b) => a + (b - mean) ** 2, 0) / own.length);
    cut = Math.min(SAME_SENSE_COSINE, mean - 2 * sd); near = Math.min(SAME_SENSE_COSINE, mean - sd);
  }
  const distinct = new Map<string, { label: string; ids: Set<string>; similarity?: number }>();
  const candidates: NameSense[] = [];
  for (const [key, members] of groups) {
    const vectors = members.map((use) => vectorOf(use.doc.id)).filter((v): v is Float32Array => Boolean(v));
    const label = members[0].names.find((name) => name.toLowerCase() === key) || key;
    // Mean similarity of the group's own results to the plain-name average (comparable with the spread above).
    const similarity = plainCentroid && vectors.length ? vectors.reduce((sum, v) => sum + cosine(v, plainCentroid), 0) / vectors.length : undefined;
    // Clearly outside the spread, or moderately outside and an established name in the whole store (the exact longer
    // name appears in at least two records), so one stray headline cannot create a sense.
    const established = corpusCount(label) >= 2;
    const isDistinct = similarity !== undefined ? (similarity < cut && (members.length >= 2 || established)) || (similarity < near && established) : members.length >= 2 && established;
    candidates.push({ label, count: members.length, asked: false, ...(similarity !== undefined ? { similarity: Number(similarity.toFixed(3)) } : {}) });
    if (isDistinct) distinct.set(key, { label, ids: new Set(members.map((use) => use.doc.id)), similarity });
  }
  if (!distinct.size) return { ...keep, candidates, cut: Number(cut.toFixed(3)) };
  const senseOf = new Map<string, string>();
  for (const { label, ids } of distinct.values()) for (const id of ids) senseOf.set(id, label);
  // A result that only repeats a Title Case headline joins an established sense when it contains that full name and
  // never uses the plain name in an ordinary sentence ("Indian Premier League Stands Alone at the Top...").
  for (const use of uses) {
    if (senseOf.has(use.doc.id) || use.sentencePlain) continue;
    const text = (use.doc.title + ' ' + use.doc.text).toLowerCase().replace(/[’]/g, "'");
    const match = [...distinct.values()].find(({ label }) => text.includes(label.toLowerCase()));
    if (match) { senseOf.set(use.doc.id, match.label); match.ids.add(use.doc.id); }
  }
  const asked = uses.filter((use) => !senseOf.has(use.doc.id)).map((use) => use.doc.id);
  const other = uses.filter((use) => senseOf.has(use.doc.id)).map((use) => use.doc.id);
  const askedCount = uses.filter((use) => use.present && !senseOf.has(use.doc.id)).length;
  return {
    order: [...asked, ...other],
    senseOf, candidates, cut: Number(cut.toFixed(3)),
    senses: [{ label: display, count: askedCount, asked: true }, ...[...distinct.values()].map(({ label, ids, similarity }) => ({ label, count: ids.size, asked: false, ...(similarity !== undefined ? { similarity: Number(similarity.toFixed(3)) } : {}) }))],
  };
}
