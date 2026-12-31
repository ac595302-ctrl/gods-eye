import type { ReaderAnalysisSource } from './analysisSources';
import { internalReaderHeaders } from './internalReaderHeaders';

/** Reuse Secure Reader's actual parser/worker and access controls. This is one
 * bounded loopback request, not a second publisher scraper/browser process. */
export async function backgroundPublisherText(port: number, source: ReaderAnalysisSource, caller: AbortSignal) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(45000)]);
  const response = await fetch(`http://127.0.0.1:${port}/api/news/reader-bundle`, { method: 'POST', redirect: 'error',
    headers: internalReaderHeaders(process.env), signal, body: JSON.stringify({ url: source.url, title: source.title, source: source.publisher, sourceType: 'news' }) });
  const reader = response.body?.getReader();
  if (!reader) throw Error('Publisher text is unavailable.');
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      bytes += item.value.length;
      if (bytes > 2_000_000) throw Error('Publisher response exceeded its background limit.');
      chunks.push(item.value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!response.ok || body.blocked || /fallback|feed-snippet|unresolved|blocked|app-shell/i.test(String(body.parsed?.extractionMethod || ''))) return '';
  return String(body.parsed?.content || '').slice(0, 10000);
}
