import { isStoryImage } from '../../../shared/newsStoryImage';
import type { Article } from '../../../store/useNewsStore';
import type { ResearchCitation } from '../../../shared/externalResearch';
import type { ResearchView } from '../../../shared/researchView';
import { isAppStockNewsImageUrl } from '../../../utils/newsImageProvenance';

export interface NewsResearchStory {
  id: string; title: string; publisher: string; date: string; excerpt: string;
  image?: string; citation?: ResearchCitation; coverage: string; attached: boolean;
}
export function newsCoverageLabel(value: string) {
  return value === 'publisher_page_excerpt' ? 'Publisher text inspected' : value.startsWith('feed_excerpt') ? 'Feed excerpt only' : value==='indexed_article_excerpt' ? 'Search candidate · not inspected' : 'Loaded headline · not inspected';
}
export function newsPublicationLabel(value: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return 'Publication time unavailable';
  return new Date(timestamp).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(/^\d{4}-\d{2}-\d{2}$/.test(value)?{}:{hour:'numeric',minute:'2-digit'}),timeZone:'UTC' }) + ' UTC';
}
function newsImage(value?: string) {
  if (!isStoryImage(value) || isAppStockNewsImageUrl(value)) return undefined;
  try { return new URL(value).protocol === 'https:' ? value : undefined; } catch { return undefined; }
}
/** Only current-turn qualified news, or explicitly labeled loaded headlines. No semantic grouping guessed from titles. */
export function newsResearchStories(available: Article[], selected: Article[], citations: ResearchCitation[], view?: ResearchView): NewsResearchStory[] {
  const attached = new Set(selected.flatMap(item => [item.id, item.canonicalArticleId].filter(Boolean)));
  const references = new Map(citations.filter(item => item.provider === 'news').map(item => [item.id, item]));
  if (view?.surface === 'feed' && view.stories?.length) return view.stories.filter(story=>story.coverage!=='indexed_article_excerpt').slice(0, 30).flatMap(story => {
    const citation = references.get(story.citationId);
    return citation ? [{...story, publisher:story.publisher || citation.author || 'Source',image:newsImage(citation.image),citation,attached:attached.has(story.id)}] : [];
  });
  const rows = new Map<string, NewsResearchStory>();
  for (const article of [...selected, ...available]) {
    const id = article.canonicalArticleId || article.id;
    if (!article.title?.trim() || rows.has(id)) continue;
    rows.set(id, { id, title:article.title, publisher:article.publisherDisplayName || article.source || 'Source',date:article.pubDate,excerpt:article.contentSnippet || '',image:newsImage(article.image),coverage:'loaded_headline',attached:attached.has(id) });
    if (rows.size >= 16) break;
  }
  return [...rows.values()];
}
