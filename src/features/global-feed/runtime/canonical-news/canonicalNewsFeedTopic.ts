const KNOWN_FEED_TOPICS = new Set([
  'ALL',
  'WORLD',
  'TECHNOLOGY',
  'FINANCE',
  'SPORTS',
  'CYBERSECURITY',
]);

const KNOWN_FEED_ALIASES: Record<string, string> = {
  TECH: 'TECHNOLOGY',
  CYBER: 'CYBERSECURITY',
};

function compactTopicKey(value: unknown) {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isCanonicalNewsFeedTopic(value: unknown): boolean {
  return Boolean(normalizeCanonicalNewsFeedTopic(value));
}

export function normalizeCanonicalNewsFeedTopic(value: unknown): string | null {
  const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  if (/site:|https?:\/\//i.test(raw) || raw.length > 40) return null;
  const compact = compactTopicKey(raw);
  if (!compact || compact.length > 40) return null;
  const aliased = KNOWN_FEED_ALIASES[compact] || compact;
  if (KNOWN_FEED_TOPICS.has(aliased)) return aliased;
  if (/^[A-Z][A-Z0-9-]{0,39}$/.test(compact) && !compact.includes('--')) return compact;
  return null;
}
