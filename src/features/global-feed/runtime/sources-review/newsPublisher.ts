import {PUBLISHER_ICON_ASSETS} from './publisherIconAssets';
import { publisherLabel } from '../../../../shared/publisherLabel';
export type NewsPublisherResolution =
  | 'registered-feed'
  | 'item-source'
  | 'verified-domain'
  // A page found by web discovery, cited by its own site when no recognized publisher names it.
  | 'page-domain'
  | 'unresolved';

export interface NewsPublisherInput {
  source: string;
  sourceId?: string;
  provider?: string;
  sourceUrl?: string;
  articleUrl?: string;
  registeredName?: string;
  registeredUrl?: string;
}

export interface NewsPublisherResult {
  displayName: string;
  resolution: NewsPublisherResolution;
  rawSourceLabel: string;
}

const UNKNOWN = 'Unknown publisher';

/** Icons come from the publisher's own origin, never a third-party favicon service or a hostname guessed from an
 * outlet's name. A recognized publisher uses its bundled mark. Any other report uses the icon its own site declares,
 * through this app's kept copy (/api/news/publisher-mark/<host>; owner, 16 Dec 2026: "show the icons from the
 * source(s)"). That route refuses aggregators and platforms, whose icon would name the platform, not the publisher. */
const markRoute=(host:string)=>'/api/news/publisher-mark/'+encodeURIComponent(host);
const reportHost=(value?:string)=>{try{const url=new URL(value||'');return url.protocol==='https:'&&!url.username&&!url.password?url.hostname.toLowerCase():null;}catch{return null;}};
const markKey=(value:string)=>value.toLowerCase().replace(/\bnews\b/g,'').replace(/[^a-z0-9]/g,'');
/** Publishers whose reports often arrive through a platform such as MSN. The report names the publisher, and this gives the
 * publisher's own site, for the mark only. */
const MARK_SITES:Readonly<Record<string,string>>={cnn:'cnn.com',washingtonpost:'washingtonpost.com',wallstreetjournal:'wsj.com',fox:'foxnews.com',foxbusiness:'foxbusiness.com',nbc:'nbcnews.com',cnbc:'cnbc.com',usatoday:'usatoday.com',politico:'politico.com',hill:'thehill.com',associatedpress:'apnews.com',ap:'apnews.com',newyorktimes:'nytimes.com',guardian:'theguardian.com',independent:'independent.co.uk',newsweek:'newsweek.com',time:'time.com',forbes:'forbes.com',businessinsider:'businessinsider.com',axios:'axios.com',nypost:'nypost.com',newyorkpost:'nypost.com',dailybeast:'thedailybeast.com',usworldreport:'usnews.com',marketwatch:'marketwatch.com',fortune:'fortune.com',people:'people.com',skynews:'news.sky.com',sky:'news.sky.com',pbsnewshour:'pbs.org'};
/** Sites that carry other publishers' reports. Their mark belongs only to a report that they publish themselves. */
const PLATFORM=/(?:^|\.)(?:msn\.com|yahoo\.com|google\.com|apple\.news|flipboard\.com|newsbreak\.com)$/;
export function publisherIconUrl(article:{source:string;publisherDisplayName?:string;sourceUrl?:string;link?:string;url?:string}):string|null{
 const name=markKey(article.publisherDisplayName||article.source),own=(host:string)=>!PLATFORM.test(host)||(/yahoo\.com$/.test(host)&&name.startsWith('yahoo'));
 const hosts=[article.sourceUrl,article.link,article.url].map(reportHost).filter((host):host is string=>Boolean(host)&&own(host!));
 for(const host of hosts){const known=Object.keys(VERIFIED_HOSTS).find(known=>host===known||host.endsWith('.'+known));if(known)return PUBLISHER_ICON_ASSETS[known]||markRoute(known);}
 const site=Object.keys(VERIFIED_HOSTS).find(host=>markKey(VERIFIED_HOSTS[host])===name)||(hosts.length?undefined:MARK_SITES[name]||MARK_SITES[name.replace(/^the/,'')]);
 if(site)return PUBLISHER_ICON_ASSETS[site]||markRoute(site);
 return hosts[0]?markRoute(hosts[0]):null;
}

// This is deliberately an explicit map.  In particular, do not replace it
// with a public-suffix or hostname-brand guess: a URL is evidence only for a
// publisher we have chosen to recognize.
const VERIFIED_HOSTS: Readonly<Record<string, string>> = {
  'ijr.com': 'Independent Journal Review',
  'religionnews.com': 'Religion News Service',
  'ncregister.com': 'National Catholic Register',
  'ewtnnews.com': 'EWTN News',
  'techradar.com': 'TechRadar',
  'cnet.com': 'CNET',
  'nytimes.com': 'The New York Times',
  'cbsnews.com': 'CBS News',
  'abcnews.com': 'ABC News',
  'abcnews.go.com': 'ABC News',
  'bbc.com': 'BBC',
  'bbc.co.uk': 'BBC',
  'reuters.com': 'Reuters',
  'theguardian.com': 'The Guardian',
  'middleeasteye.net': 'Middle East Eye',
  'ua.news': 'UA.NEWS',
  'breakingthenews.net': 'Breaking The News',
  'ukranews.com': 'Ukranews',
  'apnews.com': 'AP News',
  'npr.org': 'NPR',
  'france24.com': 'France 24',
  'aljazeera.com': 'Al Jazeera',
  'dw.com': 'Deutsche Welle',
  'latimes.com': 'Los Angeles Times',
  'siliconangle.com': 'SiliconANGLE',
  'boxingscene.com': 'BoxingScene',
  'finance.yahoo.com': 'Yahoo Finance',
  'yahoo.com': 'Yahoo',
  'cepr.org': 'CEPR',
  'opensecrets.org': 'OpenSecrets',
  'federalnewsnetwork.com': 'Federal News Network',
  'fool.com': 'The Motley Fool',
  'bloomberg.com': 'Bloomberg',
  'scmp.com': 'South China Morning Post',
  // Reference sites that web discovery returns for people and places (owner, 25 Nov 2026: cite them properly).
  'wikipedia.org': 'Wikipedia',
  'linkedin.com': 'LinkedIn',
};

// The own sites of more publishers. They name a report only where its address is all there is (a source label or a page found
// by web discovery that is an address), so a report that already carries a publisher's name keeps it (F-469).
const ADDRESS_NAMES: Readonly<Record<string, string>> = {
  'wsj.com': 'The Wall Street Journal', 'washingtonpost.com': 'The Washington Post', 'ft.com': 'Financial Times', 'economist.com': 'The Economist',
  'cnn.com': 'CNN', 'foxnews.com': 'Fox News', 'foxbusiness.com': 'Fox Business', 'nbcnews.com': 'NBC News', 'cnbc.com': 'CNBC', 'msnbc.com': 'MSNBC', 'pbs.org': 'PBS',
  'usatoday.com': 'USA Today', 'politico.com': 'Politico', 'politico.eu': 'Politico Europe', 'axios.com': 'Axios', 'thehill.com': 'The Hill', 'theatlantic.com': 'The Atlantic', 'newyorker.com': 'The New Yorker',
  'time.com': 'Time', 'newsweek.com': 'Newsweek', 'forbes.com': 'Forbes', 'fortune.com': 'Fortune', 'businessinsider.com': 'Business Insider', 'marketwatch.com': 'MarketWatch', 'barrons.com': "Barron's",
  'wired.com': 'Wired', 'theverge.com': 'The Verge', 'techcrunch.com': 'TechCrunch', 'arstechnica.com': 'Ars Technica', 'engadget.com': 'Engadget', 'zdnet.com': 'ZDNET',
  'independent.co.uk': 'The Independent', 'telegraph.co.uk': 'The Telegraph', 'thetimes.com': 'The Times', 'news.sky.com': 'Sky News', 'dailymail.co.uk': 'Daily Mail', 'nypost.com': 'New York Post',
  'euronews.com': 'Euronews', 'cbc.ca': 'CBC', 'theglobeandmail.com': 'The Globe and Mail', 'abc.net.au': 'ABC News Australia', 'smh.com.au': 'The Sydney Morning Herald',
  'timesofisrael.com': 'The Times of Israel', 'jpost.com': 'The Jerusalem Post', 'haaretz.com': 'Haaretz', 'thehindu.com': 'The Hindu', 'japantimes.co.jp': 'The Japan Times', 'kyivindependent.com': 'The Kyiv Independent',
  'bostonglobe.com': 'The Boston Globe', 'chicagotribune.com': 'Chicago Tribune', 'miamiherald.com': 'Miami Herald', 'sfchronicle.com': 'San Francisco Chronicle', 'propublica.org': 'ProPublica', 'espn.com': 'ESPN',
};
/** The publisher whose own site this address is, or ''. An unknown site is never guessed. */
export function publisherOfAddress(value: unknown): string {
  const known = verifiedPublisherFrom(value);
  if (known) return known;
  const host = hostnameFrom(value);
  return ADDRESS_NAMES[Object.keys(ADDRESS_NAMES).find((site) => host === site || host.endsWith(`.${site}`)) || ''] || '';
}

const TEXT_ALIASES: Readonly<Record<string, string>> = {
  cnet: 'CNET',
  'abc news': 'ABC News',
  'nyt': 'The New York Times',
  'new york times': 'The New York Times',
  'cbs news': 'CBS News',
  techradar: 'TechRadar',
  'deutsche welle': 'Deutsche Welle',
  'the guardian': 'The Guardian',
  'los angeles times': 'Los Angeles Times',
  'yahoo finance uk': 'Yahoo Finance UK',
  'yahoo finance singapore': 'Yahoo Finance Singapore',
  breakingthenews: 'Breaking The News',
  'breakingthenews.net': 'Breaking The News',
  'bbc world': 'BBC', 'bbc world news': 'BBC', 'bbc world service': 'BBC',
  'associated press': 'AP News', 'the associated press': 'AP News', ap: 'AP News',
  'al jazeera english': 'Al Jazeera', dw: 'Deutsche Welle', 'dw news': 'Deutsche Welle', wsj: 'The Wall Street Journal',
};

/** One publisher has one name (22 Dec 2026: a story counted "BBC News" and "BBC" as two of its nine publishers). A name that
 * differs from a known one only by "The", or by "News" at its end, is that one. A single word is never completed: "Times"
 * and "Post" are the names of many papers. */
const KNOWN_NAMES = new Map([...Object.values(VERIFIED_HOSTS), ...Object.values(ADDRESS_NAMES)].map((name) => [name.toLowerCase().replace(/^the /, ''), name]));
function knownName(name: string) {
  const plain = name.toLowerCase().replace(/^the /, '');
  return (plain.includes(' ') && KNOWN_NAMES.get(plain)) || (plain.endsWith(' news') && KNOWN_NAMES.get(plain.slice(0, -5))) || '';
}
/** The parts of a newsroom that have a feed of their own. On the publisher's own site such a feed is the publisher. */
const SECTIONS = new Set(['news', 'world', 'sport', 'sports', 'politics', 'business', 'finance', 'tech', 'technology', 'science', 'health', 'watch', 'top', 'stories', 'international']);
function onePublisher(name: string, ...addresses: unknown[]) {
  for (const address of addresses) {
    const known = PLATFORM.test(hostnameFrom(address)) ? '' : publisherOfAddress(address);
    if (!known) continue;
    const plain = (value: string) => value.toLowerCase().replace(/^the /, ''), brand = plain(known).replace(/ news$/, ''), own = plain(name);
    if (known === 'EWTN News' && own === 'ewtn global catholic television network') return known;
    if (own === brand || (own.startsWith(`${brand} `) && own.slice(brand.length + 1).split(' ').every((word) => SECTIONS.has(word)))) return known;
  }
  return name;
}

function cleanText(value: unknown) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function hostnameFrom(value: unknown) {
  const raw = cleanText(value);
  if (!raw) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function verifiedPublisherFrom(value: unknown) {
  const host = hostnameFrom(value);
  if (!host) return '';
  if (/^(?:cdn|images?|img|media|static|assets|i)\./i.test(host) || /\.(?:jpe?g|png|gif|webp|svg|avif)$/i.test(host)) return '';
  try {
    const pathname = new URL(/^https?:\/\//i.test(cleanText(value)) ? cleanText(value) : `https://${cleanText(value)}`).pathname;
    if (/\.(?:jpe?g|png|gif|webp|svg|avif)(?:$|\/)/i.test(pathname)) return '';
  } catch {
    return '';
  }
  for (const [registeredHost, name] of Object.entries(VERIFIED_HOSTS)) {
    if (host === registeredHost || host.endsWith(`.${registeredHost}`)) return name;
  }
  return '';
}

function isAggregator(input: NewsPublisherInput) {
  const provider = cleanText(input.provider).toLowerCase();
  const source = cleanText(input.source).toLowerCase();
  const sourceId = cleanText(input.sourceId).toLowerCase();
  return provider === 'google-news' || provider.startsWith('google-') || sourceId.startsWith('google-') || /^google news\b/.test(source) || source === 'google-news' || source.startsWith('google-');
}

function saneItemSource(value: unknown) {
  const raw = cleanText(value);
  if (!raw || raw.length > 120 || /^https?:\/\//i.test(raw)) return '';
  if (/^(?:google(?:\s+news)?(?:[-_\s].*)?|regional\s*feed|section\s*feed|unknown(?:\s+publisher)?|news)$/i.test(raw)) return '';
  if (/^(?:https?:\/\/)?(?:[^\s/]+\.)+[a-z]{2,}(?:[/:].*)?$/i.test(raw)) return '';
  if (/\b(?:cdn|cloudfront|akamai|googleusercontent|gstatic|googleapis|image|img|media)\b/i.test(raw)) return '';
  if (/^[\W_]+$/.test(raw)) return '';
  return raw;
}

function cleanItemSource(value: unknown) {
  const raw = cleanText(value);
  if (!raw || /^https?:\/\//i.test(raw)) return '';
  const normalized = raw.toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const aliasCandidate = normalized
    .replace(/^home[-\s:]+/i, '')
    .replace(/^news[-\s:]+/i, '')
    .replace(/^source[-\s:]+/i, '')
    .replace(/\s*[>:].*$/, '')
    .trim();
  const alias = TEXT_ALIASES[aliasCandidate] || TEXT_ALIASES[normalized];
  if (alias) return alias;
  const domainAlias = publisherOfAddress(aliasCandidate);
  if (domainAlias) return domainAlias;
  return knownName(aliasCandidate) || saneItemSource(raw);
}

/** A name from the feed registry is that feed's own name, so a brand written like a domain (Phys.org, Kun.uz,
 * Aktuality.sk) is kept. Item text stays untrusted and still goes through cleanItemSource. Before 25 Nov 2026 these
 * names were rejected as hostnames and 2,338 operator records from 150 registered feeds shared one "Unknown publisher". */
function registeredLabel(value: unknown) {
  const raw = cleanText(value);
  if (!raw || raw.length > 120 || /^https?:\/\//i.test(raw) || raw.includes('/')) return '';
  if (/^(?:google(?:\s*news)?(?:[-_\s].*)?|regional\s*feed|section\s*feed|unknown(?:\s+publisher)?|news)$/i.test(raw)) return '';
  if (/\b(?:cdn|cloudfront|akamai|googleusercontent|gstatic|googleapis)\b/i.test(raw) || /^[\W_]+$/.test(raw)) return '';
  return cleanItemSource(raw) || raw;
}

const isWebDiscovery = (input: NewsPublisherInput) => cleanText(input.provider).toLowerCase() === 'web-discovery'
  || cleanText(input.sourceId).toLowerCase().startsWith('web-discovery-');

/** A configured feed (not an aggregator and not a page found by web discovery) has a source id from the registry. */
const isRegisteredFeed = (input: NewsPublisherInput) => Boolean(cleanText(input.sourceId)) && !isAggregator(input) && !isWebDiscovery(input);

/** The page's own site, exactly as its address gives it (no brand guessed from it). */
function pageSite(value: unknown) {
  const host = hostnameFrom(value).replace(/^(?:www\d*|m)\./, '');
  if (!host || !host.includes('.') || /^(?:cdn|images?|img|media|static|assets|i)\./.test(host) || /(?:^|\.)google\.[a-z.]+$/.test(host)) return '';
  return host;
}

export function resolveNewsPublisher(input: NewsPublisherInput): NewsPublisherResult {
  const rawSourceLabel = String(input.source ?? '');
  const registeredName = registeredLabel(input.registeredName);
  const directRegistration = registeredName && input.registeredUrl && hostnameFrom(input.registeredUrl) !== 'news.google.com' && input.provider !== 'google-news';
  if ((directRegistration || !isAggregator(input)) && cleanText(input.sourceId) && registeredName) {
    return { displayName: onePublisher(registeredName, input.articleUrl, input.registeredUrl), resolution: 'registered-feed', rawSourceLabel };
  }

  if (isAggregator(input)) {
    const verified = verifiedPublisherFrom(input.articleUrl) || verifiedPublisherFrom(input.sourceUrl);
    if (verified) return { displayName: verified, resolution: 'verified-domain', rawSourceLabel };
    const itemSource = cleanItemSource(input.source);
    if (itemSource) return { displayName: itemSource, resolution: 'item-source', rawSourceLabel };
    return { displayName: UNKNOWN, resolution: 'unresolved', rawSourceLabel };
  }

  const verified = verifiedPublisherFrom(input.articleUrl) || verifiedPublisherFrom(input.sourceUrl);
  if (verified) return { displayName: verified, resolution: 'verified-domain', rawSourceLabel };
  const itemSource = cleanItemSource(input.source);
  if (itemSource) return { displayName: itemSource, resolution: 'item-source', rawSourceLabel };
  // Direct feeds carry their registry name as the item source; stored records may keep only that label.
  const feedName = isRegisteredFeed(input) ? registeredLabel(input.source) : '';
  if (feedName) return { displayName: feedName, resolution: 'registered-feed', rawSourceLabel };
  const known = publisherOfAddress(input.articleUrl) || publisherOfAddress(input.sourceUrl);
  if (known) return { displayName: known, resolution: 'verified-domain', rawSourceLabel };
  // A web page is cited by its site rather than merged into one unknown publisher.
  const site = isWebDiscovery(input) ? pageSite(input.articleUrl) || pageSite(input.sourceUrl) : '';
  if (site) return { displayName: site, resolution: 'page-domain', rawSourceLabel };
  return { displayName: UNKNOWN, resolution: 'unresolved', rawSourceLabel };
}

type StructuralArticle = NewsPublisherInput & {
  publisher?: string;
  publisherDisplayName?: unknown;
  publisherResolution?: unknown;
  link?: string;
  url?: string;
};

export function getArticlePublisherDisplayName(article: StructuralArticle): string {
  const metadataName = cleanItemSource(article.publisherDisplayName);
  const metadataResolution = cleanText(article.publisherResolution) as NewsPublisherResolution;
  if (metadataName && ['registered-feed', 'item-source', 'verified-domain'].includes(metadataResolution)) {
    return onePublisher(metadataName, article.articleUrl || article.link || article.url, article.registeredUrl);
  }
  return resolveNewsPublisher({
    source: cleanText(article.source || article.publisher),
    sourceId: article.sourceId,
    provider: article.provider,
    sourceUrl: article.sourceUrl,
    articleUrl: article.articleUrl || article.link || article.url,
    registeredName: article.registeredName,
    registeredUrl: article.registeredUrl,
  }).displayName;
}

/** The name to show for a report in any list: the publisher's one name, or, when no publisher is known, its label in words. */
export function shownPublisher(article: StructuralArticle): string {
  const source = publisherLabel(cleanText(article.source || article.publisher)) || '', name = getArticlePublisherDisplayName({ ...article, source });
  return name === UNKNOWN ? source : name;
}
