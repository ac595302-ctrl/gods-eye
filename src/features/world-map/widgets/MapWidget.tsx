import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Minus, Plus } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { useNewsStore } from '../../../store/useNewsStore';
import { useNewsMapLayerStore } from '../../../store/useNewsMapLayerStore';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { keptAnswer, useReportEmpty, useWidgetRead } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem } from '../../../platform/widgets/WidgetParts';
import { getArticlePublisherDisplayName } from '../../global-feed/runtime/sources-review/newsPublisher';
import { publishedLabel } from '../../../shared/publishedLabel';
import { smallPictureUrl } from '../../../shared/smallPictureUrl';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';
import { fetchArticlePlaces } from '../ui/articlePlaces';
import { groupStories, placeRequest, storiesToPlace, type StoryPlace } from './storyPlaces';
import { MAP_HEIGHT, MAP_WIDTH, MOST_ZOOM, WHOLE, atPlace, storyVolume, type MapView } from './newsMapView';
import NewsMapPicture, { type MapFlight } from './NewsMapPicture';

/** Where today's stories are (22 Dec 2026): the places that the newest reports name, larger where more reports name one,
 * with the news layers the person saved on World Map. A drawing of the land, never a hidden Google or WebGL map and no
 * camera polling. The list under it holds the places that are in view; a press on one, or on its mark, shows its stories
 * here, and the way back stands beside them (owner, 23 Dec 2026: "I can't exit out and go back to the locations"). */
const photo = (image: string | undefined) => { const url = image && researchOutputUrl(image); return url ? smallPictureUrl(`/api/connectors/research/image?url=${encodeURIComponent(url)}`) : null; };
const KEPT = 'map-stories';

export default React.memo(function MapWidget({ variant, onOpen, onEmpty, refreshKey = 0 }: FeatureWidgetProps) {
  const layers = useNewsMapLayerStore(state => state.layers), openWindow = useAppStore(state => state.openWindow);
  const near = useNewsStore(state => state.commandCenterNews), other = useNewsStore(state => state.globalNews);
  const stories = useMemo(() => storiesToPlace([...near, ...Object.values(other).flat()]), [near, other]);
  const read = useWidgetRead<StoryPlace[]>(KEPT, async signal => stories.length ? groupStories(stories, await fetchArticlePlaces(stories.map(placeRequest), signal)) : keptAnswer<StoryPlace[]>(KEPT)?.value || [], { refreshKey: `${refreshKey}:${stories.length}:${stories[0]?.link || ''}`, freshMs: 5 * 60_000 });
  const places = useMemo(() => read.value || [], [read.value]);
  const saved = useMemo(() => layers.filter((layer): layer is typeof layer & { lat: number; lng: number } =>
    layer.enabled && typeof layer.lat === 'number' && typeof layer.lng === 'number' && Number.isFinite(layer.lat) && Number.isFinite(layer.lng) && Math.abs(layer.lat) <= 90 && Math.abs(layer.lng) <= 180).slice(0, 48), [layers]);
  const [selected, setSelected] = useState<string | null>(null), [failed, setFailed] = useState<string[]>([]);
  const place = places.find(item => item.key === selected), layer = saved.find(item => item.id === selected);
  useReportEmpty(read.value && stories.length ? !places.length && !saved.length : null, onEmpty);
  const [view, setView] = useState<MapView>(WHOLE), [flight, setFlight] = useState<MapFlight>({ to: WHOLE, at: 0 });
  const live = useRef<MapView>(WHOLE);
  const go = (to: MapView) => setFlight(current => ({ to, at: current.at + 1 }));
  // The same press a second time closes it. A place opens near enough to see what lies around it.
  const select = (key: string) => {
    if (key === selected) { setSelected(null); return; }
    setSelected(key);
    const at = places.find(item => item.key === key) || saved.find(item => item.id === key);
    if (at) go({ ...atPlace(at), k: Math.max(view.k, 4) });
  };
  // The pressed row or mark goes away with the change, and the keyboard's place with it: the way back takes it, so Escape works.
  const card = useRef<HTMLElement>(null), wayBack = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (selected && !card.current?.contains(card.current.ownerDocument.activeElement)) wayBack.current?.focus({ preventScroll: true }); }, [selected]);
  const everywhere = () => { setSelected(null); go(WHOLE); };
  const zoomed = view.k > 1.05, inView = useMemo(() => zoomed ? places.filter(item => { const at = atPlace(item); return Math.abs(at.x - view.x) * view.k < MAP_WIDTH / 2 && Math.abs(at.y - view.y) * view.k < MAP_HEIGHT / 2; }) : places, [places, view, zoomed]);
  const listed = inView.slice(0, variant === 'detail' ? 6 : 3);
  const back = (selected || zoomed) && <button ref={wayBack} type="button" className="cw-map-back" onClick={everywhere}><ChevronLeft aria-hidden="true" />All places</button>;
  return <section ref={card} className="cw-card cw-map" aria-label="World Map widget" onKeyDown={event => { if (event.key === 'Escape' && (selected || zoomed)) { event.stopPropagation(); everywhere(); } }}>
    <WidgetHead title="Where the news is" onOpen={() => onOpen()} openLabel="Open World Map"><span className="cw-map-zoom"><button type="button" aria-label="Zoom out" title="Zoom out" disabled={view.k <= 1.001} onClick={() => go({ ...live.current, k: live.current.k / 2 })}><Minus aria-hidden="true" /></button><button type="button" aria-label="Zoom in" title="Zoom in" disabled={view.k >= MOST_ZOOM - .01} onClick={() => go({ ...live.current, k: live.current.k * 2 })}><Plus aria-hidden="true" /></button></span></WidgetHead>
    <NewsMapPicture places={places} layers={saved} selected={selected} flight={flight} live={live} onSelect={select} onView={setView} />
    {back}
    {layer ? <div className="cw-map-shown"><button type="button" className="cw-map-name" onClick={() => onOpen({ focus: { lat: layer.lat, lng: layer.lng, title: layer.locationName }, selectedLayerId: layer.id })} aria-label={`Open ${layer.name} on World Map`}>{layer.name}</button><small>{layer.locationName}, {layer.articles.length} {layer.articles.length === 1 ? 'story' : 'stories'}</small></div>
      : place ? <div className="cw-map-shown">
        <button type="button" className="cw-map-name" onClick={() => onOpen({ focus: { lat: place.lat, lng: place.lng, title: place.label } })} aria-label={`Open ${place.label} on World Map`}>{place.label}</button>
        <ul>{place.stories.slice(0, variant === 'detail' ? 3 : 2).map(story => { const src = photo(story.image);
          return <li key={story.link || story.id}><button type="button" onClick={() => openWindow('reader', 'Article Reader', story, { width: 1000, height: 700 })}>
            {src && !failed.includes(src) && <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(current => [...current, src])} />}
            <span><strong>{story.title}</strong><small>{[getArticlePublisherDisplayName(story as never), publishedLabel(story.pubDate)].filter(Boolean).join(', ')}{place.count > 1 ? `, and ${place.count - 1} more from here` : ''}</small></span>
          </button></li>; })}</ul></div>
      : places.length ? !listed.length ? <p className="cw-quiet" role="status">No story of today names a place in this part of the map.</p> : <div className="cw-map-ranked">{listed.map(item => <button type="button" key={item.key} onClick={() => select(item.key)}>
          <span className="cw-ranked" data-volume={storyVolume(item.count)}><strong>{item.label}</strong><small>{item.count} {item.count === 1 ? 'story' : 'stories'}</small></span>
          {item.stories[0] && <span className="cw-map-headline">{item.stories[0].title}</span>}</button>)}</div>
      : read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>{read.problem}</WidgetProblem>
      : <p className="cw-quiet" role="status">{read.state === 'reading' || !stories.length ? 'Reading today’s stories.' : 'No story of today names a place.'}</p>}
  </section>;
});
