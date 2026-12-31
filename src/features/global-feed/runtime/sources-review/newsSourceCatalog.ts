import { biasWords, factualityLevel } from '../../../../shared/sourceRatingWords';
import {publisherBiasAssessment} from './newsSourceAssessments';
import {publisherOfAddress} from './newsPublisher';
export type NewsBiasRating =
  | 'far-left'
  | 'left'
  | 'lean-left'
  | 'center'
  | 'lean-right'
  | 'right'
  | 'far-right'
  | 'unknown';

export type NewsFactualityRating =
  | 'very-high'
  | 'high'
  | 'mostly-factual'
  | 'mixed'
  | 'low'
  | 'unknown';

export type SourceRatingBasis =
  | 'registered-source'
  | 'resolved-publisher'
  | 'unavailable';

export type NewsSourceProfile = {
  bias: NewsBiasRating;
  factuality: NewsFactualityRating;
  owner: string;
  ownership: string;
  country: string;
  notes?: string;
};

export type SourceRatingStatus = 'rated' | 'unrated';

export type ArticleSourceRatings = {
  profile: NewsSourceProfile;
  basis: SourceRatingBasis;
  status: SourceRatingStatus;
  scope: 'source';
  confidence: number;
};

export const makeNewsSourceProfile = (
  bias: NewsBiasRating,
  factuality: NewsFactualityRating,
  owner: string,
  ownership: string,
  country: string,
  notes?: string,
): NewsSourceProfile => ({ bias, factuality, owner, ownership, country, notes });

export const UNAVAILABLE_NEWS_SOURCE_PROFILE = makeNewsSourceProfile(
  'unknown',
  'unknown',
  'Unknown',
  'unknown',
  'Unknown',
  'No local publisher catalog entry. Source-level ratings stay unrated rather than guessed.',
);

const p = makeNewsSourceProfile;

export function normalizeNewsSourceKey(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// Local operational publisher catalog. These are source-level comparison
// labels, not licensed third-party scores and not article-level fact-checks.
const NEWS_SOURCE_PROFILES: Record<string, NewsSourceProfile> = Object.fromEntries(
  Object.entries({
    'google-news': p('unknown', 'unknown', 'Alphabet', 'public company / news aggregator', 'US', 'Aggregator; article-level publisher should be preferred when available.'),
    'bbc-news': p('center', 'high', 'BBC Board / UK public charter', 'public broadcaster', 'UK'),
    'bbc-world': p('center', 'high', 'BBC Board / UK public charter', 'public broadcaster', 'UK'),
    bbc: p('center', 'high', 'BBC Board / UK public charter', 'public broadcaster', 'UK'),
    'the-new-york-times': p('lean-left', 'high', 'The New York Times Company', 'public company / Sulzberger family control', 'US'),
    'new-york-times': p('lean-left', 'high', 'The New York Times Company', 'public company / Sulzberger family control', 'US'),
    nyt: p('lean-left', 'high', 'The New York Times Company', 'public company / Sulzberger family control', 'US'),
    'nyt-world': p('lean-left', 'high', 'The New York Times Company', 'public company / Sulzberger family control', 'US'),
    'al-jazeera': p('lean-left', 'mixed', 'Al Jazeera Media Network / Qatar', 'state-funded media network', 'Qatar'),
    aljazeera: p('lean-left', 'mixed', 'Al Jazeera Media Network / Qatar', 'state-funded media network', 'Qatar'),
    npr: p('lean-left', 'high', 'National Public Radio', 'nonprofit public media', 'US'),
    'npr-world': p('lean-left', 'high', 'National Public Radio', 'nonprofit public media', 'US'),
    'npr-politics': p('lean-left', 'high', 'National Public Radio', 'nonprofit public media', 'US'),
    guardian: p('left', 'mostly-factual', 'Scott Trust Limited', 'trust-owned media', 'UK'),
    'the-guardian': p('left', 'mostly-factual', 'Scott Trust Limited', 'trust-owned media', 'UK'),
    'guardian-world': p('left', 'mostly-factual', 'Scott Trust Limited', 'trust-owned media', 'UK'),
    'los-angeles-times': p('lean-left', 'high', 'Nant Capital / Patrick Soon-Shiong', 'private ownership', 'US'),
    'latimes-world': p('lean-left', 'high', 'Nant Capital / Patrick Soon-Shiong', 'private ownership', 'US'),
    'the-independent': p('left', 'mixed', 'Independent Digital News and Media', 'private ownership', 'UK'),
    independent: p('left', 'mixed', 'Independent Digital News and Media', 'private ownership', 'UK'),
    'independent-world': p('left', 'mixed', 'Independent Digital News and Media', 'private ownership', 'UK'),
    'sydney-morning-herald': p('lean-left', 'high', 'Nine Entertainment', 'public company', 'Australia'),
    'smh-world': p('lean-left', 'high', 'Nine Entertainment', 'public company', 'Australia'),
    'south-china-morning-post': p('center', 'mixed', 'Alibaba Group', 'public company', 'Hong Kong'),
    'scmp-world': p('center', 'mixed', 'Alibaba Group', 'public company', 'Hong Kong'),
    'pbs-newshour': p('center', 'high', 'WETA / PBS', 'public media nonprofit', 'US'),
    'pbs-headlines': p('center', 'high', 'WETA / PBS', 'public media nonprofit', 'US'),
    pbs: p('center', 'high', 'WETA / PBS', 'public media nonprofit', 'US'),
    'abc-news': p('lean-left', 'mostly-factual', 'The Walt Disney Company', 'public company', 'US'),
    'abc-top': p('lean-left', 'mostly-factual', 'The Walt Disney Company', 'public company', 'US'),
    'cbs-news': p('lean-left', 'mostly-factual', 'Paramount Global', 'public company', 'US'),
    'cbs-latest': p('lean-left', 'mostly-factual', 'Paramount Global', 'public company', 'US'),
    'nbc-news': p('lean-left', 'mostly-factual', 'Comcast / NBCUniversal', 'public company', 'US'),
    propublica: p('left', 'high', 'ProPublica', 'nonprofit investigative newsroom', 'US'),
    'the-hill': p('center', 'mostly-factual', 'Nexstar Media Group', 'public company', 'US'),
    'national-review': p('right', 'mostly-factual', 'National Review Institute / National Review Inc.', 'nonprofit / private media', 'US'),
    'mother-jones': p('left', 'mostly-factual', 'Foundation for National Progress', 'nonprofit media', 'US'),
    vox: p('left', 'mostly-factual', 'Vox Media', 'private media company', 'US'),
    reason: p('lean-right', 'mostly-factual', 'Reason Foundation', 'nonprofit media', 'US'),
    'fox-news': p('right', 'mixed', 'Fox Corporation', 'public company / Murdoch family control', 'US'),
    'fox-latest': p('right', 'mixed', 'Fox Corporation', 'public company / Murdoch family control', 'US'),
    'new-york-post': p('right', 'mixed', 'News Corp', 'public company / Murdoch family control', 'US'),
    'nypost-news': p('right', 'mixed', 'News Corp', 'public company / Murdoch family control', 'US'),
    'washington-examiner': p('right', 'mixed', 'MediaDC', 'private media company', 'US'),
    'wash-examiner': p('right', 'mixed', 'MediaDC', 'private media company', 'US'),
    'washington-post': p('lean-left', 'mostly-factual', 'Nash Holdings / Jeff Bezos', 'private ownership', 'US'),
    opensecrets: p('center', 'high', 'OpenSecrets / OpenSecrets.org', 'nonprofit campaign-finance transparency', 'US', 'Money-in-politics and lobbying data; use with official API key when available.'),
    'open-secrets-watch': p('center', 'high', 'OpenSecrets / OpenSecrets.org', 'nonprofit campaign-finance transparency', 'US'),
    'open-secrets-finance-watch': p('center', 'high', 'OpenSecrets / OpenSecrets.org', 'nonprofit campaign-finance transparency', 'US'),
    dw: p('center', 'high', 'Deutsche Welle / German federal government', 'public broadcaster', 'Germany'),
    'dw-all': p('center', 'high', 'Deutsche Welle / German federal government', 'public broadcaster', 'Germany'),
    'deutsche-welle': p('center', 'high', 'Deutsche Welle / German federal government', 'public broadcaster', 'Germany'),
    'france-24': p('center', 'high', 'France Medias Monde / French state', 'public broadcaster', 'France'),
    france24: p('center', 'high', 'France Medias Monde / French state', 'public broadcaster', 'France'),
    techcrunch: p('center', 'mostly-factual', 'Yahoo Inc.', 'private media company', 'US'),
    'the-verge': p('lean-left', 'mostly-factual', 'Vox Media', 'private media company', 'US'),
    wired: p('lean-left', 'mostly-factual', 'Conde Nast / Advance Publications', 'private media company', 'US'),
    'ars-technica': p('center', 'high', 'Conde Nast / Advance Publications', 'private media company', 'US'),
    engadget: p('center', 'mostly-factual', 'Yahoo Inc.', 'private media company', 'US'),
    cnet: p('center', 'mixed', 'Red Ventures', 'private media company', 'US'),
    techradar: p('center', 'mostly-factual', 'Future plc', 'public company', 'UK'),
    venturebeat: p('center', 'mostly-factual', 'VentureBeat', 'private media company', 'US'),
    zdnet: p('center', 'mostly-factual', 'Ziff Davis', 'public company', 'US'),
    cnbc: p('center', 'mostly-factual', 'Comcast / NBCUniversal', 'public company', 'US'),
    'wall-street-journal': p('lean-right', 'high', 'News Corp', 'public company / Murdoch family control', 'US'),
    wsj: p('lean-right', 'high', 'News Corp', 'public company / Murdoch family control', 'US'),
    marketwatch: p('center', 'mostly-factual', 'News Corp', 'public company / Murdoch family control', 'US'),
    'financial-times': p('center', 'high', 'Nikkei Inc.', 'private media company', 'UK'),
    'the-economist': p('center', 'high', 'The Economist Group', 'private media company', 'UK'),
    bloomberg: p('center', 'high', 'Bloomberg L.P.', 'private financial media', 'US'),
    coindesk: p('center', 'mostly-factual', 'Bullish', 'private crypto/media company', 'US'),
    cointelegraph: p('center', 'mixed', 'Cointelegraph', 'private crypto/media company', 'Global'),
    'yahoo-finance': p('center', 'mostly-factual', 'Yahoo Inc.', 'private media/search company', 'US'),
    'krebs-on-security': p('center', 'high', 'Brian Krebs', 'independent journalist', 'US'),
    krebs: p('center', 'high', 'Brian Krebs', 'independent journalist', 'US'),
    'the-hacker-news': p('center', 'mostly-factual', 'The Hacker News', 'private media company', 'Global'),
    'dark-reading': p('center', 'mostly-factual', 'Informa TechTarget', 'public/private media group', 'US'),
    bleepingcomputer: p('center', 'high', 'BleepingComputer', 'private media company', 'US'),
    securityweek: p('center', 'mostly-factual', 'SecurityWeek', 'private media company', 'US'),
    'infosecurity-magazine': p('center', 'mostly-factual', 'Reed Exhibitions / RX', 'private events/media company', 'UK'),
    cybernews: p('center', 'mixed', 'Cybernews', 'private media company', 'Lithuania'),
    'schneier-on-security': p('center', 'high', 'Bruce Schneier', 'independent expert', 'US'),
    'help-net-security': p('center', 'mostly-factual', 'Help Net Security', 'private media company', 'Global'),
    reuters: p('center', 'high', 'Thomson Reuters', 'public company', 'Canada'),
    'ap-news': p('center', 'high', 'Associated Press', 'nonprofit cooperative', 'US'),
    'associated-press': p('center', 'high', 'Associated Press', 'nonprofit cooperative', 'US'),
    'middle-east-eye': p('lean-left', 'mixed', 'Middle East Eye', 'private media company', 'UK'),
    gothamist: p('unknown', 'unknown', 'New York Public Radio / Gothamist', 'nonprofit public media', 'US', 'Local publisher is catalogued. Political skew and source quality stay unrated until an evidenced catalog rating exists.'),
    kqed: p('unknown', 'unknown', 'KQED Inc.', 'nonprofit public media', 'US', 'Local publisher is catalogued. Political skew and source quality stay unrated until an evidenced catalog rating exists.'),
    'kqed-news': p('unknown', 'unknown', 'KQED Inc.', 'nonprofit public media', 'US', 'Local publisher is catalogued. Political skew and source quality stay unrated until an evidenced catalog rating exists.'),
    'hawaii-public-radio': p('unknown', 'unknown', 'Hawaii Public Radio', 'nonprofit public media', 'US', 'Local publisher is catalogued. Political skew and source quality stay unrated until an evidenced catalog rating exists.'),
    hawaiipublicradio: p('unknown', 'unknown', 'Hawaii Public Radio', 'nonprofit public media', 'US', 'Local publisher is catalogued. Political skew and source quality stay unrated until an evidenced catalog rating exists.'),
    hpr: p('unknown', 'unknown', 'Hawaii Public Radio', 'nonprofit public media', 'US', 'Local publisher is catalogued. Political skew and source quality stay unrated until an evidenced catalog rating exists.'),
  }).map(([key, value]) => [normalizeNewsSourceKey(key), value]),
);

export function isRatedBias(value: unknown): value is Exclude<NewsBiasRating, 'unknown'> {
  return value === 'far-left' || value === 'left' || value === 'lean-left' || value === 'center'
    || value === 'lean-right' || value === 'right' || value === 'far-right';
}

export function isRatedFactuality(value: unknown): value is Exclude<NewsFactualityRating, 'unknown'> {
  return value === 'very-high' || value === 'high' || value === 'mostly-factual' || value === 'mixed' || value === 'low';
}

export function sourceProfileIsRated(profile: Pick<NewsSourceProfile, 'bias' | 'factuality'>): boolean {
  return isRatedBias(profile.bias) || isRatedFactuality(profile.factuality);
}

const withOrWithoutThe = (value: unknown): string[] => {
  const name = String(value ?? '').trim(), rest = name.replace(/^the\s+/i, '');
  return /\S\s+\S/.test(rest) ? [rest === name ? `The ${name}` : rest] : [];
};

export function lookupNewsSourceProfile(candidates: readonly unknown[]): NewsSourceProfile | undefined {
  // A record can carry its publisher as a web address: the site's own name is looked up too (F-469).
  const named = candidates.flatMap((value) => { const name = /\.[a-z]{2}/i.test(String(value ?? '')) ? publisherOfAddress(value) : ''; return name ? [value, name] : [value]; });
  // "Seattle Times" is The Seattle Times. A name of one word is not changed: Sun, Nation or Week can be another paper.
  for (const candidate of [...named, ...named.flatMap(withOrWithoutThe)]) {
    const key = normalizeNewsSourceKey(candidate);
    if (!key) continue;
    const profile = NEWS_SOURCE_PROFILES[key];
    const assessment=publisherBiasAssessment([candidate]);
    // Named assessors' published ratings outrank the older unattributed profile values (17 Dec 2026). Factual reporting
    // comes only from an assessor that rates it; otherwise the profile's value stays, and the notes say whose each is.
    if(assessment){const base=profile||UNAVAILABLE_NEWS_SOURCE_PROFILE,factual=assessment.ratings.find(rating=>rating.factuality);
      return {...base,bias:assessment.bias!=='unknown'?assessment.bias:base.bias,...(factual?.factuality?{factuality:factual.factuality}:{}),
        notes:`Political orientation: ${assessment.assessor}, checked ${assessment.checkedAt}${assessment.confidence&&assessment.confidence!=='Not stated'?`; ${assessment.confidence.toLowerCase()} confidence`:''}.${factual?` Factual reporting: ${factual.assessor} (${factual.factualLabel}).`:' Factuality is separately assessed.'}${assessment.disagree?' Assessors disagree; see the publisher assessment.':''} ${assessment.scope}`};}
    if (profile) return profile;
  }
  return undefined;
}

function isAggregatorInput(input: { provider?: string; sourceId?: string; source?: string }) {
  const provider = String(input.provider || '').toLowerCase();
  const sourceId = String(input.sourceId || '').toLowerCase();
  const source = String(input.source || '').toLowerCase();
  return provider === 'google-news' || provider.startsWith('google-') || sourceId.startsWith('google-')
    || /^google news\b/.test(source) || source === 'google-news' || source.startsWith('google-');
}

export function resolveArticleSourceRatings(input: {
  sourceId?: string;
  source?: string;
  provider?: string;
  publisherDisplayName?: string;
  publisherResolution?: string;
}): ArticleSourceRatings {
  const aggregator = isAggregatorInput(input);
  const registered = aggregator
    ? undefined
    : lookupNewsSourceProfile([input.sourceId, input.source, String(input.source || '').replace(/\s+news$/i, '')]);
  if (registered && sourceProfileIsRated(registered)) {
    return { profile: registered, basis: 'registered-source', status: 'rated', scope: 'source', confidence: 0.92 };
  }

  const publisherName = String(input.publisherDisplayName || '').trim();
  const resolution = String(input.publisherResolution || '');
  const publisherUsable = publisherName
    && publisherName.toLowerCase() !== 'unknown publisher'
    && ['registered-feed', 'item-source', 'verified-domain'].includes(resolution);
  const publisher = publisherUsable
    ? lookupNewsSourceProfile([publisherName, publisherName.replace(/\s+news$/i, '')])
    : undefined;
  if (publisher && sourceProfileIsRated(publisher)) {
    return { profile: publisher, basis: 'resolved-publisher', status: 'rated', scope: 'source', confidence: 0.86 };
  }

  if (registered) {
    return { profile: registered, basis: 'registered-source', status: 'unrated', scope: 'source', confidence: 0 };
  }

  if (publisher) {
    return { profile: publisher, basis: 'resolved-publisher', status: 'unrated', scope: 'source', confidence: 0 };
  }

  return {
    profile: UNAVAILABLE_NEWS_SOURCE_PROFILE,
    basis: 'unavailable',
    status: 'unrated',
    scope: 'source',
    confidence: 0,
  };
}

export function articleSourceRatingsFromStored(input: {
  biasRating?: string | null;
  factualityRating?: string | null;
  sourceRatingBasis?: string | null;
  sourceRatingStatus?: string | null;
  sourceRatingConfidence?: number | null;
  owner?: string | null;
  ownership?: string | null;
  country?: string | null;
  notes?: string | null;
}): ArticleSourceRatings {
  const profile = makeNewsSourceProfile(
    isRatedBias(input.biasRating) ? input.biasRating : 'unknown',
    isRatedFactuality(input.factualityRating) ? input.factualityRating : 'unknown',
    String(input.owner || 'Unknown'),
    String(input.ownership || 'unknown'),
    String(input.country || 'Unknown'),
    input.notes || undefined,
  );
  const rated = sourceProfileIsRated(profile);
  const storedBasis = input.sourceRatingBasis;
  const basis: SourceRatingBasis = storedBasis === 'registered-source' || storedBasis === 'resolved-publisher' || storedBasis === 'unavailable'
    ? storedBasis
    : 'unavailable';
  return {
    profile,
    basis: rated ? basis : (basis === 'registered-source' || basis === 'resolved-publisher' ? basis : 'unavailable'),
    status: rated ? 'rated' : 'unrated',
    scope: 'source',
    confidence: rated && Number.isFinite(Number(input.sourceRatingConfidence)) ? Number(input.sourceRatingConfidence) : 0,
  };
}

/** What a rating on a card means, for its hint: whose rating it is and where it comes from. */
export function sourceRatingTitle(kind: 'bias' | 'factuality', ratings: Pick<ArticleSourceRatings, 'profile' | 'basis' | 'status'>): string {
  const what = kind === 'bias' ? 'political orientation' : 'factuality', words = kind === 'bias' ? biasWords(ratings.profile.bias) : factualityLevel(ratings.profile.factuality);
  if (ratings.basis === 'unavailable') return `The publisher's ${what} is unrated: it is not in the app's source catalogue.`;
  if (ratings.status === 'unrated' || !words) return `The publisher's ${what} is unrated in the app's source catalogue.`;
  return `The publisher's ${what} in the app's source catalogue: ${words}. It describes the publisher, not this article.`;
}
