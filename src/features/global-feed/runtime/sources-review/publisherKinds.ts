import {factualityLevel} from '../../../../shared/sourceRatingWords';
import type {Article} from '../../../../store/useNewsStore';
import {articleSourceRatingsFromStored, lookupNewsSourceProfile} from './newsSourceCatalog';

/** A publisher's rated factuality and its ownership in a few plain kinds, from the source catalogue (16 Dec 2026; moved
 * here on 18 Dec so the feed's read history can keep them without loading Coverage Lens). Ratings and ownership describe
 * a publisher overall; a publisher without a record counts as not assessed, never as a guess. */
export const FACTUALITY_KINDS = ['very-high', 'high', 'mostly-factual', 'mixed', 'low', 'unknown'] as const;
export const FACTUALITY_NAMES: Record<(typeof FACTUALITY_KINDS)[number], string> = {
  'very-high': factualityLevel('very-high'), high: factualityLevel('high'), 'mostly-factual': factualityLevel('mostly-factual'), mixed: factualityLevel('mixed'), low: factualityLevel('low'), unknown: 'Not assessed',
};
export const OWNERSHIP_KINDS = ['public-company', 'private', 'nonprofit', 'public-broadcaster', 'state-funded', 'unknown'] as const;
export const OWNERSHIP_NAMES: Record<(typeof OWNERSHIP_KINDS)[number], string> = {
  'public-company': 'Public company', private: 'Private owner', nonprofit: 'Nonprofit or trust', 'public-broadcaster': 'Public broadcaster',
  'state-funded': 'State-funded', unknown: 'Not recorded',
};

export type Rated = Pick<Article, 'source'> & Partial<Article>;
const profileOf = (article: Rated) => articleSourceRatingsFromStored(article as Parameters<typeof articleSourceRatingsFromStored>[0]).profile;

export type FactualityKind = (typeof FACTUALITY_KINDS)[number];
export type OwnershipKind = (typeof OWNERSHIP_KINDS)[number];

const factualityOf = (value: unknown): FactualityKind => (FACTUALITY_KINDS as readonly string[]).includes(String(value)) ? value as FactualityKind : 'unknown';

/** The catalog's ownership text, in a few plain kinds ("public company / family control" is a public company). */
function ownershipOf(text: unknown): OwnershipKind {
  const value = String(text || '').toLowerCase();
  if (!value || value === 'unknown') return 'unknown';
  if (value.startsWith('public company')) return 'public-company';
  if (/state-funded|state media|government/.test(value)) return 'state-funded';
  if (value.includes('public broadcaster')) return 'public-broadcaster';
  if (/nonprofit|non-profit|trust/.test(value)) return 'nonprofit';
  if (value.includes('private')) return 'private';
  return 'unknown';
}

export function factualityKind(article: Rated): FactualityKind {
  return factualityOf(profileOf(article).factuality);
}

export function ownershipKind(article: Rated): OwnershipKind {
  const stored = profileOf(article).ownership;
  return ownershipOf(stored && stored !== 'unknown' ? stored : article.sourceProfile?.ownership);
}

/** The same kinds for a publisher known only by its readable name (the catalogue's name lookup). */
export function publisherKindsByName(name: string): {factuality: FactualityKind; ownership: OwnershipKind} {
  const profile = lookupNewsSourceProfile([name]);
  return {factuality: factualityOf(profile?.factuality), ownership: ownershipOf(profile?.ownership)};
}
