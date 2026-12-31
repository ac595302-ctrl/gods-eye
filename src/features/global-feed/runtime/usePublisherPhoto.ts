import { useRef, useState } from 'react';
import { brokenPhoto, noteBrokenPhoto } from '../../../components/media/photoHints';
import { smallPictureUrl } from '../../../shared/smallPictureUrl';
import { isStoryImage } from '../../../shared/newsStoryImage';
import { isAppStockNewsImageUrl } from '../../../utils/newsImageProvenance';
import { useVisibleNewsMedia } from './useVisibleNewsMedia';

export type Publication = {
  id?: string;
  canonicalArticleId?: string;
  canonicalRevisionId?: string;
  image?: string;
  /** Set only by the retained revision projection. */
  savedPhotoRevisionId?: string;
  privateSourceType?: unknown;
  synthetic?: boolean;
  modelGenerated?: boolean;
  sourceArticleIds?: string[];
};
const address = (value = '') => {
  if (!isStoryImage(value) || isAppStockNewsImageUrl(value)) return '';
  const url = new URL(value);
  return url.username || url.password ? '' : value;
};
const throughApp = (url: string, small: boolean) => {
  if (!url) return '';
  const source = '/api/connectors/research/image?url=' + encodeURIComponent(url);
  return small ? smallPictureUrl(source) : source;
};

/** A publisher's photo on the exact report. No neighbouring article, generic place image, or URL
 * supplied by the renderer can be used to look up a missing photo. The owner attaches anchor to
 * the visible card, including its text-only state. */
export function usePublisherPhoto<T extends HTMLElement>(item: Publication, options: {small?: boolean; localOnly?: boolean; attempt?: number; settleMs?: number} = {}) {
  const anchor = useRef<T>(null);
  const { small = false, attempt = 0, localOnly = false } = options;
  const external = !item.privateSourceType && !item.synthetic && !item.modelGenerated;
  const revision = external ? item.canonicalRevisionId : undefined;
  const kept = revision && revision === item.savedPhotoRevisionId && /^[A-Za-z0-9_:.-]{1,200}$/.test(revision)
    ? '/api/news/canonical/revisions/' + encodeURIComponent(revision) + '/photo' : '';
  // Map marker IDs are synthetic, their canonicalArticleId may even be a normalized URL.
  const primary = item.sourceArticleIds?.[0];
  const feedId = primary?.startsWith('unified-news:') ? primary.slice('unified-news:'.length) : undefined;
  const id = external ? revision ? item.canonicalArticleId : item.sourceArticleIds ? feedId : item.canonicalArticleId || item.id : '';
  const url = external ? address(item.image) : '';
  const [failure, setFailure] = useState<{ attempt: number; urls: string[] }>({attempt, urls: []});
  const failed = (src: string) => !src || (attempt === failure.attempt && failure.urls.includes(src)) || (!attempt && brokenPhoto(src));
  const saved = small ? smallPictureUrl(kept) : kept;
  const own = [saved, localOnly ? '' : url, external ? throughApp(url, small) : ''].find(src => !failed(src));
  const result = useVisibleNewsMedia(anchor, id || '', !own, revision, Boolean(url), attempt, options.settleMs);
  const recovered = throughApp(address(result), small);
  const src = own || (!failed(recovered) ? recovered : '');
  const fail = () => {
    if (!src) return;
    noteBrokenPhoto(src);
    setFailure(previous => ({attempt, urls: [...(previous.attempt === attempt ? previous.urls.slice(-4) : []), src]}));
  };
  return { anchor, src, fail };
}
