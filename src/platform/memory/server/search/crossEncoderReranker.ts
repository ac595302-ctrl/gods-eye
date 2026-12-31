import { pathToFileURL } from 'node:url';
import { embeddingRuntimeModulePath } from '../embedding/embeddingModelRuntime';

/** Optional second stage for Unified Memory search (21 Nov 2026): a small English cross-encoder
 * (Xenova/ms-marco-MiniLM-L-6-v2, int8, about 23 MB) reads the query with each of the top results and
 * rescores them; its score is blended with the meaning score (measured best: 0.4 rerank + 0.6 meaning,
 * nDCG@10 0.846 -> 0.859, first result relevant for every judged query). Off unless the operator turns it on;
 * the model downloads once only when model downloads are allowed. English only: other text is left as ranked. */
export const RERANKER_MODEL = 'Xenova/ms-marco-MiniLM-L-6-v2';
const MAX_PAIRS = 30;
/** The model and its tokenizer are released this long after the last search (it loads again in well under a second). */
const RERANKER_IDLE_MS = 5 * 60_000;

export interface RerankDoc { id: string; text: string; dense?: number }
export interface Reranker { rerank(query: string, docs: RerankDoc[]): Promise<string[] | null>; dispose(): void }

/** Mostly-ASCII text is treated as English; the model is not used for other languages. */
export function looksEnglish(value: string): boolean {
  const letters = value.match(/\p{L}/gu) || [];
  if (!letters.length) return false;
  return letters.filter((letter) => /[a-z]/i.test(letter)).length / letters.length >= 0.9;
}

const z = (values: number[]) => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length) || 1;
  return values.map((value) => (value - mean) / sd);
};

/** Blend the cross-encoder logits with the meaning scores (z-normalized within the list). */
export function blendRerank(docs: RerankDoc[], logits: number[], weight = 0.4): string[] {
  const floor = Math.min(...docs.map((doc) => doc.dense ?? Number.POSITIVE_INFINITY).filter(Number.isFinite), 0.5);
  const zr = z(logits), zd = z(docs.map((doc) => doc.dense ?? floor));
  return docs.map((doc, index) => ({ id: doc.id, score: weight * zr[index] + (1 - weight) * zd[index] })).sort((a, b) => b.score - a.score).map((item) => item.id);
}

export function createCrossEncoderReranker(options: { cacheDir: string; enabled: () => boolean; allowDownload: () => boolean }): Reranker {
  let loading: Promise<{ tok: any; model: any } | null> | null = null;
  const load = () => loading ??= (async () => {
    try {
      const library: any = await import(pathToFileURL(embeddingRuntimeModulePath()).href);
      library.env.cacheDir = options.cacheDir;
      library.env.allowLocalModels = true;
      library.env.allowRemoteModels = options.allowDownload();
      const tok = await library.AutoTokenizer.from_pretrained(RERANKER_MODEL, { cache_dir: options.cacheDir });
      const model = await library.AutoModelForSequenceClassification.from_pretrained(RERANKER_MODEL, { cache_dir: options.cacheDir, dtype: 'q8', device: 'cpu', session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 } });
      return { tok, model };
    } catch { loading = null; return null; }
  })();
  let idle: ReturnType<typeof setTimeout> | undefined;
  const release = () => { const held = loading; loading = null; void held?.then((runtime) => runtime?.model?.dispose?.()).catch(() => { /* already released */ }); };
  const keepForAWhile = () => { if (idle) clearTimeout(idle); idle = setTimeout(release, RERANKER_IDLE_MS); idle.unref?.(); };
  return {
    async rerank(query, docs) {
      if (!options.enabled() || docs.length < 3 || !looksEnglish(query)) return null;
      const pool = docs.slice(0, MAX_PAIRS);
      if (pool.filter((doc) => looksEnglish(doc.text)).length < pool.length * 0.7) return null;
      if (idle) clearTimeout(idle);
      const runtime = await load();
      if (!runtime) return null;
      const inputs = runtime.tok(new Array(pool.length).fill(query), { text_pair: pool.map((doc) => doc.text.slice(0, 600)), padding: true, truncation: true });
      let output: any;
      try {
        output = await runtime.model(inputs);
        const order = blendRerank(pool, Array.from(output.logits.data as Float32Array));
        return [...order, ...docs.slice(MAX_PAIRS).map((doc) => doc.id)];
      } catch { return null; }
      finally { keepForAWhile(); for (const tensor of [...Object.values(inputs), ...Object.values(output || {})] as any[]) try { tensor?.dispose?.(); } catch { /* released */ } }
    },
    dispose() { if (idle) clearTimeout(idle); release(); },
  };
}
