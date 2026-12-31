
/** App-wide search reads canonical Unified Memory through the one shared search
 * (keyword catalog + meaning lane). It no longer scans client-side store copies
 * (news cache, entity cache, blackboard, Flash Wire, Reader Intel, Intel sessions,
 * app storage), which could disagree with Memory or show withdrawn records. */
export type AppSearchResult = {
  id: string;
  type: string;
  title: string;
  source: string;
  summary: string;
  data: any;
  targetApp?: string;
  score?: number;
};

export function safeSearchStringify(value: unknown, limit = 900) {
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    return text.length > limit ? `${text.slice(0, limit)}...[truncated]` : text;
  } catch {
    return String(value ?? '');
  }
}

/** Canonical app search. sourceApps optionally narrows to records whose recorded
 * source app matches (feature-scoped tools); it never widens read policy. */
/** sourceApps and recordTypes are exact, pre-ranking scopes. When both are given a
 * record matches either (e.g. memos are saved through Unified Files, so an Echo scope
 * needs its 'memo' record type as well as its own app). modelUse is required by
 * callers whose results enter a model prompt; it narrows by record policy. */
export async function searchAppWideData(query: string, limit = 12, options: { signal?: AbortSignal; sourceApps?: string[]; recordTypes?: string[]; modelUse?: 'cloud' | 'local' } = {}): Promise<AppSearchResult[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const bounded = Math.max(1, Math.min(50, Math.floor(limit)));
  const scoped = [...new Set(options.sourceApps?.map((app) => app.trim()).filter(Boolean) || [])];
  if (scoped.length > 8) throw Error('Search can scope at most eight source apps.');
  const [{intelRuntimeClient},{canonicalHitToAppSearchResult}] = await Promise.all([
    import('../../clients/intelRuntimeClient'), import('./appSearchResultPresentation'),
  ]);
  const types = [...new Set(options.recordTypes?.map((type) => type.trim()).filter(Boolean) || [])].slice(0, 8);
  const base = { query: cleanQuery, limit: bounded, policyProfile: 'investigative' as const, ...(options.modelUse ? { modelUse: options.modelUse } : {}) };
  const scopes = [
    ...(scoped.length ? [{ ...base, provenance: { apps: scoped } }] : []),
    ...(types.length ? [{ ...base, subtypes: types }] : []),
  ];
  const pages = await Promise.all((scopes.length ? scopes : [base]).map((input) => intelRuntimeClient.searchUnifiedMemory(input, options.signal)));
  const merged = new Map<string, (typeof pages)[number]['hits'][number]>();
  for (const page of pages) for (const hit of page.hits) if (!merged.has(hit.object.id) || merged.get(hit.object.id)!.score < hit.score) merged.set(hit.object.id, hit);
  return [...merged.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, bounded)
    .map(canonicalHitToAppSearchResult);
}

export function appSearchResultToContextPacket(result: AppSearchResult, label = 'APP SEARCH CONTEXT PACKET') {
  return [
    `${label}: ${result.title}`,
    `Source: ${result.source}`,
    `Type: ${result.type}`,
    `Summary: ${result.summary || 'No summary available.'}`,
    `Target App: ${result.targetApp || 'unknown'}`,
    `Raw: ${safeSearchStringify(result.data, 1800)}`,
  ].join('\n');
}
