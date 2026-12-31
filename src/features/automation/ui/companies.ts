/**
 * Companies by their name or symbol, from the instrument search of Stock Desk (22 Dec 2026). It is asked only for words
 * that the person typed for a stock step; the answers stay for this visit.
 */
export type Company = { symbol: string; name: string };
const answers = new Map<string, Company[]>(), names = new Map<string, string>();
/** "NVIDIA Corporation" is Nvidia's legal name: the ending says nothing to a reader. */
const short = (name: string) => name.replace(/,?\s+(?:Inc|Incorporated|Corp|Corporation|Company|Co|Ltd|Limited|PLC|N\.?V|S\.?A|AG|SE|Holdings?)\.?$/i, '').trim() || name;
export const companyName = (symbol: string) => names.get(symbol) || '';
export async function findCompanies(words: string, signal: AbortSignal): Promise<Company[]> {
  const key = words.trim().toLowerCase();
  if (!key) return [];
  const known = answers.get(key);
  if (known) return known;
  const response = await fetch(`/api/market/search?q=${encodeURIComponent(key)}`, { credentials: 'same-origin', signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) });
  const body = await response.json() as { result?: { symbol: string; description?: string }[]; degraded?: boolean };
  // A search that could not ask says so; that is not the same as "nobody has this name".
  if (!response.ok || !Array.isArray(body.result) || body.degraded && !body.result.length) throw new Error('The stock search does not answer now.');
  const list = body.result.filter(item => /^[A-Z0-9.\-^=]{1,12}$/.test(item.symbol)).slice(0, 8).map(item => ({ symbol: item.symbol, name: short(item.description || item.symbol) }));
  for (const item of list) if (!names.has(item.symbol)) names.set(item.symbol, item.name);
  while (names.size > 400) names.delete(names.keys().next().value!);
  answers.set(key, list);
  if (answers.size > 60) answers.delete(answers.keys().next().value!);
  return list;
}
