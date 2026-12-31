import { compareNewsPromotion } from '../../../../shared/newsPromotion';
import type { SportsNewsItem } from '../sports/sportsApi';
import type { Article } from '../../../../store/useNewsStore';
import type { GlobalForYouPreferences, SportsForYouPreferences } from '../../../../store/useForYouStore';
import { getCachedArticleEmbedding, getCachedQueryEmbedding, articleSemanticText } from './forYouEmbeddingCache';
import { cosineSimilarity, tokenizeMemoryText, type MemoryEmbedding } from '../../../unified-memory/runtime/unifiedMemoryEngine';

const SPORTS_FALLBACK_IMAGE = 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?q=80&w=1200&auto=format&fit=crop';

const normalizedText = (values: unknown[]) => values
  .map((value) => String(value || '').toLowerCase())
  .join(' ');

export function matchesInterestKeyword(text:string,keyword:string){
  const words=(value:string)=>(value.normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).join(' ');
  const term=words(keyword);return Boolean(term)&&(' '+words(text)+' ').includes(' '+term+' ');
}
const semanticFacts = (article: Article) => articleSemanticText(article);

const articleTime = (article: Article) => Date.parse(article.pubDate || '') || 0;
const articleKey = (article: Article) => `${article.title.toLowerCase()}|${article.link}`;
const articleSourceKey = (article: Article) => article.sourceId || article.source || 'unknown-source';
const normalizedLanguage = (value: unknown) => String(value || 'und').toLowerCase().split(/[-_]/)[0];

const topicExpansion: Record<string, string[]> = {
  WORLD: ['world', 'global', 'geopolitics', 'government', 'diplomacy', 'conflict'],
  TECHNOLOGY: ['technology', 'ai', 'software', 'hardware', 'semiconductor', 'cyber', 'startup'],
  FINANCE: ['finance', 'markets', 'stocks', 'earnings', 'banking', 'economy', 'trade', 'crypto'],
  CYBERSECURITY: ['cybersecurity', 'infosec', 'vulnerability', 'breach', 'malware', 'ransomware', 'privacy', 'osint', 'advisory', 'mitre', 'att&ck', 'finding', 'reproducible', 'proof', 'technique'],
};

export const buildSemanticQuery = (values: string[]) => {
  const expanded = values.flatMap((value) => {
    const key = value.toUpperCase();
    return [value, ...(topicExpansion[key] || [])];
  });
  return Array.from(new Set(expanded.map((value) => value.toLowerCase()).filter(Boolean))).join(' ');
};

export type SemanticAffinityEmbeddings = {
  query?: MemoryEmbedding;
  article?: MemoryEmbedding;
};

export function semanticArticleAffinity(
  article: Article,
  queryText: string,
  precomputed?: SemanticAffinityEmbeddings,
) {
  const queryTokens = tokenizeMemoryText(queryText);
  if (!queryTokens.length) return 0;
  const articleText = articleSemanticText(article);
  const tokenSet = new Set(tokenizeMemoryText(articleText));
  const overlap = queryTokens.filter((token) => tokenSet.has(token)).length / Math.max(1, queryTokens.length);
  const queryEmbedding = precomputed?.query ?? getCachedQueryEmbedding(queryText);
  const articleEmbedding = precomputed?.article ?? getCachedArticleEmbedding(article);
  const embedding = cosineSimilarity(queryEmbedding, articleEmbedding);
  return Math.max(0, Math.min(1, embedding * 0.72 + overlap * 0.28));
}

const GLOBAL_REGION_PATTERNS: Record<string, RegExp> = {
  us: /\bus\b|u\.s\.|usa|united states|america|american|washington|new york|california|texas|florida/,
  europe: /europe|eu\b|european union|uk\b|united kingdom|britain|france|germany|italy|spain|portugal|ireland|norway|sweden|finland|denmark|poland|ukraine|austria|switzerland|belgium|netherlands|greece|balkans/,
  asia: /asia|asian|china|chinese|japan|japanese|india|indian|pakistan|korea|indonesia|philippines|vietnam|thailand|singapore|malaysia|taiwan|bangladesh|nepal|sri lanka/,
  africa: /africa|african|nigeria|kenya|ethiopia|ghana|south africa|sudan|somalia|egypt|morocco|algeria|tunisia|uganda|tanzania|congo|senegal|rwanda/,
  latinamerica: /latin-america|latin america|caribbean|mexico|brazil|argentina|colombia|chile|peru|venezuela|ecuador|bolivia|uruguay|paraguay|costa rica|panama|cuba|haiti|dominican/,
  middleeast: /middle-east|middle east|mena|israel|palestin|iran|iraq|jordan|lebanon|qatar|saudi|syria|yemen|uae|emirates|bahrain|kuwait|oman|turkey|türkiye/,
};

const GLOBAL_TOPIC_PATTERNS: Record<string, RegExp> = {
  WORLD: /./,
  TECHNOLOGY: /technology|\btech\b|software|hardware|semiconductor|artificial intelligence|\bai\b|startup|computing|robotics|digital/,
  FINANCE: /finance|financial|market|stock|bank|economy|economic|business|earnings|investment|crypto|currency|trade/,
  CYBERSECURITY: /cyber|cybersecurity|security|hack|hacking|malware|ransomware|breach|vulnerability|infosec|privacy/,
};

// Calibrated for L2-normalized sparse hash embeddings at 384d (BUG-096/097); unrelated articles stay near 0.
const SEMANTIC_TOPIC_MATCH_THRESHOLD = 0.075;

export const sportsNewsItemToArticle = (item: SportsNewsItem): Article => ({
  id: `sports:${item.id || item.url || item.title}`,
  title: item.title || 'Sports update',
  link: item.url || '',
  url: item.url || '',
  sourceUrl: item.apiUrl,
  pubDate: item.publishedAt || '',
  ...(Number.isFinite(Date.parse(item.observedAt||''))?{sportsObservedAt:Date.parse(item.observedAt!)}:{}),
  source: item.source || 'Sports Command',
  contentSnippet: item.summary || item.tacticalContext || '',
  image: item.imageUrl || SPORTS_FALLBACK_IMAGE,
  category: item.category || 'sports',
  tags: Array.from(new Set(['sports', item.leagueId, item.tacticalContext].filter(Boolean).map(String))),
  provider: 'sports-command',
});

export const normalizeSportsFeedArticles = (items: SportsNewsItem[]) => {
  const seen = new Set<string>();
  return items
    .map(sportsNewsItemToArticle)
    .filter((article) => {
      const key = `${article.title.toLowerCase()}|${article.link}`;
      if (!article.link || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => articleTime(right) - articleTime(left));
};

const matchesGlobalRegion = (article: Article, regions: string[]) => {
  if (!regions.length || regions.includes('global')) return true;
  const text = normalizedText([
    article.sourceProfile?.country,
    article.category,
    article.title,
    article.contentSnippet,
    ...(article.feedScopeTags || article.tags || []),
  ]);
  return regions.some((region) => {
    const key = region.toLowerCase().replace(/[^a-z]/g, '');
    return GLOBAL_REGION_PATTERNS[key]?.test(text) || text.includes(region.toLowerCase());
  });
};

const matchesGlobalLanguage = (article: Article, languages: string[]) => {
  if (!languages.length) return true;
  const language = normalizedLanguage(article.language || article.translation?.sourceLanguage);
  if (languages.includes(language)) return true;
  if (languages.includes('other')) {
    return !['en', 'es', 'fr', 'ar'].includes(language);
  }
  return false;
};

const matchesGlobalTopic = (article: Article, topics: string[]) => {
  if (!topics.length || topics.includes('WORLD')) return true;
  const text = semanticFacts(article);
  const lexicalMatch = topics.some((topic) => GLOBAL_TOPIC_PATTERNS[topic.toUpperCase()]?.test(text) || text.includes(topic.toLowerCase()));
  if (lexicalMatch) return true;
  return semanticArticleAffinity(article, buildSemanticQuery(topics)) >= SEMANTIC_TOPIC_MATCH_THRESHOLD;
};

export const scoreGlobalArticle = (article: Article, preferences: GlobalForYouPreferences) => {
  const text = semanticFacts(article);
  const semanticQuery = buildSemanticQuery([...preferences.topics, ...preferences.regions, ...preferences.keywords]);
  const topicMatches = preferences.topics.filter((topic) => (
    topic === 'WORLD'
    || GLOBAL_TOPIC_PATTERNS[topic.toUpperCase()]?.test(text)
    || text.includes(topic.toLowerCase())
    || semanticArticleAffinity(article, buildSemanticQuery([topic])) >= SEMANTIC_TOPIC_MATCH_THRESHOLD
  )).length;
  const keywordMatches = preferences.keywords.filter((keyword) => matchesInterestKeyword(text,keyword)).length;
  if (
    !matchesGlobalLanguage(article, preferences.languages)
    || !matchesGlobalRegion(article, preferences.regions)
    || !matchesGlobalTopic(article, preferences.topics)
    || (preferences.keywords.length > 0 && keywordMatches === 0)
  ) return -1;
  const ageHours = Math.max(0, (Date.now() - articleTime(article)) / 3_600_000);
  const profiledSource = article.factualityRating && article.factualityRating !== 'unknown' ? 4 : 0;
  const semanticScore = semanticArticleAffinity(article, semanticQuery);
  const sourceAuthority = article.sourceProfile?.bias || article.sourceProfile?.factuality || article.factualityRating ? 3 : 0;
  return topicMatches * 12
    + keywordMatches * 32
    + semanticScore * 38
    + Math.max(0, 16 - ageHours / 12)
    + (article.image ? 3 : 0)
    + profiledSource
    + sourceAuthority;
};


const rankPool = (
  articles: Article[],
  score: (article: Article) => number,
) => articles
  .map((article) => ({ article, score: score(article) }))
  .filter((entry) => entry.score >= 0)
  .sort((left, right) => compareNewsPromotion(left.article,right.article) || right.score - left.score || articleTime(right.article) - articleTime(left.article));

const rankPoolArticles = (
  articles: Article[],
  score: (article: Article) => number,
) => rankPool(articles, score).map((entry) => entry.article);

const takeSourceDiverse = (articles: Article[], limit: number, perSourceCap = 2) => {
  const selected: Article[] = [];
  const overflow: Article[] = [];
  const sourceCounts = new Map<string, number>();
  const seen = new Set<string>();

  articles.forEach((article) => {
    const key = articleKey(article);
    if (seen.has(key)) return;
    seen.add(key);
    const source = articleSourceKey(article);
    const sourceCount = sourceCounts.get(source) || 0;
    if (sourceCount >= perSourceCap) {
      overflow.push(article);
      return;
    }
    sourceCounts.set(source, sourceCount + 1);
    selected.push(article);
  });

  for (const article of overflow) {
    if (selected.length >= limit) break;
    selected.push(article);
  }
  return selected.slice(0, limit);
};

export const assembleGlobalForYouFeedFromScores = (
  entries: Array<{ article: Article; score: number }>,
  limit = 8,
) => takeSourceDiverse(
  entries
    .filter((entry) => entry.score >= 0)
    .sort((left, right) => compareNewsPromotion(left.article,right.article) || right.score - left.score || articleTime(right.article) - articleTime(left.article))
    .map((entry) => entry.article),
  limit,
);

export const buildGlobalForYouFeed = (
  articles: Article[],
  preferences: GlobalForYouPreferences,
  limit = 8,
) => takeSourceDiverse(
  rankPoolArticles(articles, (article) => scoreGlobalArticle(article, preferences)),
  limit,
);
