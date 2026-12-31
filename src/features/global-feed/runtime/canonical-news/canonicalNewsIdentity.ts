const TRACKING_PARAMETERS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'gclid', 'fbclid', 'mc_cid', 'mc_eid', 'ref', 'ref_src', 'ocid', 'cmpid',
]);

const STORY_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'in', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'their', 'this', 'to',
  'was', 'were', 'will', 'with', 'after', 'before', 'new', 'says', 'said', 'live',
  'update', 'updates', 'breaking', 'latest', 'report', 'reports', 'watch',
]);

export function normalizeCanonicalNewsText(value: unknown) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCanonicalNewsPublisher(value: unknown) {
  return normalizeCanonicalNewsText(value)
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\s+(news|media|network|group)$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown-publisher';
}

export function normalizeCanonicalNewsUrl(value: unknown): string | null {
  const raw = normalizeCanonicalNewsText(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMETERS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
        url.searchParams.delete(key);
      }
    }
    const sorted = [...url.searchParams.entries()].sort(([left], [right]) => left.localeCompare(right));
    url.search = '';
    for (const [key, entryValue] of sorted) url.searchParams.append(key, entryValue);
    url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
    return url.toString();
  } catch {
    return null;
  }
}

/** Aggregator links that wrap a publisher's article (Google News). The same story arrives both through the
 * wrapper and directly, so a wrapper URL is not, by itself, a distinct publication. */
export function isAggregatorWrapperUrl(value: unknown): boolean {
  const raw = normalizeCanonicalNewsText(value);
  try { const url = new URL(raw); return url.hostname.replace(/^www\./, '') === 'news.google.com' && /^\/(rss\/)?(articles|read)\//.test(url.pathname); } catch { return false; }
}

/** A headline specific enough to identify one story from one publisher (not "Here's the latest."). */
export function isSpecificNewsHeadline(title: unknown): boolean {
  const words = normalizeCanonicalNewsText(title).split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word));
  return words.length >= 6 || normalizeCanonicalNewsText(title).length >= 40;
}

export function canonicalNewsArticleIdentity(input: {
  url?: string | null;
  title: string;
  publisher?: string;
}) {
  const normalizedUrl = normalizeCanonicalNewsUrl(input.url);
  if (normalizedUrl) return { identityKey: `url:${normalizedUrl}`, normalizedUrl };
  const title = normalizeCanonicalNewsText(input.title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const publisher = normalizeCanonicalNewsPublisher(input.publisher);
  return {
    identityKey: `headline:${publisher}:${title}`,
    normalizedUrl: null,
  };
}

export function isCanonicalNewsJunkIdentitySignal(value: unknown): boolean {
  const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return false;
  if (/site:|https?:\/\//i.test(raw)) return true;
  if (/story-site-|site-opensecrets|site-hawaiipublicradio|site-kqed/i.test(raw)) return true;
  if (raw.length > 80 && /site[-_]/i.test(raw)) return true;
  return raw.length > 120;
}

export function normalizeCanonicalNewsStoryKey(value: unknown): string | null {
  const raw = normalizeCanonicalNewsText(value);
  if (!raw || isCanonicalNewsJunkIdentitySignal(raw)) return null;
  if (raw.length > 160) return null;
  return raw;
}

export function canonicalNewsStoryIdentity(input: {
  title: string;
  storyKey?: string | null;
  topic?: string | null;
}) {
  const explicit = normalizeCanonicalNewsStoryKey(input.storyKey)?.toLowerCase() || '';
  if (explicit) return `explicit:${explicit.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
  const tokens = normalizeCanonicalNewsText(input.title)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STORY_STOP_WORDS.has(token));
  const distinctive = [...new Set(tokens)].slice(0, 14);
  const topic = normalizeCanonicalNewsText(input.topic).toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `headline:${topic || 'general'}:${distinctive.join('-') || 'untitled'}`;
}

export function canonicalNewsStoryLabel(title: string) {
  return normalizeCanonicalNewsText(title).slice(0, 240) || 'Untitled story';
}
