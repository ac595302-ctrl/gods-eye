export function normalizeReaderSourceUrl(url: unknown, sourceUrl?: unknown) {
  const pick = String(url || sourceUrl || '').trim();
  if (!pick) return '';
  try {
    const parsed = new URL(pick);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return pick;
  }
}

export function buildReaderRequestPayload<T extends Record<string, unknown>>(body: T) {
  const url = normalizeReaderSourceUrl(body.url, body.sourceUrl);
  return {
    ...body,
    url: url || body.url,
    sourceUrl: normalizeReaderSourceUrl(body.sourceUrl, body.url) || body.sourceUrl,
  };
}
