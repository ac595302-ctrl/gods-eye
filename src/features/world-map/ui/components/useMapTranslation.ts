import { publicMapArticle } from '../normalizeMapArticle';
import { useLayoutEffect, useRef, useState } from 'react';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';

type Copy = { key: string; pending?: boolean; note?: string; title?: string; summary?: string; original?: boolean };

/** Opt-in, per-story display copy through Global Feed's translation service. The
 * original record still owns Reader, citations, saved cards and verification. */
export function useMapTranslation(point: NewsGeoPoint, title: string) {
  const permitted = (item: NewsGeoPoint) => item.sourceType !== 'custom-layer' &&
    !item.mergedSourceTypes?.includes('custom-layer') && publicMapArticle(item);
  const eligible = title && permitted(point) && (!point.clusterMembers || point.clusterMembers.every(permitted));
  const key = eligible ? JSON.stringify([point.id, point.sourceType, point.url, point.canonicalArticleId,
    point.canonicalRevisionId, title, point.summary]) : null;
  const [copy, setCopy] = useState<Copy>();
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    // Even when copy is unchanged, a private or synthetic replacement retires
    // the request. A later public return must start with the original text.
    setCopy(undefined);
    return () => { request.current?.abort(); request.current = null; };
  }, [key]);
  if (!key) return null;
  const current = copy?.key === key ? copy : undefined;
  const translated = Boolean(current?.title || current?.summary);
  const show = translated && !current?.original;
  const toggle = async () => {
    if (translated && current) { setCopy({ ...current, original: show }); return; }
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setCopy({ key, pending: true });
    try {
      const response = await fetch('/api/news/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        body: JSON.stringify({ targetLanguage: 'en', items: [{ id: 'story', title, contentSnippet: point.summary }] }),
      });
      if (!response.ok) throw Error();
      const item = (await response.json()).translations?.[0];
      if (item?.id !== 'story' || item.error) throw Error();
      if (controller.signal.aborted) return;
      const heading = typeof item.title === 'string' ? item.title.trim() : '';
      const summary = typeof item.contentSnippet === 'string' ? item.contentSnippet.trim() : '';
      if (heading || summary) setCopy({ key, title: heading, summary });
      else setCopy({ key, note: item.sourceLanguage === 'en' ? 'Already in English' : 'No translation available' });
    } catch {
      if (!controller.signal.aborted) setCopy({ key, note: 'Translation unavailable. Try again.' });
    } finally {
      if (request.current === controller) request.current = null;
    }
  };
  return { toggle, pending: current?.pending, title: show && current?.title, summary: show && current?.summary,
    label: current?.pending ? 'Translating…' : show ? 'Show original' : 'Translate to English',
    note: show ? 'Machine translation' : current?.note };
}
