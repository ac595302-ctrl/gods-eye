import type { Article } from '../../../store/useNewsStore';
import { normalizeCanonicalNewsUrl } from '../runtime/canonical-news/canonicalNewsIdentity';

/** The page an article is published on, without tracking parameters; nothing for a link to a site's front page, which
 * does not say which story it is (the server's own rule, dedupeArticles). */
export function articlePage(article: Pick<Article, 'link' | 'url'>): string | null {
  const page = normalizeCanonicalNewsUrl(article.link || article.url);
  return page && new URL(page).pathname !== '/' ? page : null;
}
