/** The first seconds of a live audio stream (owner, 11 Dec 2026: "transcribe it"). A live stream has no end, so reading
 * stops at a byte cap or a time limit, whichever comes first, and the connection is closed at once. */
export async function readStreamSample(response: Response, options: { maxBytes: number; sampleMs: number; signal?: AbortSignal }): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<'stop'>((resolve, reject) => {
    timer = setTimeout(() => resolve('stop'), options.sampleMs);
    onAbort = () => reject(options.signal?.reason || new DOMException('Request cancelled', 'AbortError'));
    options.signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    options.signal?.throwIfAborted();
    while (total < options.maxBytes) {
      const next = await Promise.race([reader.read(), stop]);
      if (next === 'stop' || next.done) break;
      if (!next.value?.byteLength) continue;
      const room = options.maxBytes - total;
      const part = next.value.byteLength > room ? next.value.subarray(0, room) : next.value;
      chunks.push(part); total += part.byteLength;
    }
  } finally {
    clearTimeout(timer);
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
    void reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

/** A stream answer that is a playlist or a page, not sound: it cannot be sampled. */
export const notAudioStream = (contentType: string) => /mpegurl|m3u|text\/|html|json|xml/i.test(contentType);

/** HLS (12 Dec 2026): a live HLS station is a playlist of short segments, not one endless stream. A master playlist
 * lists renditions; a media playlist lists the segments. Addresses are resolved against the playlist's own address and
 * only HTTPS addresses are kept. */
export type HlsPlaylist =
  | { kind: 'master'; variants: { uri: string; bandwidth: number }[]; audio: { uri: string; isDefault: boolean }[] }
  | { kind: 'media'; segments: { uri: string; seconds: number }[]; init?: string; encrypted: boolean; byteRanges: boolean };

const attributes = (line: string) => {
  const found: Record<string, string> = {};
  for (const match of line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) found[match[1]] = match[2].replace(/^"|"$/g, '');
  return found;
};
const httpsAddress = (uri: string | undefined, base: string) => {
  if (!uri) return '';
  try { const url = new URL(uri, base); return url.protocol === 'https:' ? url.href : ''; } catch { return ''; }
};

export function parseHlsPlaylist(text: string, base: string): HlsPlaylist {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines[0] !== '#EXTM3U') throw Error('The station did not send a playlist.');
  if (lines.some((line) => line.startsWith('#EXT-X-STREAM-INF'))) {
    const variants: { uri: string; bandwidth: number }[] = [], audio: { uri: string; isDefault: boolean }[] = [];
    lines.forEach((line, index) => {
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const next = lines.slice(index + 1).find((candidate) => !candidate.startsWith('#'));
        const uri = httpsAddress(next, base);
        if (uri) variants.push({ uri, bandwidth: Number(attributes(line).BANDWIDTH) || Number.MAX_SAFE_INTEGER });
      } else if (line.startsWith('#EXT-X-MEDIA:')) {
        const media = attributes(line.slice('#EXT-X-MEDIA:'.length));
        const uri = media.TYPE === 'AUDIO' ? httpsAddress(media.URI, base) : '';
        if (uri) audio.push({ uri, isDefault: media.DEFAULT === 'YES' });
      }
    });
    return { kind: 'master', variants, audio };
  }
  // A plain M3U list (one line per stream address, no segment timing) is not HLS: it names a stream, not segments.
  if (!lines.some((line) => line.startsWith('#EXT-X-TARGETDURATION'))) throw Error('This station sends a playlist, not sound, so it cannot be transcribed here.');
  const segments: { uri: string; seconds: number }[] = [];
  let init: string | undefined, encrypted = false, byteRanges = false, seconds = 0;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) seconds = Math.max(0, Number.parseFloat(line.slice(8)) || 0);
    else if (line.startsWith('#EXT-X-MAP:')) init = httpsAddress(attributes(line.slice(11)).URI, base) || undefined;
    else if (line.startsWith('#EXT-X-KEY:')) encrypted ||= (attributes(line.slice(11)).METHOD || 'NONE') !== 'NONE';
    else if (line.startsWith('#EXT-X-BYTERANGE')) byteRanges = true;
    else if (!line.startsWith('#')) { const uri = httpsAddress(line, base); if (uri) segments.push({ uri, seconds }); seconds = 0; }
  }
  return { kind: 'media', segments, ...(init ? { init } : {}), encrypted, byteRanges };
}

/** A master playlist without the renditions that do not load (12 Dec 2026). Chromium's built-in HLS player stops when
 * the rendition it chose is missing; it does not try another. The copy is served from this app, so every address in it
 * is made absolute (HTTPS only); a rendition `keep` refuses is left out with its tag. Other lines stay as they are. */
export function hlsMasterWithout(text: string, base: string, keep: (uri: string) => boolean): string {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const out: string[] = [];
  let pending: string | null = null;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) { pending = line; continue; }
    if (line.startsWith('#')) {
      if (!/URI="/.test(line)) { out.push(line); continue; }
      let usable = true;
      const absolute = line.replace(/URI="([^"]*)"/g, (_match, uri: string) => { const found = httpsAddress(uri, base); usable &&= Boolean(found); return `URI="${found}"`; });
      if (usable) out.push(absolute);
      continue;
    }
    const uri = httpsAddress(line, base);
    if (pending !== null) { if (uri && keep(uri)) out.push(pending, uri); pending = null; }
    else if (uri) out.push(uri);
  }
  return `${out.join('\n')}\n`;
}

/** The newest segments of a live HLS station that add up to about `sampleSeconds`, as one byte sequence (the segments'
 * container, with its initialisation part first when the playlist names one). A master playlist is followed to its
 * sound-only rendition when it lists one, otherwise to its lowest-bandwidth rendition: the sound is the same. Encrypted
 * and byte-range playlists are refused with a plain reason. */
export async function readHlsSample(options: {
  url: string; sampleSeconds: number; maxBytes: number; maxSegments?: number;
  readText(url: string): Promise<{ text: string; url: string }>; readBytes(url: string, maxBytes: number): Promise<Uint8Array>;
}): Promise<{ bytes: Uint8Array; seconds: number }> {
  let { text, url } = await options.readText(options.url);
  let playlist = parseHlsPlaylist(text, url);
  if (playlist.kind === 'master') {
    // The sound rendition first, then the renditions from the lowest bandwidth up: a missing one is passed over.
    const sound = playlist.audio.find((item) => item.isDefault) || playlist.audio[0];
    const candidates = [...new Set([...(sound ? [sound.uri] : []), ...[...playlist.variants].sort((a, b) => a.bandwidth - b.bandwidth).map((item) => item.uri)])].slice(0, 4);
    if (!candidates.length) throw Error('The station’s playlist names no stream that can be read here.');
    let failure: unknown, media: Extract<HlsPlaylist, { kind: 'media' }> | null = null;
    for (const next of candidates) {
      try {
        ({ text, url } = await options.readText(next));
        const found = parseHlsPlaylist(text, url);
        if (found.kind === 'media' && found.segments.length) { media = found; break; }
      } catch (error) { failure = error; }
    }
    if (!media) throw failure instanceof Error ? failure : Error('The station’s playlist names no stream that can be read here.');
    playlist = media;
  }
  if (playlist.encrypted) throw Error('This station’s stream is encrypted, so it cannot be transcribed here.');
  if (playlist.byteRanges) throw Error('This station’s stream is packed in a way that cannot be transcribed here.');
  const chosen: { uri: string; seconds: number }[] = [];
  let seconds = 0;
  for (let index = playlist.segments.length - 1; index >= 0 && chosen.length < (options.maxSegments ?? 10) && seconds < options.sampleSeconds; index -= 1) {
    chosen.unshift(playlist.segments[index]); seconds += playlist.segments[index].seconds;
  }
  if (!chosen.length) throw Error('The station’s playlist has no segments yet. Try again in a moment.');
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const uri of [...(playlist.init ? [playlist.init] : []), ...chosen.map((segment) => segment.uri)]) {
    if (total >= options.maxBytes) break;
    const part = await options.readBytes(uri, options.maxBytes - total);
    parts.push(part); total += part.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return { bytes, seconds };
}
