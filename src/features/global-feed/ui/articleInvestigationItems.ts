import type { Article } from '../../../store/useNewsStore';
import type { InvestigationItem } from '../../../shared/investigationRecord';
/** Feed articles as things an investigation can hold: the publisher's page, its picture and its Memory record when there is one. */
export function articleInvestigationItems(articles: readonly Article[], from = 'global-feed'): InvestigationItem[] {
  return articles.flatMap((article): InvestigationItem[] => {
    const url = String(article.link || '');
    if (!/^https?:\/\//.test(url)) return [];
    const source = typeof article.source === 'string' ? article.source : '', image = String(article.image || ''), published = String(article.pubDate || '');
    return [{ kind: 'story', title: String(article.title || url).slice(0, 500), url, from, ...(source ? { subtitle: [source, Number.isFinite(Date.parse(published)) ? new Date(published).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''].filter(Boolean).join(' · ').slice(0, 240) } : {}),
      ...(Number.isFinite(Date.parse(published)) ? { publishedAt: new Date(published).toISOString() } : {}), ...(/^https:\/\//.test(image) && image.length < 2000 ? { thumb: image } : {}) }];
  }).slice(0, 60);
}
