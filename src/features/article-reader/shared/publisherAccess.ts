/** Publisher sites, not account endpoints. Each site owns its own sign-in and subscription flow. */
export const PUBLISHER_ACCESS = [
  { name: 'MarketWatch', home: 'https://www.marketwatch.com/', hosts: ['marketwatch.com', 'www.marketwatch.com'], names: ['marketwatch'] },
  { name: 'The Wall Street Journal', home: 'https://www.wsj.com/', hosts: ['wsj.com', 'www.wsj.com'], names: ['the wall street journal', 'wall street journal', 'wsj'] },
  { name: 'Barron’s', home: 'https://www.barrons.com/', hosts: ['barrons.com', 'www.barrons.com'], names: ['barrons', "barron's", 'barron’s'] },
  { name: 'Financial Times', home: 'https://www.ft.com/', hosts: ['ft.com', 'www.ft.com'], names: ['financial times', 'ft'] },
  { name: 'Bloomberg', home: 'https://www.bloomberg.com/', hosts: ['bloomberg.com', 'www.bloomberg.com'], names: ['bloomberg'] },
  { name: 'Yahoo Finance', home: 'https://finance.yahoo.com/', hosts: ['finance.yahoo.com'], names: ['yahoo finance'] },
] as const;

export type PublisherAccess = (typeof PUBLISHER_ACCESS)[number];

/** Accept exact HTTPS publisher hosts only. Never send a deceptive link or credentials to the browser. */
function trustedArticleAddress(value: unknown, publisher: PublisherAccess): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !publisher.hosts.some(host => host === url.hostname.toLowerCase())) return null;
    // These publisher article paths are sufficient for the handoff. Do not
    // forward tracking parameters, redirect targets, or possible session data.
    url.search = '';
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** An observed article address wins over a source label; an unverified address never becomes a link. */
export function publisherAccess(source: unknown, addresses: readonly unknown[]) {
  for (const address of addresses) {
    for (const publisher of PUBLISHER_ACCESS) {
      const article = trustedArticleAddress(address, publisher);
      if (article) return { publisher, url: article };
    }
  }
  const name = typeof source === 'string' ? source.trim().toLowerCase() : '';
  const publisher = PUBLISHER_ACCESS.find(entry => entry.names.some(alias => alias === name));
  return publisher ? { publisher, url: publisher.home } : null;
}
