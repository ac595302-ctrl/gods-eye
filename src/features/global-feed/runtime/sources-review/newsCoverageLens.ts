import type { Article, ArticleBiasRating, ArticleFactualityRating } from '../../../../store/useNewsStore';
import { plainestReport } from '../../../../shared/storyLead';
import { resolveNewsPublisher } from './newsPublisher';
import {
  isRatedBias,
  isRatedFactuality,
  resolveArticleSourceRatings,
  sourceProfileIsRated,
  articleSourceRatingsFromStored,
} from './newsSourceCatalog';

export type CoverageBucket = 'left' | 'center' | 'right' | 'unknown';

export type CoverageCluster = {
  id: string;
  leadTitle: string;
  summary: string;
  articleIds: string[];
  sourceCount: number;
  coverage: Record<CoverageBucket, number>;
  blindSpot: 'left-blind' | 'right-blind' | 'none';
  sourceDiversity: number;
  framing: Record<'left' | 'center' | 'right', string>;
  ownership: { owner: string; count: number; sources: string[] }[];
  keyTerms?: string[];
};

export type NewsRouterLayer = {
  sourceMix: Record<CoverageBucket, number>;
  factualityMix: Record<string, number>;
  clusters: CoverageCluster[];
  blindSpots: CoverageCluster[];
  ownershipInsights: { owner: string; count: number; sources: string[] }[];
  generatedAt: string;
  engine?: 'server' | 'local';
  method?: string;
  methodology?: {
    biasSource: string;
    factualitySource: string;
    ownershipSource: string;
    clustering: string;
    blindSpotRule: string;
    confidence: number;
    diagnostics: string[];
  };
};

type SourceProfile = NonNullable<Article['sourceProfile']>;

const articlePublisherInput = (article: Article) => {
  if (article.publisherDisplayName && article.publisherResolution) {
    return {
      publisherDisplayName: article.publisherDisplayName,
      publisherResolution: article.publisherResolution,
    };
  }
  const resolved = resolveNewsPublisher({
    source: article.source,
    sourceId: article.sourceId,
    provider: article.provider,
    sourceUrl: article.sourceUrl,
    articleUrl: article.link || article.url,
  });
  return {
    publisherDisplayName: resolved.displayName,
    publisherResolution: resolved.resolution,
  };
};

export const inferArticleSourceProfile = (article: Article): SourceProfile => {
  if (article.canonicalRevisionId) return articleSourceRatingsFromStored(article).profile;
  if (article.sourceProfile && sourceProfileIsRated(article.sourceProfile)) return article.sourceProfile;
  const publisher = articlePublisherInput(article);
  return resolveArticleSourceRatings({
    sourceId: article.sourceId,
    source: article.source,
    provider: article.provider,
    publisherDisplayName: publisher.publisherDisplayName,
    publisherResolution: publisher.publisherResolution,
  }).profile;
};

export const enrichArticleForCoverage = (article: Article): Article => {
  if (article.canonicalRevisionId) {
    // A retained revision owns its historical source assessment. Filling
    // missing labels from today's catalog would silently rewrite that record.
    const stored=articleSourceRatingsFromStored(article);
    return {...article,sourceProfile:stored.profile,biasRating:stored.profile.bias,
      factualityRating:stored.profile.factuality,sourceRatingBasis:stored.basis,
      sourceRatingStatus:stored.status,sourceRatingScope:stored.scope,
      sourceRatingConfidence:stored.confidence,owner:stored.profile.owner,
      ownership:stored.profile.ownership};
  }
  const publisher = articlePublisherInput(article);
  const ratings = resolveArticleSourceRatings({
    sourceId: article.sourceId,
    source: article.source,
    provider: article.provider,
    publisherDisplayName: publisher.publisherDisplayName,
    publisherResolution: publisher.publisherResolution,
  });
  const profile = (article.sourceProfile && sourceProfileIsRated(article.sourceProfile))
    ? article.sourceProfile
    : ratings.profile;
  const rated = sourceProfileIsRated(profile);
  return {
    ...article,
    publisherDisplayName: article.publisherDisplayName || publisher.publisherDisplayName,
    publisherResolution: article.publisherResolution || publisher.publisherResolution,
    sourceProfile: profile,
    biasRating: isRatedBias(article.biasRating) ? article.biasRating : profile.bias,
    factualityRating: isRatedFactuality(article.factualityRating) ? article.factualityRating : profile.factuality,
    sourceRatingBasis: rated ? (article.sourceRatingBasis || ratings.basis) : ratings.basis,
    sourceRatingStatus: rated ? 'rated' : 'unrated',
    sourceRatingScope: 'source',
    sourceRatingConfidence: rated ? (article.sourceRatingConfidence ?? ratings.confidence) : 0,
    owner: article.owner && article.owner !== 'Unknown' ? article.owner : profile.owner,
    ownership: article.ownership && article.ownership !== 'unknown' ? article.ownership : profile.ownership,
  };
};

const STOPWORDS = new Set([
  'about',
  'after',
  'against',
  'also',
  'amid',
  'among',
  'another',
  'before',
  'being',
  'between',
  'could',
  'from',
  'have',
  'into',
  'more',
  'near',
  'news',
  'over',
  'says',
  'said',
  'than',
  'that',
  'their',
  'there',
  'this',
  'through',
  'under',
  'while',
  'with',
  'would',
  'will',
  'the',
  'and',
  'for',
  'are',
  'but',
  'not',
  'you',
  'your',
  'has',
  'had',
  'was',
  'were',
  'his',
  'her',
  'its',
  'our',
  'they',
]);

const stableId = (...parts: string[]) => {
  let hash = 2166136261;
  const input = parts.join('|');
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `story-${(hash >>> 0).toString(36)}`;
};

export const coverageBucket = (bias?: ArticleBiasRating): CoverageBucket => {
  if (bias === 'far-left' || bias === 'left' || bias === 'lean-left') return 'left';
  if (bias === 'center') return 'center';
  if (bias === 'lean-right' || bias === 'right' || bias === 'far-right') return 'right';
  return 'unknown';
};

const parseDate = (article: Article) => {
  const value = new Date(article.pubDate || '').getTime();
  return Number.isFinite(value) ? value : 0;
};

const textTokens = (value: string) => {
  const counts = new Map<string, number>();
  value
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .split(/[^\p{L}\p{N}$.-]+/u)
    .map((token) => token.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((token) => token.length > 2 && !STOPWORDS.has(token) && !/^\p{N}+$/u.test(token))
    .forEach((token) => counts.set(token, (counts.get(token) || 0) + 1));

  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || right[0].length - left[0].length || left[0].localeCompare(right[0]))
    .map(([token]) => token)
    .slice(0, 34);
};

const articleTitleTokens = (article: Article) => {
  const sourceTokens = new Set(textTokens(article.source || ''));
  return textTokens(article.title || '').filter((token) => !sourceTokens.has(token)).slice(0, 18);
};
const articleTokens = (article: Article) =>
  textTokens(`${article.title || ''} ${(article.contentSnippet || '').slice(0, 360)} ${(article.tags || []).join(' ')}`);

const tokenJaccard = (left: Set<string>, right: Set<string>) => {
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  left.forEach((token) => {
    if (right.has(token)) overlap += 1;
  });
  return overlap / (left.size + right.size - overlap);
};

const normalizedHeadline = (article: Article) => (article.title || '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();

/** Tokens are read once per report (16 Dec 2026): the score below used to tokenise both reports on every comparison. */
type PreparedArticle = {
  article: Article; title: Set<string>; body: Set<string>; headline: string;
  /** Rare-word profile: headline words count twice, summary words once; weights are set once the pool is known. */
  terms: Map<string, number>; titleTerms: Set<string>; weights: Map<string, number>; norm: number;
};
const TERM_STOPWORDS = new Set(('the and for with from that this have has was were are will after into over about amid says said new more than '
  + 'what when how why who its their they his her not but out off can could would should may also been being which while where just one two '
  + 'all any our your you before under against between during live updates update watch video news report analysis opinion').split(' '));
const storyTerms = (value: string) => value.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u)
  .map(word => word.replace(/(?<=\p{L}{4})s$/u, ''))
  .filter(word => word.length > 2 && !TERM_STOPWORDS.has(word) && !/^\p{N}+$/u.test(word));
const prepareArticle = (article: Article): PreparedArticle => {
  const terms = new Map<string, number>(), titleTerms = new Set(storyTerms(article.title || ''));
  for (const term of titleTerms) terms.set(term, 2);
  for (const term of storyTerms((article.contentSnippet || '').slice(0, 400))) terms.set(term, Math.min(3, (terms.get(term) || 0) + 1));
  return { article, title: new Set(articleTitleTokens(article)), body: new Set(articleTokens(article)), headline: normalizedHeadline(article),
    terms, titleTerms, weights: new Map(), norm: 1 };
};

const preparedSimilarity = (left: PreparedArticle, right: PreparedArticle) => {
  if (left.headline === right.headline && left.headline.length > 8) return 1;
  const titleScore = tokenJaccard(left.title, right.title);
  const bodyScore = tokenJaccard(left.body, right.body);
  const sameServerCluster = Boolean(
    left.article.coverageClusterId &&
    right.article.coverageClusterId &&
    left.article.coverageClusterId === right.article.coverageClusterId
  );
  let score = titleScore * 0.78 + bodyScore * 0.22;
  if (sameServerCluster && titleScore >= 0.14) {
    score = Math.max(score, 0.58);
  }
  if (left.article.source && right.article.source && left.article.source === right.article.source) score -= 0.05;
  return score;
};

/** Cosine of the rare-word profiles; 0 unless the headlines share two or more words, so one common name cannot join. */
const rareWordSimilarity = (left: PreparedArticle, right: PreparedArticle) => {
  let shared = 0;
  for (const term of left.titleTerms) if (right.titleTerms.has(term) && ++shared >= 2) break;
  if (shared < 2) return 0;
  const [small, large] = left.weights.size <= right.weights.size ? [left, right] : [right, left];
  let dot = 0;
  for (const [term, weight] of small.weights) { const other = large.weights.get(term); if (other) dot += weight * other; }
  return dot / (left.norm * right.norm);
};

/** A report joins the best-scoring story at or above this score (title overlap 0.78, wording 0.22). */
const STORY_JOIN_SCORE = 0.26;
/** Rare-word joins (16 Dec 2026), measured on 1,031 retained reports: pairs at 0.36 or more were the same story with
 * few exceptions; below it, stories that only share common names (a summit, a leader) began to join. The lead check
 * stops a chain of near neighbours from pulling a different story into a group. */
const RARE_WORD_JOIN = 0.36;
const RARE_WORD_LEAD = 0.25;

/**
 * Greedy story grouping, newest report first. A report joins a story by headline overlap (as before) or by its rare
 * words: words that few reports in the pool use (a person, a company, a place) count for more than common ones, so
 * the same event told in different words by different publishers still groups (16 Dec 2026: most stories showed one
 * publisher). Each report is compared only with stories that share a headline word or the exact headline: both scores
 * need one, so the work grows with overlap, not with the square of the pool.
 */
export const groupCoverageStories = <T extends Article>(articles: T[]): T[][] => {
  const prepared = articles.map(prepareArticle);
  const frequency = new Map<string, number>();
  for (const item of prepared) for (const term of item.terms.keys()) frequency.set(term, (frequency.get(term) || 0) + 1);
  for (const item of prepared) {
    let sum = 0;
    for (const [term, count] of item.terms) {
      const weight = count * Math.log((prepared.length + 1) / ((frequency.get(term) || 0) + 1));
      if (weight > 0) { item.weights.set(term, weight); sum += weight * weight; }
    }
    item.norm = Math.sqrt(sum) || 1;
  }
  const groups: PreparedArticle[][] = [];
  const byTerm = new Map<string, number[]>(), byHeadline = new Map<string, number>();
  const indexTerms = (item: PreparedArticle) => [...item.title, ...[...item.titleTerms].map(term => '\u0001' + term)];
  for (const item of prepared) {
    const keys = indexTerms(item), candidates = new Set<number>();
    for (const key of keys) for (const index of byTerm.get(key) || []) candidates.add(index);
    const sameHeadline = item.headline.length > 8 ? byHeadline.get(item.headline) : undefined;
    if (sameHeadline !== undefined) candidates.add(sameHeadline);
    let best = -1, bestScore = 0;
    for (const index of [...candidates].sort((left, right) => left - right)) {
      const members = groups[index];
      let top = 0, rareTop = 0;
      for (const member of members) {
        top = Math.max(top, preparedSimilarity(item, member));
        rareTop = Math.max(rareTop, rareWordSimilarity(item, member));
      }
      let score = top * 0.72 + preparedSimilarity(item, members[0]) * 0.28;
      if (rareTop >= RARE_WORD_JOIN && score < STORY_JOIN_SCORE) {
        const lead = members.length === 1 ? rareTop : rareWordSimilarity(item, members[0]);
        if (lead >= RARE_WORD_LEAD) score = STORY_JOIN_SCORE + 0.2 * (rareTop * 0.72 + lead * 0.28);
      }
      if (score > bestScore) { bestScore = score; best = index; }
    }
    const index = best >= 0 && bestScore >= STORY_JOIN_SCORE ? best : groups.length;
    if (index === groups.length) groups.push([]);
    groups[index].push(item);
    for (const key of keys) {
      const list = byTerm.get(key);
      if (!list) byTerm.set(key, [index]);
      else if (!list.includes(index)) list.push(index);
    }
    if (item.headline.length > 8 && !byHeadline.has(item.headline)) byHeadline.set(item.headline, index);
  }
  return groups.map(group => group.map(member => member.article as T));
};

const summarizeOwnership = (articles: Article[]) => {
  const groups = new Map<string, { owner: string; count: number; sources: Set<string> }>();
  articles.forEach((article) => {
    const owner = article.owner || article.sourceProfile?.owner || article.ownership || 'Unknown';
    const current = groups.get(owner) || { owner, count: 0, sources: new Set<string>() };
    current.count += 1;
    current.sources.add(article.source || 'Unknown');
    groups.set(owner, current);
  });
  return [...groups.values()]
    .map((group) => ({ owner: group.owner, count: group.count, sources: [...group.sources].slice(0, 8) }))
    .sort((left, right) => right.count - left.count || left.owner.localeCompare(right.owner));
};

const clusterFrame = (articles: Article[], bucket: 'left' | 'center' | 'right') => {
  const matches = articles.filter((article) => coverageBucket(article.biasRating) === bucket);
  if (!matches.length) return `No ${bucket} coverage detected in this story group.`;
  const sourceCount = new Set(matches.map((article) => article.source)).size;
  const lead = matches[0];
  return `${matches.length} article${matches.length === 1 ? '' : 's'} across ${sourceCount} source${sourceCount === 1 ? '' : 's'}; lead: ${lead.source} - ${lead.title}`;
};

const factualityKey = (value?: ArticleFactualityRating) => value || 'unknown';

/** The figures of one group of reports, newest first or with the report that should lead it first. */
export const describeStoryGroup = (id: string, articles: Article[], keyTerms: string[] = []): CoverageCluster => {
  const coverage: CoverageCluster['coverage'] = { left: 0, center: 0, right: 0, unknown: 0 };
  for (const article of articles) coverage[coverageBucket(article.biasRating)] += 1;
  const sourceCount = new Set(articles.map((article) => article.source)).size, lead = plainestReport(articles);
  const partisanTotal = coverage.left + coverage.right;
  return {
    id,
    leadTitle: lead.title,
    summary: lead.contentSnippet || `Developing story covered by ${sourceCount} source${sourceCount === 1 ? '' : 's'}.`,
    articleIds: articles.map((article) => article.id),
    sourceCount,
    coverage,
    blindSpot: articles.length < 2 || !partisanTotal ? 'none' : !coverage.left ? 'left-blind' : !coverage.right ? 'right-blind' : 'none',
    sourceDiversity: Number((sourceCount / Math.max(1, articles.length)).toFixed(2)),
    framing: { left: clusterFrame(articles, 'left'), center: clusterFrame(articles, 'center'), right: clusterFrame(articles, 'right') },
    ownership: summarizeOwnership(articles).slice(0, 5),
    keyTerms,
  };
};

export const buildLocalNewsRouterLayer = (articles: Article[], topic = 'WORLD'): NewsRouterLayer => {
  type MutableCluster = {
    id: string;
    articles: Article[];
    keyTerms: string[];
  };

  const datedArticles = articles.map(enrichArticleForCoverage).sort((left, right) => parseDate(right) - parseDate(left));
  const clusters: MutableCluster[] = groupCoverageStories(datedArticles).map(group => {
    const lead = group[0];
    let keyTerms = articleTokens(lead).slice(0, 8);
    for (const article of group.slice(1)) keyTerms = [...new Set([...keyTerms, ...articleTokens(article)])].slice(0, 8);
    return { id: stableId(topic, lead.title, lead.source, lead.pubDate), articles: group, keyTerms };
  });

  const sourceMix: NewsRouterLayer['sourceMix'] = { left: 0, center: 0, right: 0, unknown: 0 };
  const factualityMix: NewsRouterLayer['factualityMix'] = {
    'very-high': 0,
    high: 0,
    'mostly-factual': 0,
    mixed: 0,
    low: 0,
    unknown: 0,
  };

  datedArticles.forEach((article) => {
    sourceMix[coverageBucket(article.biasRating)] += 1;
    const key = factualityKey(article.factualityRating);
    factualityMix[key] = (factualityMix[key] || 0) + 1;
  });

  const coverageClusters: CoverageCluster[] = clusters
    .map((cluster) => describeStoryGroup(cluster.id, cluster.articles, cluster.keyTerms))
    .sort((left, right) => right.articleIds.length - left.articleIds.length || right.sourceCount - left.sourceCount);

  return {
    sourceMix,
    factualityMix,
    clusters: coverageClusters,
    blindSpots: coverageClusters.filter((cluster) => cluster.blindSpot !== 'none').slice(0, 8),
    ownershipInsights: summarizeOwnership(datedArticles).slice(0, 10),
    generatedAt: new Date().toISOString(),
    engine: 'local',
    method: 'deterministic lexical story clustering',
    methodology: {
      biasSource: 'Deterministic in-app source profile table, then article-provided rating, then unknown.',
      factualitySource: 'Deterministic in-app source profile table, then article-provided rating, then unknown.',
      ownershipSource: 'Known owner/source profile table plus article owner metadata when present.',
      clustering: 'Token Jaccard over headline/snippet/tags with source-diversity adjustment and coverageClusterId hints.',
      blindSpotRule: 'A story with at least two articles and partisan coverage from only left or only right is marked as the opposite-side blind spot.',
      confidence: Number(Math.min(0.94, 0.45 + (profiledArticleCountSafe(datedArticles) / Math.max(1, datedArticles.length)) * 0.42 + Math.min(0.07, coverageClusters.length / 400)).toFixed(2)),
      diagnostics: [
        `${datedArticles.length} article(s) analyzed`,
        `${coverageClusters.length} cluster(s) generated`,
        `${coverageClusters.filter((cluster) => cluster.blindSpot !== 'none').length} blind spot candidate(s)`,
      ],
    },
  };
};

function profiledArticleCountSafe(articles: Article[]) {
  return articles.filter((article) => coverageBucket(article.biasRating) !== 'unknown' || factualityKey(article.factualityRating) !== 'unknown').length;
}

export const normalizeNewsRouterLayer = (
  layer: NewsRouterLayer | undefined,
  articles: Article[],
  topic: string,
): NewsRouterLayer => {
  const enrichedArticles = articles.map(enrichArticleForCoverage);
  const profiledArticleCount = enrichedArticles.filter((article) => coverageBucket(article.biasRating) !== 'unknown').length;
  const layerTotal = layer ? Object.values(layer.sourceMix || {}).reduce((sum, value) => sum + value, 0) : 0;
  const layerIsMostlyUnknown = Boolean(layerTotal && (layer?.sourceMix?.unknown || 0) / layerTotal > 0.82);

  if (layer?.clusters?.length && (!layerIsMostlyUnknown || profiledArticleCount === 0)) {
    const groupedIds = new Set(layer.clusters.flatMap(cluster => cluster.articleIds));
    const missing = enrichedArticles.filter(article => !groupedIds.has(article.id));
    return {
      ...layer,
      clusters: missing.length ? [...layer.clusters, ...buildLocalNewsRouterLayer(missing, topic).clusters] : layer.clusters,
      engine: layer.engine || 'server',
      method: layer.method || 'server lexical/embedding router',
    };
  }
  return buildLocalNewsRouterLayer(enrichedArticles, topic);
};
