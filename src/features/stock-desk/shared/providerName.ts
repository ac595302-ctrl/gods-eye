/** A company name from the quote provider, shown in full (owner rule, 4 Dec 2026: no cut-off text). The provider's
 * short name is cut at about 30 characters ("Take-Two Interactive Software," for "Take-Two Interactive Software,
 * Inc."), so the long name is used when the short one is only its start. A name never ends with a stray comma. */
const text = (value: unknown): string => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const withoutTrailingComma = (value: string): string => value.replace(/[\s,;]+$/, '');

export function providerDisplayName(shortName: unknown, longName: unknown, fallback = ''): string {
  const short = withoutTrailingComma(text(shortName)), long = withoutTrailingComma(text(longName));
  if (short && long && long.length > short.length && long.toLowerCase().startsWith(short.toLowerCase())) return long;
  return short || long || text(fallback);
}
