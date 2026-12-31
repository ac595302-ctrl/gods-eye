import type { NewsArticle } from './api';
import type { IssuerNewsIdentity } from '../../shared/issuerNewsIdentity';

type ReaderOpener = (
  type: string,
  title: string,
  data?: unknown,
  defaultSize?: { width: number; height: number }
) => void;

type ReadableArticle = Partial<Omit<NewsArticle, 'memory'>> & {
  memory?: IssuerNewsIdentity;
  title?: string;
  link?: string;
  description?: string;
  contentSnippet?: string;
  pubDate?: string;
};

export function getArticleUrl(item: ReadableArticle): string {
  return (item.url || item.link || '').trim();
}

function normalizedHeadline(item: ReadableArticle): string {
  return String(item.headline || item.title || item.summary || item.description || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Keeps the first occurrence while collapsing provider duplicates by canonical URL or headline. */
export function dedupeNewsArticles<T extends ReadableArticle>(items: T[]): T[] {
  const seenUrls = new Set<string>();
  const seenHeadlines = new Set<string>();
  return items.filter((item) => {
    const url = getArticleUrl(item).toLowerCase().replace(/[?#].*$/, '').replace(/\/$/, '');
    const headline = normalizedHeadline(item);
    if (!url && !headline) return false;
    if ((url && seenUrls.has(url)) || (headline && seenHeadlines.has(headline))) return false;
    if (url) seenUrls.add(url);
    if (headline) seenHeadlines.add(headline);
    return true;
  });
}

export function isReadableArticle(item: ReadableArticle): boolean {
  const url = getArticleUrl(item);
  return Boolean(url && url !== '#');
}

export function buildReaderArticle(item: ReadableArticle) {
  const link = getArticleUrl(item);
  const title = item.headline || item.title || item.summary || item.description || 'Market Intelligence Article';
  const timestamp = typeof item.datetime === 'number' && Number.isFinite(item.datetime)
    ? new Date(item.datetime * 1000).toISOString()
    : item.pubDate || '';

  const memory = item.memory;
  const canonical = memory && (memory.canonicalArticleId !== undefined || memory.canonicalRevisionId !== undefined);
  return {
    id: String(memory?.canonicalArticleId || memory?.objectId || item.id || link || title),
    title,
    link,
    pubDate: timestamp,
    source: item.source || 'ALCO Market Wire',
    contentSnippet: item.summary || item.description || item.contentSnippet || item.headline || item.title || '',
    image: item.image || '',
    sourceType: 'alco',
    ...(canonical ? {
      // Preserve even an incomplete reference so Reader refuses the
      // handoff instead of falling through to a fresh public page.
      canonicalObjectId: memory.objectId || '', canonicalArticleId: memory.canonicalArticleId || '',
      canonicalRevisionId: memory.canonicalRevisionId || '',
      ...(memory.sourceId ? { worldMemorySourceId: memory.sourceId } : {}),
    } : memory ? {
      canonicalObjectId: memory.objectId,
      retainedReaderRecord: {
        recordId: memory.objectId, sourceId: memory.sourceId, sourceHash: memory.sourceHash, recordRevision: memory.recordRevision,
      },
      readerAccess: 'retained-display/v1',
    } : {}),
  };
}

export function openAlcoArticleInReader(openWindow: ReaderOpener, item: ReadableArticle) {
  if (!isReadableArticle(item)) return;
  openWindow('reader', 'SECURE READER PROTOCOL', buildReaderArticle(item), { width: 1000, height: 700 });
}
