import type { ResearchCitation } from '../../../shared/externalResearch';
import { generatedImageUrl } from '../../../shared/generatedImageUrl';

/** Only media explicitly requested by scene markup, from returned citations, through the existing validated loader. */
export async function sceneMedia(html: string, citations: ResearchCitation[], signal: AbortSignal, previous: Record<string,string> = {}) {
  const requested = new Set([...html.matchAll(/data-scene-media="([^"]+)"/g)].map(match => match[1]));
  const media: Record<string, string> = {};
  let total = 0;
  for (const citation of citations.filter(item => requested.has(item.id) && item.image).slice(0, 3)) {
    signal.throwIfAborted();
    if (previous[citation.id]) { const size=Math.ceil(previous[citation.id].length*.75); if(total+size<=2*1024*1024){media[citation.id]=previous[citation.id];total+=size;} continue; }
    const controller = new AbortController();
    const abort = () => controller.abort(); signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 5000);
    try {
      const image = citation.image!;
      const url = generatedImageUrl(image) || `/api/connectors/research/image?url=${encodeURIComponent(image)}`;
      const response = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
      const mime = (response.headers.get('content-type') || '').split(';')[0];
      if (!response.ok || !['image/png','image/jpeg','image/webp'].includes(mime) || !response.body) continue;
      const reader = response.body.getReader(), parts: Uint8Array[] = []; let size = 0;
      try {
        while (true) { const item = await reader.read(); if (item.done) break; size += item.value.length; if (size > 1024 * 1024 || total + size > 2 * 1024 * 1024) { controller.abort(); throw Error('Scene media exceeds its budget.'); } parts.push(item.value); }
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      const bytes = new Uint8Array(size); let offset = 0; for (const part of parts) { bytes.set(part, offset); offset += part.length; }
      // The existing loader validates actual file signatures; this bridge never fetches model URLs.
      let binary = ''; for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
      media[citation.id] = `data:${mime};base64,${btoa(binary)}`; total += size;
    } catch { /* Missing images are omitted; never substitute unrelated photographs. */ }
    finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
  }
  // Keep recently visited source media within the SAME turn's existing ceiling.
  // Selecting a text-only development must not discard a loaded photograph and
  // incur another network/decode wait when the user returns to it.
  const allowed=new Set(citations.filter(item=>item.image).map(item=>item.id));
  for(const [id,value] of Object.entries(previous)){
    if(Object.keys(media).length>=3)break;
    if(media[id]||!allowed.has(id)||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)||value.length>1400000)continue;
    const size=Math.ceil(value.length*.75);
    if(total+size<=2*1024*1024){media[id]=value;total+=size;}
  }
  return media;
}
