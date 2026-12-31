/** Resolve media metadata only: no network, script execution or image decoding. */
export function publisherImageUrl(raw: string | null | undefined, baseUrl: string) {
  if (!raw) return null;
  try { const url = new URL(raw, baseUrl); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
export function publisherSrcset(raw: string | null | undefined, baseUrl: string) {
  return Array.from((raw || '').matchAll(/(?:^|,\s*)(\S+)\s+([\d.]+)[wx](?=\s*,|\s*$)/g),
    match => ({ src: publisherImageUrl(match[1], baseUrl), size: Number(match[2]) }))
    .filter(candidate => candidate.src && candidate.size > 0).sort((a, b) => b.size - a.size)[0]?.src || null;
}
