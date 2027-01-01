import type {Article} from '../../../store/useNewsStore';
import {coverageBucket, type NewsRouterLayer} from '../runtime/sources-review/newsCoverageLens';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import {publisherBiasAssessment} from '../runtime/sources-review/newsSourceAssessments';
import {articleSourceRatingsFromStored, isRatedBias, isRatedFactuality} from '../runtime/sources-review/newsSourceCatalog';
import {missingSide} from './coverageBreakdown';

// A display projection only. Keep article records, saved assessments and exports intact.
export function coveragePublisher(article: Article): Article {
  if (isRatedBias(article.biasRating) && isRatedFactuality(article.factualityRating)) return article;
  const publisher = getArticlePublisherDisplayName(article);
  const assessment = publisherBiasAssessment([publisher]);
  if (!assessment) return article;
  const stored = articleSourceRatingsFromStored(article).profile;
  const bias = isRatedBias(stored.bias) ? stored.bias : assessment.bias;
  const factuality = isRatedFactuality(stored.factuality) ? stored.factuality : assessment.factuality || 'unknown';
  if (bias === stored.bias && factuality === stored.factuality) return article;
  return {...article, biasRating: bias, factualityRating: factuality,
    sourceProfile: {...stored, bias, factuality}};
}

export const COVERAGE_BUCKETS = ['left', 'center', 'right', 'unknown'] as const;
export const COVERAGE_NAMES = {left: 'Left', center: 'Center', right: 'Right', unknown: 'Not rated'};
export type PublisherCounts = Record<(typeof COVERAGE_BUCKETS)[number], number>;
export type CoverageStory = NewsRouterLayer['clusters'][number] & {
  records: Article[];
  publishers: Article[];
  counts: PublisherCounts;
  latest: number;
  /** The group an open story belongs to now, when a newer read gave it another ID (openStory). */
  groupId?: string;
};

/** A view over the loaded canonical publications, never a second retained store.
 * Count publishers once, even when they have several receipts or articles. */
export function coverageStories(layer: NewsRouterLayer, articles: Article[]): CoverageStory[] {
  const byId = new Map(articles.map(article => [article.id, article]));
  return layer.clusters.flatMap(cluster => {
    const records = [...new Set(cluster.articleIds)].flatMap(id => byId.get(id) || []);
    if (!records.length) return [];
    const publishers = [...new Map(records.map(article => [getArticlePublisherDisplayName(article), article])).values()].map(coveragePublisher);
    const counts: PublisherCounts = {left: 0, center: 0, right: 0, unknown: 0};
    for (const article of publishers) counts[coverageBucket(article.biasRating)]++;
    return [{...cluster, records, publishers, counts, latest: Math.max(...records.map(article => Date.parse(article.pubDate) || 0))}];
  });
}

/** 'one-sided': stories that only one side's publishers carried in this sample (three or more of them, none of the other). */
export type CoverageOrder = 'recent' | 'publishers' | 'one-sided';
export function selectCoverageStories(stories: CoverageStory[], multiple: boolean, order: CoverageOrder) {
  // A story of one publisher compares nothing: it stands after every story that can be compared (22 Dec 2026).
  return stories.filter(story => (!multiple || story.publishers.length >= 2) && (order !== 'one-sided' || missingSide(story.counts)))
    .sort((a, b) => Number(b.publishers.length > 1) - Number(a.publishers.length > 1) || (order !== 'recent' ? b.publishers.length - a.publishers.length : 0) || b.latest - a.latest || a.id.localeCompare(b.id));
}

/** The story a reader has open, found again after the feed was read once more: by its group's ID, else the group that
 * shares most of its reports, else the story as it was read. It keeps the ID it was opened with, so its photo, videos and
 * the publishers found for it stay. `seed` is the article a story was opened from. */
export function openStory(stories: CoverageStory[], chosen: string, reading: CoverageStory | undefined, seed?: string): CoverageStory | undefined {
  const exact = stories.find(story => story.id === (chosen || reading?.id));
  if (exact) return exact;
  if (!reading) return chosen ? undefined : stories.find(story => story.records.some(article => article.id === seed));
  if (chosen && chosen !== reading.id) return undefined;
  const ids = new Set(reading.records.map(article => article.id));
  let best: CoverageStory | undefined, shared = 0;
  for (const story of stories) {
    const count = story.records.reduce((sum, article) => sum + (ids.has(article.id) ? 1 : 0), 0);
    if (count > shared) { best = story; shared = count; }
  }
  return best ? {...best, id: reading.id, groupId: best.id} : reading;
}
