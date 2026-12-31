import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties} from 'react';
import type {Article} from '../../../store/useNewsStore';
import ViewportImage from '../../../components/media/ViewportImage';
import {isStoryImage} from '../../../shared/newsStoryImage';
import {windowOf} from '../../../platform/windows/ownerWindow';
import {subscribeNewsMediaResume} from '../runtime/useVisibleNewsMedia';
import {isPlaceholderSizedImage} from './newsMediaSize';
import {covers, keepRecovered, noteSize, pagePhoto, pagePhotoNow, photoOrder, sizeOf, type PhotoSize} from './sharpPhoto';

const sourceImage = (value: string) => {
  if (isStoryImage(value)) return value;
  if (value.startsWith('/api/connectors/research/image?')) {
    const original = new URL(value, 'http://localhost').searchParams.get('url') || '';
    if (isStoryImage(original)) return value;
  }
  return '';
};
const throughApp = (image: string) => '/api/connectors/research/image?url=' + encodeURIComponent(image);
const articleId = (article: Article) => article.canonicalArticleId || article.id;

/**
 * A photo of the story that is at least as large as its place: the reports' own photos first, then the photo of the
 * publishers' article pages. A photo is measured before it is shown. When none is large enough the largest one is drawn at
 * its real size (`data-small`), never enlarged, and `onSmall` tells the page, which may give the large place to another
 * story. No image search, no drawn or unrelated picture. Photos off the screen are not loaded.
 */
export default function CoverageStoryImage({articles, className, lead = false, onSmall}: {articles: Article[]; className: string; lead?: boolean; onSmall?(): void}) {
  // A caller may hand over a new list with the same reports at every drawing: only other reports start the search again.
  const reports = articles.map(article => article.id + (article.image || '')).join('\n');
  const ref = useRef<HTMLDivElement>(null), asked = useMemo(() => articles.slice(0, lead ? 3 : 2), [reports, lead]);
  const [place, setPlace] = useState<PhotoSize>(), [seen, setSeen] = useState(lead), [failed, setFailed] = useState<string[]>([]), [, measured] = useState(0);
  const pagesNow = () => { const list = asked.map(article => pagePhotoNow(articleId(article))); return list.every(image => image !== undefined) ? list as string[] : undefined; };
  const [pages, setPages] = useState<string[] | undefined>(pagesNow);
  const own = useMemo(() => [...new Set(articles.map(article => sourceImage(article.image || '')).filter(Boolean))], [reports]);
  const density = ref.current ? windowOf(ref.current).devicePixelRatio || 1 : 2;
  const usable = (address: string) => { const size = sizeOf(address); return !failed.includes(address) && (!size || Boolean(place && covers(size, place))); };
  const fromPages = useMemo(() => [...new Set((pages || []).filter(isStoryImage).map(throughApp))], [pages]);
  const ordered = useMemo(() => place ? photoOrder(own, place.width, density) : [], [own, place, density]);
  // A photo that stands there stays: a newer read of the feed must not swap it for another one.
  const standing = useRef('');
  const image = place && ([standing.current].find(address => (own.includes(address) || fromPages.includes(address)) && usable(address)) || ordered.find(usable) || fromPages.find(usable));
  standing.current = image && sizeOf(image) ? image : '';
  // Nothing large enough: the largest one that loaded, unless it is a logo or a placeholder.
  const small = place && !image && pages ? [...own, ...fromPages].filter(address => !failed.includes(address)).map(address => ({address, size: sizeOf(address)}))
    .filter((item): item is {address: string; size: PhotoSize} => Boolean(item.size && !isPlaceholderSizedImage(item.size.width, item.size.height))).sort((a, b) => b.size.width - a.size.width)[0] : undefined;
  const none = Boolean(place && !image && pages), settled = useRef(false); settled.current = none;

  useLayoutEffect(() => {
    const node = ref.current; if (!node) return;
    const read = () => { if (settled.current) return; const width = node.clientWidth, height = node.clientHeight; setPlace(current => current && Math.abs(current.width - width) < 2 && Math.abs(current.height - height) < 2 ? current : {width, height}); };
    read();
    const watch = new ResizeObserver(read); watch.observe(node); return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const node = ref.current; if (!node || seen) return;
    const watch = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setSeen(true); watch.disconnect(); } }, {rootMargin: '120px'});
    watch.observe(node); return () => watch.disconnect();
  }, [seen]);
  const need = Boolean(seen && place && !image && !pages);
  const ask = useCallback(() => {
    let left = false;
    void Promise.all(asked.map(article => pagePhoto(articleId(article)))).then(images => {
      if (left) return;
      asked.forEach((article, at) => { if (images[at] && !article.image) keepRecovered(articleId(article), images[at]); });
      setPages(images);
    });
    return () => { left = true; };
  }, [asked]);
  useEffect(() => need ? ask() : undefined, [need, ask]);
  // The connection or the window came back: a story that still has no photo is asked for once more.
  const bare = none && !small;
  useEffect(() => bare && seen ? subscribeNewsMediaResume(() => { setFailed([]); setPages(undefined); }) : undefined, [bare, seen]);
  const tell = useRef(onSmall); tell.current = onSmall;
  useEffect(() => { if (none) tell.current?.(); }, [none]);

  const shown = image || small?.address, ready = Boolean(shown && sizeOf(shown));
  const fail = () => { if (shown) setFailed(list => list.includes(shown) ? list : [...list, shown]); };
  return <div className={className} ref={ref} data-small={small ? '' : undefined} style={small ? {'--photo-w': `${small.size.width}px`, '--photo-ratio': `${small.size.width} / ${small.size.height}`} as CSSProperties : undefined}>
    {shown ? <ViewportImage src={shown} alt="" loading={lead ? 'eager' : 'lazy'} fetchPriority={lead ? 'high' : 'low'} observeViewport={!lead} decoding="async" referrerPolicy="no-referrer"
      style={ready ? undefined : {opacity: 0}} onError={fail} onLoadTimeout={fail}
      onLoad={event => { const {naturalWidth: width, naturalHeight: height} = event.currentTarget; if (!width) return fail(); if (!sizeOf(shown)) noteSize(shown, {width, height}); if (!ready) measured(value => value + 1); }}/>
      : none ? <span className="coverage-photo-unavailable" aria-hidden="true"/> : null}
  </div>;
}
