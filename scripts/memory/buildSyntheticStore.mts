/** Builds a SYNTHETIC Unified Memory store through the app's own write path, to measure reads and writes at size.
 *
 *   GODS_EYE_DATA_DIR=<empty scratch folder> node --import tsx scripts/memory/buildSyntheticStore.mts [articles=3000]
 *   GODS_EYE_DATA_DIR=<cp -c of that folder> node --import tsx scripts/memory/buildSyntheticStore.mts 40 3000
 *
 * The second form adds articles (from number 3000) to a store this script made: with timeSql.cjs it shows what an hour of
 * news costs. A clone (cp -c) has nothing in the file cache, so its first reads come from the disk, as after an idle hour.
 *
 * Articles go through admission and delivery as the feed sends them; each second one also gets a Reader analysis (a fixed
 * answer, no model call) with four names from a list of 400. A few names are in many articles, as in the news: the busiest
 * is in about one article of six. That is what makes a store slow, and a store of equal records does not show it.
 * The first form refuses a folder that already has a store. */
import fs from 'node:fs';
import path from 'node:path';

const folder = process.env.GODS_EYE_DATA_DIR, articles = Number(process.argv[2] || 3000), first = Number(process.argv[3] || 0);
if (!folder || /GodsEyeDesktop/.test(folder)) throw Error('Set GODS_EYE_DATA_DIR to an empty scratch folder.');
if (fs.existsSync(path.join(folder, 'workspace.sqlite')) !== first > 0) throw Error(first ? 'This folder has no store.' : 'This folder already has a store.');
fs.mkdirSync(folder, { recursive: true });
process.env.GODS_EYE_WORLD_MEMORY_DIR ||= path.join(folder, 'memory');
const { getIntelRuntimeStore } = await import('../../src/platform/memory/server/intelRuntimeStore');
const { getWorkspaceDb } = await import('../../src/platform/workspace/server/workspaceStore');
const { automaticallyProjectUnifiedNewsArticles } = await import('../../src/features/global-feed/server/canonical/canonicalNewsBridge');
const { summarizeReader } = await import('../../src/features/article-reader/server/readerSummary');
const now = Number(process.env.SYNTHETIC_NOW || Date.now()); // the same number and articles again: a feed that brings what is kept
const store = getIntelRuntimeStore() as any, db = getWorkspaceDb();
let state = 7 + first; const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
const syllables = 'ban tor lin mek sol var den pri kos ula net fir gal hom rus tav wel zor cam bri'.split(' ');
const word = (n: number) => { const text = Array.from({ length: 3 }, (_, k) => syllables[Math.floor(n / 20 ** k) % 20]).join(''); return text[0].toUpperCase() + text.slice(1); };
const names = Array.from({ length: 400 }, (_, i) => i % 3 === 0 ? { name: `${word(i * 37 + 11)} ${word(i * 91 + 5)}`, type: 'person' } : i % 3 === 1 ? { name: `${word(i * 53 + 29)} Holdings`, type: 'organization' } : { name: `${word(i * 71 + 3)} City`, type: 'location' });
const pick = () => names[Math.min(names.length - 1, Math.floor(names.length * random() ** 4))];
const words = 'council leaders approve transport plan after talks over budget security trade energy climate election court ruling market rates growth harbour workers strike factory opens line border treaty vote minister'.split(' ');
const say = (n: number) => Array.from({ length: n }, () => words[Math.floor(random() * words.length)]).join(' ');
const publishers = ['Reuters', 'Associated Press', 'BBC News', 'Al Jazeera', 'The Guardian', 'NPR', 'CNBC', 'France 24'], topics = ['WORLD', 'BUSINESS', 'TECHNOLOGY', 'SCIENCE'];
const status = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', name: 'Luna', efforts: ['low'] }] } as never;
const engine = (entities: Array<{ name: string; type: string; quote: string }>) => ({ id: 'codex', status: async () => status, dispose: async () => {}, run: async () => JSON.stringify({ strategicImpact: ['Synthetic impact; inference.'], entityRadar: [], chronology: [],
  threatMatrix: { riskLevel: 'UNKNOWN', primaryVector: 'Not assessed.', secondaryRisks: [], mitigation: 'Verify.' },
  knowledge: { synopsis: 'Synthetic synopsis.', entities: entities.map((entity, k) => ({ localRef: 'e' + k, name: entity.name, type: entity.type, role: 'Named in the article', evidenceRefs: ['q' + k] })), events: [], connections: [],
    evidence: entities.map((entity, k) => ({ localRef: 'q' + k, quote: entity.quote, sourceField: 'body', supports: ['e' + k] })) } }) }) as never;
// People and companies the reader follows have a reviewed record with an approved name: every article that names one adds
// its evidence to that one record.
if (!first) for (const [index, item] of names.slice(0, 45).entries()) if (item.type !== 'location') {
  const record = store.upsertWorldMemoryObject({ canonicalKey: `synthetic-reviewed:${index}`, kind: 'entity', subtype: item.type, displayLabel: item.name, description: 'A synthetic reviewed record.', reviewStatus: 'reviewed', sensitivity: 'internal', confidence: 0.8 }, { actor: 'synthetic-builder' });
  store.approveWorldMemoryEntityAlias(record.id, item.name);
}
db.pragma('wal_autocheckpoint = 0'); // as in the app, where another thread moves the log into the file
const started = performance.now(); let analysed = 0;
for (let from = 0; from < articles; from += 10) {
  const batch = Array.from({ length: Math.min(10, articles - from) }, (_, k) => {
    const id = first + from + k, inside = [...new Map(Array.from({ length: 4 }, pick).map(item => [item.name, item])).values()], sentences = inside.map(item => `${item.name} joined the ${say(6)}.`);
    return { inside, sentences, article: { id: `synthetic-${id}`, title: `${say(8)} ${id}`, link: `https://example.org/synthetic/${id}`, source: publishers[id % 8], pubDate: new Date(now - (first + articles - id) * 60_000).toISOString(), contentSnippet: `${sentences.slice(0, 2).join(' ')} ${say(35)}`, content: `${sentences.join(' ')} ${say(220)}`, category: topics[id % 4], topics: [topics[id % 4]] } };
  });
  store.inOneCommit(() => automaticallyProjectUnifiedNewsArticles(batch.map(item => item.article) as never, { topic: batch[0].article.category as never, writer: store }));
  for (const { article, inside, sentences } of batch.filter((_, k) => k % 2 === 0)) {
    const row = db.prepare('SELECT p.id FROM intel_news_articles a JOIN intel_news_memory_projections p ON p.revision_id = a.current_revision_id WHERE a.normalized_url = ?').get(article.link) as { id: string } | undefined;
    const source = row && store.readerAnalysisSources({ projectionId: row.id })[0]; if (!source) continue;
    const input = { model: 'gpt-6-luna', effort: 'low', title: source.title, url: article.link, publisher: article.source, content: article.content } as never;
    const summary = await summarizeReader(input, engine(inside.map((item, k) => ({ ...item, quote: sentences[k] }))), status, new AbortController().signal, { background: true });
    store.projectReaderEntities(source, input, summary); analysed++;
  }
  if (!first && from % 100 === 0) db.pragma('wal_checkpoint(TRUNCATE)');
  if (!first && from % 500 === 0) console.log(`${from} articles, ${analysed} analysed, ${Math.round((performance.now() - started) / 1000)} s, ${Math.round(fs.statSync(path.join(folder, 'workspace.sqlite')).size / 1048576)} MB`);
}
if (!first) { db.pragma('wal_checkpoint(TRUNCATE)'); db.exec('ANALYZE'); }
const count = (table: string) => Number((db.prepare(`SELECT count(*) n FROM ${table}`).get() as { n: number }).n);
console.log(JSON.stringify({ articles, analysed, seconds: Math.round((performance.now() - started) / 1000), megabytes: Math.round(fs.statSync(path.join(folder, 'workspace.sqlite')).size / 1048576), objects: count('intel_world_memory_objects'), relations: count('intel_world_memory_relations'), support: count('intel_world_memory_confidence_contributions') }));
process.exit(0);
