import fs from 'node:fs';
import { godsEyeDataPath } from '../../../server/dataDirectory';

/** The reads that open the operator's screens, done once ahead of them (owner, 30 Nov 2026: "cold and long idle periods
 * produce the most delays"). After a restart or hours away the operating system has dropped the database's pages, and the
 * first read of each screen collects them one by one from a scattered file. The last lists and maps that were opened are
 * remembered (their shape only, never a typed search) and read again a moment after start-up and when the operator comes
 * back, while nothing else waits. Results are thrown away: what stays is the pages. */
export type WarmableRead = { operation: string; query: unknown };
const WARMABLE = new Set(['catalog', 'graph', 'status', 'attentionRules']);
const MOST = 8;
const file = () => godsEyeDataPath('read-warmup.json');
let recent: WarmableRead[] | undefined, saving: ReturnType<typeof setTimeout> | undefined;
/** A typed search, a provenance filter or a chosen set of records is the operator's question, not a screen. */
const isScreen = (query: unknown) => { const value = (query || {}) as Record<string, unknown>; return !value.query && !value.q && !value.text && !value.provenance && !Array.isArray(value.objectIds) && !Array.isArray(value.seedIds) && !Number(value.offset) && JSON.stringify(value).length < 1200; };
function load() {
  if (recent) return recent;
  try { const value = JSON.parse(fs.readFileSync(file(), 'utf8')); recent = (Array.isArray(value) ? value : []).filter(item => item && WARMABLE.has(item.operation) && isScreen(item.query)).slice(0, MOST); } catch { recent = []; }
  return recent;
}
export function rememberRead(operation: string, query: unknown) {
  if (!process.env.GODS_EYE_DESKTOP_TOKEN || !WARMABLE.has(operation) || !isScreen(query)) return;
  const list = load(), key = operation + JSON.stringify(query ?? null), at = list.findIndex(item => item.operation + JSON.stringify(item.query ?? null) === key);
  if (at === 0) return;
  recent = [{ operation, query }, ...list.filter((_item, index) => index !== at)].slice(0, MOST);
  if (saving) return;
  saving = setTimeout(() => { saving = undefined; try { fs.writeFileSync(file(), JSON.stringify(recent), { mode: 0o600 }); } catch { /* it is learned again */ } }, 20_000);
  saving.unref?.();
}
export const rememberedReads = () => [...load()];

/** Lists that take seconds from a cold disk on a large store, because each row counts its sources (24 Dec 2026: Places
 * 2.9 s on 40,000 articles, 0.2 s the second time). They come after the remembered reads, whether opened lately or not. */
const LISTS: WarmableRead[] = ['places', 'topics'].map(collection => ({ operation: 'catalog', query: { includeExactLabelMatches: false, collection, projectId: null, datasetId: null, includeDeleted: false, includeRelations: false, includeTotal: false, limit: 50, offset: 0, policyProfile: 'operator-catalog' } }));
const opens = (item: WarmableRead) => item.operation + ((item.query as { collection?: string } | null)?.collection ?? '');
export const readsAhead = (remembered = rememberedReads()) => [...remembered, ...LISTS.filter(list => !remembered.some(item => opens(item) === opens(list)))];

/** Runs the remembered reads one after another, stopping as soon as something else is waiting. */
export async function warmReads(options: { read(item: WarmableRead): Promise<unknown>; busy(): boolean; reads?: WarmableRead[] }) {
  let warmed = 0;
  for (const item of options.reads ?? readsAhead()) {
    if (options.busy()) break;
    try { await options.read(item); warmed++; } catch { /* a failed read warms nothing; the screen's own read reports it */ }
  }
  return warmed;
}
