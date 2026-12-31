import { createHash } from 'node:crypto';

export type CatalogProvider = 'gemini' | 'openrouter' | 'groq';
export type ApiModelOption = { id: string; name: string };
/** Metadata only. Fixed provider URLs, bounded transport and one request per credential/catalog. */
export function createProviderModelCatalog(fetcher: typeof fetch = fetch) {
  const cache = new Map<string, { at: number; models: ApiModelOption[]; pending?: Promise<ApiModelOption[]> }>();
  return async (provider: CatalogProvider, key: string) => {
    if (!key) throw Error('Configure this provider’s API key to load its current models.');
    const identity = `${provider}:${createHash('sha256').update(key).digest('hex')}`;
    let entry = cache.get(identity);
    if (entry?.pending) return entry.pending;
    if (entry && Date.now() - entry.at < 15 * 60_000) return entry.models;
    // Key rotation does not leave an unbounded credential-indexed cache.
    for (const id of cache.keys()) if (id.startsWith(`${provider}:`) && id !== identity) cache.delete(id);
    entry ||= { at: 0, models: [] };
    const current = entry;
    const pending = (async () => {
      const url = provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'
        : provider === 'groq' ? 'https://api.groq.com/openai/v1/models' : 'https://openrouter.ai/api/v1/models?output_modalities=text';
      const response = await fetcher(url, { headers: provider === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(12_000), redirect: 'error' });
      if (!response.ok) { await response.body?.cancel(); throw Error(`Model catalog unavailable (HTTP ${response.status}). Your saved choice is preserved.`); }
      const reader = response.body?.getReader();
      if (!reader) throw Error('The provider returned an empty model catalog.');
      const chunks: Uint8Array[] = []; let bytes = 0;
      try {
        for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 4_000_000) throw Error('Model catalog exceeded its size limit.'); chunks.push(part.value); }
      } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const rows: any[] = provider === 'gemini' ? payload.models : payload.data;
      if (!Array.isArray(rows)) throw Error('The provider returned an invalid model catalog.');
      const models = rows.filter(item => provider === 'gemini' ? item.supportedGenerationMethods?.includes('generateContent') : item.active !== false && (!item.architecture?.output_modalities || item.architecture.output_modalities.includes('text')))
        .map(item => ({ id: String(item.id || item.name || '').replace(/^models\//, '').slice(0, 200), name: String(item.displayName || item.name || item.id || '').slice(0, 200) }))
        .filter(item => item.id).slice(0, 2000).sort((a,b) => a.name.localeCompare(b.name));
      if (!models.length) throw Error('This provider returned no text generation models.');
      current.models = models; current.at = Date.now(); return models;
    })();
    current.pending = pending; cache.set(identity, current);
    try { return await pending; } finally { current.pending = undefined; }
  };
}
