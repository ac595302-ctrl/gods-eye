/** Meaning-search ranking evaluation over a read-only CLONE of a workspace.sqlite (never the live file).
 * Usage: npx tsx scripts/evaluateMemorySearchRanking.ts <clone workspace.sqlite> <pinned model cache> [--show]
 * Relevance is a silver label: a concept rule per query, written with synonyms rather than the query words,
 * over the record's plaintext title and summary. Dense scores use the vectors already stored in the index
 * (max over a record's passages); only the queries are embedded. Prints aggregate metrics; --show prints
 * the top titles per query for local inspection only. */
import { separateNameSenses } from '../src/platform/memory/server/search/nameSenses';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEmbeddingGemma2Provider } from '../src/platform/memory/server/embedding/embeddingProvider';
import { lexicalTokens, bm25Scores, fuseHybrid, type HybridCandidate } from '../src/platform/memory/server/search/hybridRanking';
import { readVector } from '../src/platform/memory/server/embedding/storedVector';

const [dbPath, cacheDir] = process.argv.slice(2).map((value) => path.resolve(value || ''));
const show = process.argv.includes('--show');
if (!process.argv[3]) throw Error('Pass the cloned workspace.sqlite and the model cache.');

type Q = { q: string; rel: RegExp[] };
const all = (...parts: RegExp[]) => parts;
const QUERIES: Q[] = [
  { q: 'air traffic radar failure', rel: all(/\b(FAA|air traffic|ATC|radar|ground stop|airspace|control tower|flights?|airport|aviation|airline)/i, /(outage|fail|glitch|down\b|delay|halt|disrupt|ground stop|problem|issue|chaos|cancel)/i) },
  { q: 'ransomware attack on hospitals', rel: all(/(ransomware|cyber ?attack|hack|breach|extortion)/i, /(hospital|health|medical|patient|NHS|clinic)/i) },
  { q: 'central bank interest rate decision', rel: all(/(\bFed\b|federal reserve|\bECB\b|central bank|bank of england|\bBoJ\b|rate cut|rate hike|interest rate|monetary policy|Lagarde|Powell)/i) },
  { q: 'Ebola outbreak', rel: all(/ebola/i) },
  { q: 'wildfires and evacuations', rel: all(/(wildfire|bushfire|forest fire|blaze)/i) },
  { q: 'NFL betting odds', rel: all(/\bNFL\b|Packers|Panthers|Chiefs|Eagles|Cowboys|49ers|Patriots|quarterback/i, /(bet|odds|sportsbook|pick|prediction|promo|spread)/i) },
  { q: 'Ukraine peace negotiations', rel: all(/(Ukrain|Zelensk|Kyiv|Russia|Putin|Kremlin)/i, /(peace|talks|negotiat|ceasefire|truce|deal|concede|summit|meeting)/i) },
  { q: 'cryptocurrency regulation', rel: all(/(crypto|bitcoin|stablecoin|token|blockchain|ethereum|coin\b)/i, /(regulat|\bSEC\b|rule|law|bill|FinCEN|ban|oversight|compliance|supervis)/i) },
  { q: 'AI model training data', rel: all(/(\bAI\b|artificial intelligence|\bmodel|LLM|OpenAI|Anthropic|chatbot|Gemini|GPT)/i, /(train|dataset|data)/i) },
  { q: 'spyware targeting phones', rel: all(/(spyware|Pegasus|surveillance|exploit|malware|hack)/i, /(phone|iOS|Android|mobile|iPhone|device)/i) },
  { q: 'smartphone sales decline', rel: all(/(smartphone|\bphones?\b|iPhone|handset)/i, /(shipment|sales|demand|declin|fall|low|slump|drop)/i) },
  { q: 'Mars rover exploration', rel: all(/(\bMars\b|rover)/i) },
  { q: 'housing protests over evictions', rel: all(/(housing|evict|\brent|tenant|homeless|landlord)/i, /(protest|march|demonstrat|rally|riot)/i) },
  { q: 'death penalty execution', rel: all(/(execution|death penalty|executed|death row|lethal injection|public killing|firing squad)/i) },
  { q: 'North Korea military threats', rel: all(/(North Korea|Pyongyang|Kim Jong)/i) },
  { q: 'Premier League match result', rel: all(/(Premier League|Liverpool|Man(chester)? (Utd|United|City)|Arsenal|Chelsea|Tottenham|Newcastle|Aston Villa|Everton)/i) },
  { q: 'neutron stars and black holes', rel: all(/(neutron star|black hole|galax|telescope|astronom|supernova|exoplanet|cosmic|pulsar)/i) },
  { q: 'DDoS attack takes sites offline', rel: all(/(DDoS|denial[- ]of[- ]service|botnet)/i) },
  { q: 'stock market sell-off', rel: all(/(stocks?|\bDow\b|S&P|Nasdaq|shares|equities|market)/i, /(fall|drop|slump|sell-?off|plunge|tumbl|declin|crash|wipe|rout|lose|loss)/i) },
  { q: 'airstrikes in the Middle East', rel: all(/(airstrike|air strike|strike|bomb|missile|drone|attack|shell)/i, /(Iran|Israel|Gaza|Lebanon|Syria|Yemen|Houthi|Saudi|Riyadh|Tehran|Beirut)/i) },
  { q: 'browser security vulnerability', rel: all(/(browser|Chrome|Firefox|Safari|Edge\b)/i, /(vulnerab|exploit|bug|flaw|patch|security|zero-day|RCE|attack)/i) },
  { q: 'oil prices', rel: all(/(\boil\b|crude|Brent|OPEC|petrol|gasoline|fuel price)/i) },
  { q: 'migrant boat capsized', rel: all(/(boat|vessel|ship|dinghy)/i, /(capsiz|sank|sink|migrant|survivor|rescue|drown)/i) },
  { q: 'Oscars and awards ceremony', rel: all(/(Oscar|Academy Award|Emmy|Golden Globe|Grammy|Governors Awards|BAFTA)/i) },
  { q: 'China Communist Party leadership', rel: all(/(China|Chinese|Beijing|\bXi\b)/i, /(Politburo|Communist Party|party|leadership|official|general|discipline)/i) },
  { q: 'endangered species conservation', rel: all(/(endangered|species|wildlife|conservation|extinct|habitat|biodiversity)/i) },
  { q: 'tariffs and trade war', rel: all(/(tariff|trade war|trade deal|import dut|export control|trade tension)/i) },
  { q: 'college football rankings', rel: all(/(college football|NCAA|Big Ten|SEC\b|Heisman|playoff ranking|Michigan State|Oregon|Ohio State|Alabama|Georgia)/i) },
  { q: 'data breach exposes customer records', rel: all(/(breach|leak|exposed|stolen|compromised)/i, /(data|records|customer|user|personal information|account)/i) },
  { q: 'space launch rocket', rel: all(/(rocket|launch|SpaceX|Starship|Falcon|NASA|satellite|orbit)/i) },
];

const db = new Database(dbPath, { readonly: true });
const objects = db.prepare(`SELECT id, display_label label, description FROM intel_world_memory_objects WHERE kind='evidence' AND deleted_at IS NULL`).all() as Array<{ id: string; label: string; description: string }>;
const byId = new Map(objects.map((object) => [object.id, object]));
const vectors = new Map<string, Float32Array[]>();
for (const row of db.prepare(`SELECT object_ids_json ids, vector FROM memory_embedding_items WHERE status='indexed' AND modality='text' AND vector IS NOT NULL`).iterate() as Iterable<{ ids: string; vector: Buffer }>) {
  const vector = readVector(row.vector, 768);
  for (const id of JSON.parse(row.ids) as string[]) if (byId.has(id)) { const list = vectors.get(id) || []; list.push(vector); vectors.set(id, list); }
}
db.close();
const docs = objects.map((object) => ({ id: object.id, title: object.label, text: object.description }));
const lexicalIndex = lexicalTokens.index(docs);
console.log(JSON.stringify({ evidenceRecords: objects.length, recordsWithVectors: vectors.size, queries: QUERIES.length }));

// --compare-dtype=q8 [--dtype-cache=<dir>]: same sample embedded (title + summary) with q4 and the other dtype;
// meaning-only quality compared on that sample. The other dtype's files download once into its cache.
const compareArg = process.argv.find((arg) => arg.startsWith('--compare-dtype='));
if (compareArg) {
  const dtype = compareArg.slice(16) as 'q8' | 'fp32';
  const otherCache = path.resolve((process.argv.find((arg) => arg.startsWith('--dtype-cache=')) || '').slice(14) || cacheDir);
  const { EMBEDDINGGEMMA_2_CONTRACT } = await import('../src/platform/memory/server/embedding/embeddingSpace');
  const relevantIds = new Set(objects.filter((object) => QUERIES.some((query) => query.rel.every((rule) => rule.test(object.label + ' ' + object.description)))).map((object) => object.id));
  const rest = objects.filter((object) => !relevantIds.has(object.id)).sort((a, b) => a.id.localeCompare(b.id)).filter((_, index) => index % 4 === 0).slice(0, 2500);
  const sample = [...objects.filter((object) => relevantIds.has(object.id)), ...rest];
  const runs: Record<string, number[]> = {};
  // The product worker accepts only the qualified q4 files, so the other dtype is loaded here, for this
  // evaluation only, from files staged by hand in --dtype-cache (same pinned repository and revision), with the
  // product's text format and pooled output. --skip-q4 reuses an earlier q4 run on the same deterministic sample.
  const evaluationOnlyProvider = (other: string, directory: string) => {
    let loaded: Promise<{ model: any; processor: any }> | null = null;
    const load = () => loaded ??= (async () => {
      const { embeddingRuntimeModulePath } = await import('../src/platform/memory/server/embedding/embeddingModelRuntime');
      const library: any = await import(pathToFileURL(embeddingRuntimeModulePath()).href);
      library.env.allowLocalModels = true; library.env.allowRemoteModels = false;
      const pinned = { local_files_only: true };
      const config = await library.AutoConfig.from_pretrained(directory, pinned); config.vision_config = null; config.audio_config = null;
      return { processor: await library.AutoProcessor.from_pretrained(directory, pinned), model: await library.AutoModel.from_pretrained(directory, { ...pinned, config, device: 'cpu', dtype: other, session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 } }) };
    })();
    return {
      async embed(inputs: Array<{ role: 'document' | 'query'; text: string; title?: string }>) {
        const { model, processor } = await load();
        const { formatTextInput } = await import('../src/platform/memory/server/embedding/embeddingSpace');
        const { inferEmbeddingBatch } = await import('../src/platform/memory/server/embedding/embeddingModelRuntime');
        const texts = inputs.map((input) => formatTextInput(input.role, input.text, input.title));
        return inferEmbeddingBatch(await processor(texts), model, 768, texts.length);
      },
      async dispose() { (await loaded)?.model?.dispose?.(); },
    };
  };
  const pinnedDir = path.join(otherCache, EMBEDDINGGEMMA_2_CONTRACT.model, EMBEDDINGGEMMA_2_CONTRACT.revision);
  const lanes: Array<[string, any]> = [...(process.argv.includes('--skip-q4') ? [] : [['q4', createEmbeddingGemma2Provider({ cacheDir, allowDownload: false })] as [string, any]]), [dtype, evaluationOnlyProvider(dtype, pinnedDir)]];
  for (const [name, provider] of lanes) {
    const started = Date.now(); const vecs = new Map<string, Float32Array>();
    for (let i = 0; i < sample.length; i += 6) { const batch = sample.slice(i, i + 6); const out = await provider.embed(batch.map((object) => ({ modality: 'text' as const, role: 'document' as const, title: object.label, text: object.description || object.label })), undefined, { priority: 'background' }); batch.forEach((object, index) => vecs.set(object.id, out[index])); }
    const embedSeconds = Math.round((Date.now() - started) / 1000);
    const ndcgs: number[] = [];
    for (const query of QUERIES) {
      const [q] = await provider.embed([{ modality: 'text', role: 'query', text: query.q }], undefined, { priority: 'interactive' });
      const ranked = [...vecs.entries()].map(([id, v]) => ({ id, s: v.reduce((sum, value, i) => sum + value * q[i], 0) })).sort((a, b) => b.s - a.s).map((x) => x.id);
      const rel = ranked.slice(0, 10).map((id) => query.rel.every((rule) => rule.test(byId.get(id)!.label + ' ' + byId.get(id)!.description)));
      const ideal = Math.min(10, sample.filter((object) => query.rel.every((rule) => rule.test(object.label + ' ' + object.description))).length);
      const dcg = rel.reduce((sum, r, i) => sum + (r ? 1 / Math.log2(i + 2) : 0), 0), idcg = Array.from({ length: ideal }, (_, i) => 1 / Math.log2(i + 2)).reduce((a, b) => a + b, 0) || 1;
      ndcgs.push(dcg / idcg);
    }
    runs[name] = ndcgs; await provider.dispose?.();
    console.log(JSON.stringify({ dtype: name, sample: sample.length, embedSeconds, msPerDoc: Math.round(embedSeconds * 1000 / sample.length), ndcg10: Number((ndcgs.reduce((a, b) => a + b, 0) / ndcgs.length).toFixed(3)) }));
  }
  process.exit(0);
}
const provider = createEmbeddingGemma2Provider({ cacheDir, allowDownload: false });
const rerankArg = process.argv.find((arg) => arg.startsWith('--reranker='));
let reranker: { tok: any; model: any } | null = null;
if (rerankArg) {
  const lib: any = await import(pathToFileURL(path.resolve('node_modules/@huggingface/transformers/dist/transformers.node.cjs')).href);
  lib.env.cacheDir = path.resolve(rerankArg.slice(11)); lib.env.allowRemoteModels = false;
  reranker = { tok: await lib.AutoTokenizer.from_pretrained('Xenova/ms-marco-MiniLM-L-6-v2'), model: await lib.AutoModelForSequenceClassification.from_pretrained('Xenova/ms-marco-MiniLM-L-6-v2', { dtype: 'q8' }) };
}
// --embed-missing: give records without vectors one from their title and summary (what full coverage would add).
const cacheArg = process.argv.find((arg) => arg.startsWith('--cache='));
const cacheFile = cacheArg ? path.resolve(cacheArg.slice(8)) : '';
if (cacheFile && fs.existsSync(cacheFile)) {
  const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as Record<string, number[]>;
  for (const [id, values] of Object.entries(cached)) if (byId.has(id) && !vectors.has(id)) vectors.set(id, [Float32Array.from(values)]);
  console.log(JSON.stringify({ cachedMissing: Object.keys(cached).length, recordsWithVectors: vectors.size }));
}
if (process.argv.includes('--embed-missing')) {
  const missing = objects.filter((object) => !vectors.has(object.id) && (object.label + object.description).trim());
  const fresh: Record<string, number[]> = {};
  const started = Date.now();
  for (let i = 0; i < missing.length; i += 6) {
    const batch = missing.slice(i, i + 6);
    const out = await provider.embed(batch.map((object) => ({ modality: 'text' as const, role: 'document' as const, title: object.label, text: object.description || object.label })), undefined, { priority: 'background' });
    batch.forEach((object, index) => { vectors.set(object.id, [out[index]]); fresh[object.id] = Array.from(out[index]); });
  }
  if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(fresh));
  console.log(JSON.stringify({ embeddedMissing: missing.length, seconds: Math.round((Date.now() - started) / 1000), recordsWithVectors: vectors.size }));
}
const relevantOf = (query: Q, id: string) => { const object = byId.get(id)!; const text = object.label + ' ' + object.description; return query.rel.every((rule) => rule.test(text)); };
const metrics = (ranked: string[], query: Q) => {
  const rel = ranked.map((id) => relevantOf(query, id));
  const ideal = Math.min(10, objects.filter((object) => relevantOf(query, object.id)).length);
  const dcg = rel.slice(0, 10).reduce((sum, r, i) => sum + (r ? 1 / Math.log2(i + 2) : 0), 0);
  const idcg = Array.from({ length: ideal }, (_, i) => 1 / Math.log2(i + 2)).reduce((a, b) => a + b, 0) || 1;
  const first = rel.indexOf(true);
  return { p5: rel.slice(0, 5).filter(Boolean).length / 5, p10: rel.slice(0, 10).filter(Boolean).length / 10, ndcg10: dcg / idcg, mrr: first < 0 ? 0 : 1 / (first + 1), irrelevantTop3: rel.slice(0, 3).filter((r) => !r).length };
};
const systems: Record<string, Array<ReturnType<typeof metrics>>> = {};
const record = (name: string, ranked: string[], query: Q) => { (systems[name] ||= []).push(metrics(ranked, query)); };

// The current keyword lane: every query word as a word prefix in title/summary, newest first (no relevance order).
const words = (value: string) => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const currentKeyword = (query: string) => {
  const terms = [...new Set(words(query))].slice(0, 8);
  return objects.filter((object) => { const hay = ' ' + words(object.label + ' ' + object.description).join(' '); return terms.every((term) => hay.includes(' ' + term)); }).map((object) => object.id).reverse();
};
const rrf = (lists: string[][], k = 60) => { const score = new Map<string, number>(); lists.forEach((list) => list.forEach((id, rank) => score.set(id, (score.get(id) || 0) + 1 / (k + rank + 1)))); return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id); };

try {
  for (const query of QUERIES) {
    const [vector] = await provider.embed([{ modality: 'text', role: 'query', text: query.q }], undefined, { priority: 'interactive' });
    const dense = [...vectors.entries()].map(([id, list]) => ({ id, score: Math.max(...list.map((item) => item.reduce((sum, value, index) => sum + value * vector[index], 0))) })).sort((a, b) => b.score - a.score);
    const denseIds = dense.map((hit) => hit.id);
    const lexical = bm25Scores(lexicalIndex, query.q);
    const lexicalIds = lexical.map((hit) => hit.id);
    const keyword = currentKeyword(query.q);
    record('A current: meaning only', denseIds.slice(0, 24), query);
    record('B current: auto (keyword AND + recency, RRF)', rrf([keyword.slice(0, 24), denseIds.slice(0, 24)]), query);
    record('C BM25 title+summary', lexicalIds.slice(0, 24), query);
    record('D RRF(BM25, dense)', rrf([lexicalIds.slice(0, 50), denseIds.slice(0, 50)]), query);
    const candidates: HybridCandidate[] = [];
    const denseMap = new Map(dense.slice(0, 100).map((hit) => [hit.id, hit.score]));
    const lexMap = new Map(lexical.slice(0, 100).map((hit) => [hit.id, hit.score]));
    for (const id of new Set([...denseMap.keys(), ...lexMap.keys()])) candidates.push({ id, dense: denseMap.get(id), lexical: lexMap.get(id), coverage: lexical.find((hit) => hit.id === id)?.coverage });
    for (const weight of [0.3, 0.5]) record(`E hybrid score fusion (lexical weight ${weight})`, fuseHybrid(candidates, { lexicalWeight: weight }).map((hit) => hit.id), query);
    // G (meaning mode): meaning candidates only, reordered with a lexical boost; weak meaning-only tails dropped.
    const meaningOnly = fuseHybrid(candidates.filter((item) => item.dense !== undefined), { lexicalWeight: 0.3 });
    record('G meaning mode: dense + lexical boost + floor', meaningOnly.filter((hit) => hit.keep).map((hit) => hit.id), query);
    // H (auto): meaning candidates plus lexical-only records that cover most of the query.
    const denseFirst = fuseHybrid(candidates.filter((item) => item.dense !== undefined || (item.coverage ?? 0) >= 0.75), { lexicalWeight: 0.3 });
    record('H auto: dense-first hybrid + floor', denseFirst.filter((hit) => hit.keep).map((hit) => hit.id), query);
    // H + name senses (nameSenses.ts): results of a longer, different name follow the asked name's results.
    { const kept = denseFirst.filter((hit) => hit.keep).map((hit) => hit.id); const docs = kept.slice(0, 60).map((id) => ({ id, title: byId.get(id)!.label, text: byId.get(id)!.description || '' }));
      const sensed = separateNameSenses(query.q, docs, (id) => { const list = vectors.get(id); if (!list?.length) return undefined; const m = new Float32Array(list[0].length); for (const v of list) for (let i = 0; i < m.length; i++) m[i] += v[i] / list.length; return m; }, () => 2);
      record('H + name senses', [...sensed.order, ...kept.slice(60)], query); if (sensed.senses.length) console.log('SENSES', query.q, JSON.stringify(sensed.senses)); }
    if (reranker) {
      const pool = denseFirst.filter((hit) => hit.keep).slice(0, 30);
      const docsText = pool.map((hit) => { const object = byId.get(hit.id)!; return (object.label + '. ' + object.description).slice(0, 600); });
      const inputs = reranker.tok(new Array(pool.length).fill(query.q), { text_pair: docsText, padding: true, truncation: true });
      const logits = Array.from((await reranker.model(inputs)).logits.data as Float32Array);
      record('R1 rerank top 30 (cross-encoder only)', pool.map((hit, i) => ({ id: hit.id, s: logits[i] })).sort((a, b) => b.s - a.s).map((x) => x.id), query);
      const z = (values: number[]) => { const mean = values.reduce((a, b) => a + b, 0) / values.length; const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length) || 1; return values.map((v) => (v - mean) / sd); };
      const zr = z(logits), zd = z(pool.map((hit) => hit.dense ?? Math.min(...pool.map((p) => p.dense ?? 1)))), zh = z(pool.map((hit) => hit.score));
      for (const w of [0.3, 0.5]) record(`R2 rerank ${w} + hybrid ${1 - w}`, pool.map((hit, i) => ({ id: hit.id, s: w * zr[i] + (1 - w) * zh[i] })).sort((a, b) => b.s - a.s).map((x) => x.id), query);
      record('R3 rerank 0.4 + meaning 0.6', pool.map((hit, i) => ({ id: hit.id, s: 0.4 * zr[i] + 0.6 * zd[i] })).sort((a, b) => b.s - a.s).map((x) => x.id), query);
    }
    const final = fuseHybrid(candidates, { lexicalWeight: 0.5 });
    record('F hybrid + relevance floor', final.filter((hit) => hit.keep).map((hit) => hit.id), query);
    if (show) console.log('\n' + query.q + '\n  A: ' + denseIds.slice(0, 5).map((id) => byId.get(id)!.label.slice(0, 70)).join('\n     ') + '\n  F: ' + final.filter((hit) => hit.keep).slice(0, 5).map((hit) => byId.get(hit.id)!.label.slice(0, 70)).join('\n     '));
  }
  if (process.argv.includes('--per-query')) QUERIES.forEach((query, i) => console.log('PQ', query.q.padEnd(40), ['A current: meaning only', 'H auto: dense-first hybrid + floor', 'R3 rerank 0.4 + meaning 0.6'].map((name) => systems[name]?.[i]?.ndcg10.toFixed(2)).join(' ')));
  const avg = (rows: Array<ReturnType<typeof metrics>>, key: keyof ReturnType<typeof metrics>) => Number((rows.reduce((sum, row) => sum + row[key], 0) / rows.length).toFixed(3));
  console.log('\n' + JSON.stringify(Object.fromEntries(Object.entries(systems).map(([name, rows]) => [name, { p5: avg(rows, 'p5'), p10: avg(rows, 'p10'), ndcg10: avg(rows, 'ndcg10'), mrr: avg(rows, 'mrr'), irrelevantInTop3: avg(rows, 'irrelevantTop3') }])), null, 1));
} finally { await provider.dispose?.(); }
