import { lazy, Suspense, useRef } from 'react';
import { ArrowUpRight, ChevronDown, MessageSquare, Newspaper, Radio, Tv } from 'lucide-react';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { usePublisherPhoto } from '../../../global-feed/runtime/usePublisherPhoto';
import type { PinnedMedium } from '../../contracts/situationCoverage';
import { sourceKind, widgetLabels } from '../../contracts/situationCards';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { newsPointRecordedDate } from '../../runtime/recordedNewsDate';
import type { CardControls, SituationCardPin } from '../situationCards';
import type { SituationContext } from '../useSituationCoverage';
import { PinTools } from './PinTools';
import { WidgetRadio } from './WidgetRadio';
import './situationWidget.css';

const Player = lazy(async () => {
  const { VideoPlayer } = await import('../../../global-feed/ui/video/VideoPlayer');
  await import('../../../global-feed/ui/video/watch.css');
  return { default: VideoPlayer };
});
const glyphs = { watch: Tv, story: Newspaper, radio: Radio, social: MessageSquare };
const dateLabel = (date?: string) => date && Number.isFinite(Date.parse(date))
  ? new Date(date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

function StoryPhoto({ story }: { story: NewsGeoPoint }) {
  const { anchor, src, fail } = usePublisherPhoto<HTMLSpanElement>(story, { small: true, settleMs: 170 });
  return <span ref={anchor}>{src && <img src={src} onError={fail} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"/>}</span>;
}

function WatchClip({ item }: { item: PinnedMedium }) {
  const [, platform, platformId] = item.key.split(':');
  // A platform URL is not a direct video stream. Use Watch's existing player when it can
  // legitimately replay this identifier. Other posts keep their original publisher route.
  if (!item.url || platform !== 'youtube' || !/^[\w-]{11}$/.test(platformId)) return null;
  return <Suspense fallback={<small>Loading player…</small>}>
    <Player source={{ kind: 'video', item: {
      schema: 'gods-eye.video.v1', key: item.key, platform, platformId, url: item.url,
      title: item.title, description: '', hashtags: [], thumbnail: item.image,
      channel: { id: '', name: item.publisher || 'YouTube', url: '' }, publishedAt: item.date || '',
      live: item.live ? 'live' : 'unknown', categories: [], source: 'YouTube', licence: 'platform-terms', objectId: item.id,
    } }}/>
  </Suspense>;
}

type Props = {
  pins: CardControls; pin: SituationCardPin; source: string; story?: NewsGeoPoint; context?: SituationContext;
  expanded: boolean; hidden: boolean; toggle(): void; onStory(point: NewsGeoPoint): void;
};

export function SituationWidget({ pins, pin, source, story, context, expanded, hidden, toggle, onStory }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const shown = useScreenShown();
  const kind = sourceKind(source), label = widgetLabels[kind], Icon = glyphs[kind];
  const item = context?.pinnedMedia?.find(row => row.key === source);
  const title = story?.title || item?.title;
  const time = dateLabel(story ? newsPointRecordedDate(story) || undefined : item?.date);
  const credit = story?.source || item?.publisher || item?.place;
  return <section className="map-situation-card map-widget ge-side-surface" aria-label={label + ' widget'}
    data-media={item?.kind} data-at={pin.at} data-open={expanded || undefined} hidden={hidden} onKeyDown={event => {
      if (expanded && event.key === 'Escape') { event.stopPropagation(); toggle(); button.current?.focus(); }
    }}>
    <button type="button" ref={button} className="map-widget-head" aria-label={(expanded ? 'Collapse ' : 'Open ') + label + ' widget'}
      aria-expanded={expanded} onClick={toggle}>
      <span><Icon size={14}/>{label}<ChevronDown size={14}/></span>
      <span className="map-widget-headline">
        {story && <StoryPhoto story={story}/>}
        {item?.image && item.kind !== 'video' && !expanded && <img key={item.image} src={item.image} alt="" referrerPolicy="no-referrer"
          loading="lazy" decoding="async" onError={e => { e.currentTarget.hidden = true; }}/>}
        <strong>{title || (context?.loading ? 'Checking Memory…' : 'Source unavailable')}</strong>
      </span>
      {item?.kind === 'video' && item.image && !expanded && <span className="map-widget-preview" key={item.image}>
        <img src={item.image} referrerPolicy="no-referrer" loading="lazy" decoding="async" alt=""
          onError={event=>{event.currentTarget.parentElement!.hidden=true;}}/>
        <Tv size={16}/>
      </span>}
      {(credit || time) && <small>{[credit, time].filter(Boolean).join(' · ')}</small>}
    </button>
    {item?.kind === 'radio_station' && <WidgetRadio item={item} hidden={hidden} expanded={expanded} expand={toggle}/>}
    {expanded && <div className="map-pin-body">
      {shown && item?.kind === 'video' && <WatchClip item={item}/>}
      {item?.kind === 'social_post' && item.image && <img alt="" className="map-widget-post" src={item.image} referrerPolicy="no-referrer"
        onError={e => { e.currentTarget.hidden = true; }}/>}
      {story && <><p>{story.summary}</p><button type="button" className="map-pin-enable" onClick={() => onStory(story)}>Story details<ArrowUpRight size={14}/></button></>}
      {item?.url && <a className="map-widget-source" href={item.url} target="_blank" rel="noopener noreferrer">Open original<ArrowUpRight size={14}/></a>}
      {!title && context && !context.loading && <button type="button" className="map-pin-enable" onClick={context.refresh}>Check Memory again</button>}
      <PinTools pin={pin} pins={pins} label={label}/>
    </div>}
  </section>;
}
