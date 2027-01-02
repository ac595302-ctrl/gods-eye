import GroundCoverage from './GroundCoverage';
import { Suspense } from 'react';
import { lazy } from '../../../../platform/lazyView';
const WidgetShelf = lazy(() => import('./WidgetShelf').then(({WidgetShelf})=>({default:WidgetShelf})));
import { Pin, PinOff } from 'lucide-react';
import { isCardSource, sourceKind, widgetLabels } from '../../contracts/situationCards';
import type { CardControls } from '../situationCards';
import {usePublisherPhoto} from '../../../global-feed/runtime/usePublisherPhoto';
import { type ReactNode, Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { ChartColumn, ArrowUpRight, Newspaper, RefreshCw, Target, ChevronsLeft, ChevronsRight, Search, X, Play, MessageSquare, ExternalLink, ShieldCheck } from 'lucide-react';
import { SituationSources, SituationSuggestions } from './SituationSources';
import type { SituationStart } from '../../contracts/situationStart';
const SituationBrief = lazy(() => import('./Situation').then(({SituationBrief})=>({default:SituationBrief})));
import { matchesSituationStory, isVerifiableSituationStory } from '../situation';
import type { Article } from '../../../../store/useNewsStore';
import { unplacedStory, useGeoFeedScope, useOpenArticleInReader } from './useGeoFeedScope';
import { newsReaderArticle, readable, type MapReadingFrom } from '../newsReader';
import type { MediaSourceArea } from '../../../../shared/mediaSourceArea';
import { useGeoFeedMedia, areaPlace, type GeoFlyItem, type GeoMediaItem, type GeoMediaKind } from './useGeoFeedMedia';
import { useSeenRecords } from '../../../global-feed/ui/useSeenRecords';
import { VIDEO_SEEN_ENDPOINT } from '../../../global-feed/ui/video/videoClient';
import { feedCategoryForTopic } from '../../../global-feed/shared/feedTopics';
import { shownPublisher } from '../../../global-feed/runtime/sources-review/newsPublisher';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { newsMapHashtags, newsMapDate, newsMapIsApproximate } from '../newsPresentation';
import { watchPlaces } from '../../contracts/situationPlace';
import { matchesSituationMedia } from './situationMediaFilter';
import './worldMapPanels.css';
import '../worldMapMaterial.css';
import { newsPointRecordedDate } from '../../runtime/recordedNewsDate';
import { sentencesWithin } from '../../../../shared/wordLines';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { keyReportedEvents } from '../../runtime/keyReportedEvents';
import { geoFeedActivity, REGION_LABELS } from '../../runtime/geoFeedActivity';

const noPosts:GeoMediaItem[] = [];
const noStories:NewsGeoPoint[] = [];
const HOUR = 3_600_000;
const clockHour = (time: number) => new Date(time).toLocaleTimeString([], { hour: 'numeric' });
/** The same local clock as the bars, so a story reads as inside the hours it was chosen from. A day-only record (midnight UTC) keeps its UTC day and no invented clock time. */
export const storyTime = (date: Date, now = new Date()) => date.getTime() % (24 * HOUR) === 0 ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  : now.getTime() - date.getTime() < 24 * HOUR ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export type GeoFeedWindow = { from: number; to: number };
/** Located stories per UTC hour for the last 24 hours (breaking share warmer) and the busiest regions: the feed's own
 * stories, counted, never estimated. Each bar picks its hour; a drag across picks several, and the list follows as the
 * pointer moves (owner, 29 Nov 2026). The same bar again, or Escape, clears it. */
function GeoFeedPulse({ points, chosen, onChoose }: { points: readonly NewsGeoPoint[]; chosen: GeoFeedWindow | null; onChoose(window: GeoFeedWindow | null): void }) {
  const [now, setNow] = useState(() => Date.now());
  const seen = useScreenShown();
  useEffect(() => { if (!seen) return; setNow(Date.now()); const timer = startVisibilityOwnedInterval(() => setNow(Date.now()), 300_000); return () => timer.stop(); }, [seen]);
  const activity = useMemo(() => geoFeedActivity(points, now), [points, now]);
  const bars = useRef<HTMLDivElement>(null), press = useRef<{ from: number; clears: boolean } | null>(null);
  if (!activity.inWindow) return null;
  const hours = activity.hours, top = Math.max(1, activity.peak?.total ?? 1);
  const summary = `${activity.inWindow} located stories in the last 24 hours${activity.breaking ? `, ${activity.breaking} breaking` : ''}${activity.peak ? `; busiest hour ${clockHour(activity.peak.start)} with ${activity.peak.total}` : ''}${activity.regions.length ? `; busiest regions: ${activity.regions.map(item => `${REGION_LABELS[item.region]} ${item.count}`).join(', ')}` : ''}`;
  const choose = (a: number, b: number) => onChoose({ from: hours[Math.min(a, b)].start, to: hours[Math.max(a, b)].start + HOUR });
  const barAt = (clientX: number) => { const box = bars.current!.getBoundingClientRect(); return Math.max(0, Math.min(hours.length - 1, Math.floor((clientX - box.left) / box.width * hours.length))); };
  const only = (index: number) => Boolean(chosen && chosen.from === hours[index].start && chosen.to === hours[index].start + HOUR);
  return <div className="map-geo-pulse" role="group" aria-label={summary} title={activity.older ? `${activity.older} older ${activity.older === 1 ? 'story is' : 'stories are'} in the list but not on the chart.` : undefined}>
    <div className="map-geo-pulse-meta">{chosen
      ? <><strong>{clockHour(chosen.from)} to {clockHour(chosen.to)}</strong><button type="button" className="map-geo-pulse-clear" onClick={() => onChoose(null)}>Show all</button></>
      : <><span>Located stories, last 24 hours</span><span>{activity.breaking ? `${activity.breaking} breaking` : activity.inWindow.toLocaleString()}</span></>}</div>
    <div ref={bars} className="map-geo-pulse-bars" data-choosing={chosen ? true : undefined}
      onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); const index = barAt(event.clientX); press.current = { from: index, clears: only(index) }; choose(index, index); }}
      onPointerMove={event => { if (press.current) { const index = barAt(event.clientX); if (index !== press.current.from) press.current.clears = false; choose(press.current.from, index); } }}
      onPointerUp={() => { if (press.current?.clears) onChoose(null); press.current = null; }} onPointerCancel={() => { press.current = null; }}
      onKeyDown={event => { if (event.key === 'Escape') onChoose(null); }}>
      {hours.map((hour, index) => { const end = hour.start + HOUR, inside = Boolean(chosen && hour.start >= chosen.from && end <= chosen.to);
        return <button key={hour.start} type="button" aria-pressed={inside} data-in={inside || undefined} data-empty={!hour.total || undefined}
          title={`${clockHour(hour.start)} to ${clockHour(end)}: ${hour.total} ${hour.total === 1 ? 'story' : 'stories'}${hour.breaking ? `, ${hour.breaking} breaking` : ''}`} aria-label={`${clockHour(hour.start)} to ${clockHour(end)}, ${hour.total} stories${hour.breaking ? `, ${hour.breaking} breaking` : ''}`}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (only(index)) onChoose(null); else choose(event.shiftKey && chosen ? hours.findIndex(item => item.start === chosen.from) : index, index); } }}>
          <i style={{ ['--h' as string]: hour.total / top, ['--b' as string]: hour.total ? hour.breaking / hour.total : 0, ['--i' as string]: index }}/></button>; })}</div>
</div>;
}

function StoryMedia({ point }: { point: NewsGeoPoint | Article }) {
  // Unlinked pins still show their supplied picture. A marker ID is not
  // a Global Feed article ID and cannot authorize a lookup for missing media.
  const unlinkedPin = 'locationName' in point && !point.canonicalArticleId && !point.sourceArticleIds?.length;
  const publication = unlinkedPin ? { ...point, id: undefined } : point;
  const {src,anchor,fail}=usePublisherPhoto<HTMLSpanElement>(publication,{small:true,settleMs:170});
  if(!src)return <span ref={anchor} aria-hidden="true" style={{position:'absolute',width:1,height:1,pointerEvents:'none'}}/>;
  return <span ref={anchor} className="map-geo-media"><img src={src} alt="" loading="lazy" decoding="async" fetchPriority="low" referrerPolicy="no-referrer" onError={fail}/></span>;
}
function PinToBoard({ pins, source, title }: { pins?: CardControls; source?: string; title: string }) {
  if (!pins || !source || !isCardSource(source)) return null;
  const pinned = pins.cards.some(pin => pin.source === source);
  const label = widgetLabels[sourceKind(source)];
  const action = pinned ? 'Unpin ' + label + ' from ' : 'Pin ' + label + ' to ';
  return <button type="button" className="map-geo-pin" aria-pressed={pinned} title={action + pins.name}
    aria-label={action + pins.name + ' · ' + title} disabled={pins.disabled}
    onClick={() => pins.set(source, pinned ? 'remove' : 'add')}>{pinned ? <PinOff size={14}/> : <Pin size={14}/>}</button>;
}

type CardActions = { pins?: CardControls; onSelect(point: NewsGeoPoint): void; onFly(point: NewsGeoPoint): void; onReader(point: NewsGeoPoint, from?: MapReadingFrom): void; openingKey?: string; readerBlocked: boolean;
  situation?: GeoFeedSituation;
};
/** One located story as a row: its photo, its headline, then where, when and who. Fly and Reader stand at the right; the
 * row itself opens the story's card on the map (its summary, evidence and links). */
const GeoStoryCard = memo(function GeoStoryCard({ point, front, full, actions }: { point: NewsGeoPoint; front?: boolean; /** With its summary and tags: the wide feed has room for them. */ full?: boolean; actions: CardActions }) {
  const summary = full ? sentencesWithin(point.summary, 220) : '';
  const recorded = newsPointRecordedDate(point), date = recorded?.includes('T') ? newsMapDate(Date.parse(recorded)) : null;
  const key = String(point.id || point.url || point.title).trim();
  const opening = actions.openingKey === key;
  const hashtags = newsMapHashtags(point.tags);
  const situation = actions.situation;
  const verified = situation?.verified(point);
  const markingBlocked = !!(situation?.busy || situation?.reporting || situation?.unavailable);
  const outside = situation?.context?.related.includes(point);
  const verifiable = situation && !situation.unavailable && situation.checkable(point) && (verified || (isVerifiableSituationStory(point) && matchesSituationStory(point, situation.scene.watch)));
  return <article className="map-geo-card" data-private-story={point.privateSourceType || undefined} data-priority={point.priority} data-front={front || undefined} data-verifiable={verifiable || undefined}>
    <button type="button" className="map-geo-story" aria-label={`Show location details: ${point.title}`} onClick={() => actions.onSelect(point)}>
      <StoryMedia point={point}/>
      <span className="map-geo-story-copy">
        {outside && <small className="map-context-label">Outside the area · Related reporting</small>}
        <strong className="map-geo-title">{point.title}</strong>
        {summary && summary !== point.title && <span className="map-geo-summary">{summary}</span>}
        <span className="map-geo-meta"><span className="map-geo-location" title={(point.geoEvidence || []).join(' · ') || undefined}>{point.locationName}{point.pinned ? ' (pinned)' : newsMapIsApproximate(point) ? ' (approximate)' : ''}</span>
          {recorded ? <time dateTime={recorded} title={date?.toLocaleString() || recorded}>{date ? storyTime(date) : recorded}</time> : <span>Date not recorded</span>}
          {date && Date.now() - date.getTime() > 24 * HOUR ? <span>Earlier reporting</span> :
            date && point.priority !== 'normal' && <span className="map-geo-priority">{point.priority === 'breaking' ? 'Breaking' : 'Developing'}</span>}
          <span>{shownPublisher({ source: point.source, url: point.url })}</span>{(point.sourceCount || 0) > 1 && <span>{point.sourceCount} linked sources</span>}
          {verifiable && <span className="map-geo-status" data-status={verified ? 'verified' : 'reported'}>
            {verified ? <><ShieldCheck size={13} aria-hidden="true"/>Verified by you</> : <><Newspaper size={13} aria-hidden="true"/>Reported</>}
          </span>}
        </span>
        {full && hashtags.length > 0 && <span className="map-geo-tags" title={hashtags.join(' ')}>{hashtags.slice(0,2).map(tag => <span key={tag}>{tag}</span>)}{hashtags.length > 2 && <span>+{hashtags.length - 2}</span>}</span>}</span>
    </button>
    <div className="map-geo-actions">
      <PinToBoard pins={actions.pins} source={!point.privateSourceType && situation && matchesSituationStory(point, situation.scene.watch) ? point.canonicalArticleId : undefined} title={point.title}/>
      {verifiable && <button type="button" className="map-geo-verify" aria-pressed={verified} aria-disabled={markingBlocked}
        title={verified ? 'Clear the verified mark' : 'Mark verified for this situation after checking the source'}
        aria-label={`${verified ? 'Clear verified mark' : 'Mark verified'}: ${point.title}`}
        onClick={() => { if (!markingBlocked) situation.onVerify(point); }}><ShieldCheck size={15} aria-hidden="true"/></button>}
      <button type="button" title="Fly to this place" aria-label={`Fly to ${point.locationName}: ${point.title}`} onClick={() => actions.onFly(point)}><Target size={14}/></button>
      <button type="button" disabled={!point.url || actions.readerBlocked} title={!point.url ? 'No article address' : opening ? 'Opening Reader' : actions.readerBlocked ? 'Reader is opening. Wait a moment.' : 'Open in Reader'} aria-label={`Reader: ${point.title}`} onClick={() => actions.onReader(point)}>{opening ? <RefreshCw size={14} className="animate-spin"/> : <Newspaper size={14}/>}</button>
    </div>
  </article>;
});
const ReportedEventCard = memo(function ReportedEventCard({ point, actions }: { point: NewsGeoPoint; actions: CardActions }) {
  const recorded = newsPointRecordedDate(point);
  const date = recorded?.includes('T') ? new Date(recorded) : null;
  return <article className="map-geo-card" data-event-report data-priority={point.priority}>
    <button type="button" className="map-geo-story" aria-label={`Show report details: ${point.title}`} onClick={() => actions.onSelect(point)}>
      <StoryMedia point={point}/>
      <span className="map-geo-story-copy">
        <span className="map-geo-meta">
          <span className="map-geo-priority">{point.priority === 'breaking' ? 'Breaking' : 'Developing'}</span>
          {recorded ? <time dateTime={recorded} title={date?.toLocaleString() || recorded}>{date ? storyTime(date) : recorded}</time> : <span>Date not recorded</span>}
        </span>
        <strong className="map-geo-title">{point.title}</strong>
        <span className="map-geo-meta">
          <span>{shownPublisher({ source: point.source, url: point.url })}</span>
          <span className="map-geo-location" title="Place named in the report">{point.locationName}</span>
        </span>
      </span>
    </button>
    <div className="map-geo-actions">
      <button type="button" title="Fly to named place" aria-label={`Fly to ${point.locationName}: ${point.title}`} onClick={() => actions.onFly(point)}><Target size={14}/></button>
      <button type="button" disabled={!point.url || actions.readerBlocked} title="Open in Reader" aria-label={`Reader: ${point.title}`} onClick={() => actions.onReader(point)}><Newspaper size={14}/></button>
    </div>
  </article>;
});

/** A story in a chosen topic that names no place: listed as unplaced (no place is guessed) and opened in Reader. */
function UnplacedStoryCard({ article, sourceArea, onFly, onOpen }: {
  article: Article; sourceArea?: MediaSourceArea; onFly?(item: GeoFlyItem): void; onOpen(article: Article): void;
}) {
  const area = areaPlace(sourceArea, 'publisher-country');
  const published = article.pubDate ? new Date(article.pubDate) : null;
  const date = published && Number.isFinite(published.getTime()) ? published : null;
  return <article className="map-geo-card" data-unplaced data-location={area?.basis}>
    <button type="button" className="map-geo-story" title="Open in Reader" onClick={() => onOpen(article)}>
      <StoryMedia point={article}/>
      <span className="map-geo-story-copy"><strong className="map-geo-title">{article.title}</strong>
        <span className="map-geo-meta"><span className="map-geo-location is-unplaced" title="The story’s location is unknown.">{area ? `Publisher · ${area.label}` : 'Location unknown'}</span>{date && <time dateTime={date.toISOString()} title={date.toLocaleString()}>{storyTime(date)}</time>}<span>{shownPublisher(article)}</span></span></span>
    </button>
    {area && onFly && <div className="map-geo-actions"><button type="button" title="View publisher country"
      aria-label={`Fly to ${area.label} (publisher country): ${article.title}`}
      onClick={() => onFly({ kind: 'story', title: article.title, source: shownPublisher(article), place: area,
        url: article.link || article.url, image: article.image })}><Target size={14}/></button></div>}
  </article>;
}

type GeoFeedTab = GeoMediaKind | 'events' | null;
const MEDIA_TABS: ReadonlyArray<[GeoFeedTab, string]> = [[null, 'Stories'], ['events', 'Events'], ['watch', 'Watch'], ['radio', 'Radio'], ['social', 'Social']];
const MEDIA_WORD: Record<GeoMediaKind, string> = { watch: 'videos', radio: 'stations', social: 'posts' };
const MEDIA_ICON: Record<GeoMediaKind, typeof Play> = { watch: Play, radio: Play, social: MessageSquare };
/** One video, station or post: its picture, who and when, its words, and where it is on the map and on what basis. */
function GeoMediaCard({ item, pins, locating, onFly, onOpen }: { pins?: CardControls; item: GeoMediaItem; locating?: boolean; onFly(item: GeoMediaItem): void; onOpen(item: GeoMediaItem): void }) {
  const [failed, setFailed] = useState(false);
  const date = item.at ? new Date(item.at) : null, when = date && Number.isFinite(date.getTime()) ? date : null;
  const Icon = MEDIA_ICON[item.kind];
  const area = item.place?.basis.endsWith('-country');
  const source = item.kind === 'radio' ? 'Station' : item.kind === 'watch' ? 'Channel' : 'Publisher';
  const where = !item.place ? (locating ? 'Checking location…' : 'Location unknown')
    : area ? `${source} · ${item.place.label}` : item.place.basis === 'station' ? `Listed in ${item.place.label}` : item.place.label;
  const basis = !item.place ? (locating ? 'Checking the words for places' : 'No reliable location available')
    : area ? item.kind === 'radio' ? 'Station country only. No exact coordinates were listed.' : `Country of the ${source.toLowerCase()}. The event location is unknown.`
    : item.place.basis === 'station' ? 'The station’s listed location.' : 'A place named in the report.';
  const open = item.kind === 'watch' ? 'Watch in Global Feed' : item.kind === 'radio' ? 'Listen here (keeps playing in the dock)' : 'Read in Global Feed';
  return <article className="map-geo-card" data-media={item.kind} data-location={item.place?.basis} data-unplaced={item.place ? undefined : true}
    data-video-key={item.kind === 'watch' ? item.seenId : undefined} data-post-id={item.kind === 'social' ? item.seenId : undefined}>
    <button type="button" className="map-geo-story" aria-label={`${open}: ${item.title}`} onClick={() => onOpen(item)}>
      {item.image && !failed && <span className="map-geo-media" data-kind={item.kind}><img src={item.image} alt="" loading="lazy" decoding="async" fetchPriority="low" referrerPolicy="no-referrer" onError={() => setFailed(true)}/></span>}
      <span className="map-geo-story-copy"><strong className="map-geo-title">{item.title}</strong>
        <span className="map-geo-meta"><span className={`map-geo-location${item.place ? '' : ' is-unplaced'}`} title={basis}>{where}</span>{item.live ? <b className="map-geo-live">Live</b> : when && <time dateTime={when.toISOString()} title={when.toLocaleString()}>{storyTime(when)}</time>}<span>{item.source}</span></span></span>
    </button>
    <div className="map-geo-actions">
      <PinToBoard pins={pins} source={item.station ? 'radio:radio-browser:' + item.station.id : item.key} title={item.title}/>
      {item.place && <button type="button" title={area ? `View ${source.toLowerCase()} country` : 'Fly to this place'} aria-label={`Fly to ${item.place.label}${area ? ' (' + source.toLowerCase() + ' country)' : ''}: ${item.title}`} onClick={() => onFly(item)}><Target size={14}/></button>}
      <button type="button" title={open} aria-label={`${item.kind === 'radio' ? 'Play' : open}: ${item.title}`} onClick={() => onOpen(item)}><Icon size={14}/></button>
      {item.url && <a href={item.url} target="_blank" rel="noreferrer noopener" title="Open the original" aria-label={`Open the original: ${item.title}`}><ExternalLink size={13}/></a>}</div>
  </article>;
}

/** The topic, niche and keyword scope that was World Map's separate left Feed panel (owner, 17 Dec 2026: "if there's
 * any function from the left panel, then add it to live geo feed and remove the left one"). */
function GeoFeedScopeBar({ open, scope, media, onMedia, filter, onFilter }: { /** The topics and the search are shown. */ open: boolean; scope: ReturnType<typeof useGeoFeedScope>; media: GeoFeedTab; onMedia(kind: GeoFeedTab): void; filter: string; onFilter(text: string): void }) {
  const searchingStories = !media;
  const [draft, setDraft] = useState(searchingStories ? scope.search : filter);
  useEffect(() => { setDraft(searchingStories ? scope.search : filter); }, [media, scope.search]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = (text: string) => searchingStories ? scope.setSearch(text) : onFilter(text.trim().slice(0, 80));
  const field = media === 'events' ? 'Search reported events' : media ? `Search these ${MEDIA_WORD[media]}` : `Search ${scope.topic ? scope.niche?.label || scope.topic.label : 'every topic'}`;
  return <div className="map-geo-scope" data-media={media || undefined}>
    <nav className="map-geo-tabs ge-tabs" aria-label="Geo Feed media">{MEDIA_TABS.map(([kind, label]) => <button key={label} type="button" className="ge-tab" aria-pressed={media === kind} onClick={() => onMedia(kind)}>{label}</button>)}</nav>
    {open && media !== 'events' && media !== 'radio' && media !== 'social' && <nav className="map-geo-chips" aria-label="Geo Feed topics">
      <button type="button" aria-pressed={!scope.topic} onClick={() => scope.chooseTopic('')}>{media ? 'World' : 'Located now'}</button>
      {scope.topics.map(item => <button key={item.id} type="button" aria-pressed={item.id === scope.topic?.id} onClick={() => scope.chooseTopic(item.id)}>{item.label}</button>)}
    </nav>}
    {open && !media && scope.topic && scope.topic.niches.length > 0 && <nav className="map-geo-chips map-geo-niches" aria-label={`${scope.topic.label} niches`}>
      <button type="button" aria-pressed={!scope.niche} onClick={() => scope.chooseNiche('')}>All {scope.topic.label}</button>
      {scope.topic.niches.map(item => <button key={item.id} type="button" aria-pressed={item.id === scope.niche?.id} onClick={() => scope.chooseNiche(item.id)}>{item.label}</button>)}
    </nav>}
    {open && <form className="map-geo-search" role="search" onSubmit={event => { event.preventDefault(); submit(draft); }}>
      <Search size={13} aria-hidden="true"/>
      <input aria-label={field} spellCheck={false} value={draft} onChange={event => { setDraft(event.target.value); if (media) onFilter(event.target.value.trim().slice(0, 80)); }} placeholder={field}/>
      {(draft || (searchingStories ? scope.search : filter)) && <button type="button" aria-label="Clear the search" onClick={() => { setDraft(''); submit(''); }}><X size={12}/></button>}
    </form>}
  </div>;
}

/** Why the list has no story: they are being read, a read failed, a shared filter hides them, or none names a place. */
export type GeoFeedWait = { state: 'reading' | 'failed' | 'empty' } & { loaded?: number; scope?: string; act?(): void } | { state: 'filtered'; loaded: number; scope?: string; act(): void };
/** Each reason in its own words, with the one step that ends it. Before, all four said "Waiting for located reporting"
 * (owner, 22 Dec 2026: "this never loads in"). */
function NoStories({ wait, situation }: { wait?: GeoFeedWait; situation?: GeoFeedSituation }) {
  if (!wait && situation?.focus) return <div className="map-panel-empty" role="status">
    <Newspaper size={24} aria-hidden="true"/>
    <p>No loaded story matches {situation.scene.watch.words.length ? 'the saved area and words' : 'the saved area'}.</p>
    <button type="button" className="ge-btn" onClick={() => situation.onFocus(false)}>Show all located stories</button>
  </div>;
  if (!wait) wait = { state: 'empty' };
  if (wait.state === 'reading') return <LoadingSkeleton label="Reading located stories" shape="rows" count={6} height={76} className="map-geo-reading"/>;
  return <div className="map-panel-empty" role={wait.state === 'failed' ? 'alert' : 'status'}><Newspaper size={24} aria-hidden="true"/>
    <p>{wait.state === 'failed' ? 'The stories could not be read.' : wait.state === 'filtered' ? `None of the ${wait.loaded.toLocaleString()} stories ${wait.scope ? `is about “${wait.scope}”` : 'belongs to the open investigation'}.` : 'No story names a place right now.'}</p>
    {wait.act && <button type="button" className="ge-btn" onClick={wait.act}>{wait.state === 'filtered' ? 'Show all stories' : 'Try again'}</button>}</div>;
}

/** Owner, 4 Dec 2026: "the actual sidebar can expand leftwards so you can search. It's like a mini global feed"; and
 * 17 Dec 2026: the Geo Feed expands to the left of the screen, and World Map's separate left Feed panel is removed.
 * `wide` widens the right rail toward the left (the parent owns the rail's width); the stories then sit in two columns. */
export type GeoFeedSituation = Parameters<typeof SituationBrief>[0] & { verified(point: NewsGeoPoint): boolean; checkable(point: NewsGeoPoint): boolean; onVerify(point: NewsGeoPoint): void };
export default function LiveGeoFeed({ points, focusedSocial, pins, layerPicks, onStartSituation, wait, refreshing, onRefresh, onSelect, onFly, onReader, openingKey, readerBlocked, wide = false, onWideChange, onFlyMedia, onOpenMedia, onOpenFeed, situation, showFeedRequest, railVisible = true }: {
  focusedSocial?: import('../useSituationDisplay').SituationDisplay['social'];
  layerPicks?: ReactNode;
  onStartSituation?(draft: SituationStart): void;
  pins?: CardControls;
  points: readonly NewsGeoPoint[]; wait?: GeoFeedWait; refreshing: boolean; onRefresh(): void; onSelect(point: NewsGeoPoint): void;
  onFly(point: NewsGeoPoint): void; onReader(point: NewsGeoPoint, from?: MapReadingFrom): void; openingKey?: string; readerBlocked: boolean;
  wide?: boolean; onWideChange?(wide: boolean): void;
  /** Flies the camera to a video's, post's or station's place. */ onFlyMedia?(item: GeoFlyItem): void;
  /** Opens the medium in Global Feed (Watch, Radio or Social). */ onOpenMedia?(item: GeoMediaItem): void;
  /** Opens Global Feed itself. */ onOpenFeed?(): void;
  /** The watched situation (owner, 27 Dec 2026): its brief leads the feed, and each story can be marked verified. When
   * it is focused, `points` are already the situation's stories. */ situation?: GeoFeedSituation;
  /** An explicit Show in Live Geo Feed from the toolbar, including when the same situation is already active. */
  showFeedRequest?: number;
  railVisible?: boolean;
}) {
  const [visibleCount, setVisibleCount] = useState(60);
  const [chosen, setChosen] = useState<GeoFeedWindow | null>(null), scroll = useRef<HTMLDivElement>(null);
  const scope = useGeoFeedScope(), openInReader = useOpenArticleInReader();
  const [tab, setTab] = useState<GeoFeedTab>(null), [mediaFilter, setMediaFilter] = useState('');
  const eventsOpen = tab === 'events';
  const mediaKind = tab === 'events' ? null : tab;
  const eventRows = useMemo(() => eventsOpen ? keyReportedEvents(points, mediaFilter) : [], [eventsOpen, points, mediaFilter]);
  const eventVisible = eventRows.slice(0, visibleCount);
  const controls = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLDivElement>(null);
  const [activityOpen, setActivityOpen] = useState(false);
  const [searchAsked, setSearchAsked] = useState(false);
  const situationId = situation?.scene.id;
  const waiting = !!(situation?.focus && situation.unavailable);
  const position = useRef(0);
  const resumePosition = useRef(false);
  const focusedRequest = useRef(showFeedRequest);
  // A controller may open an inert rail one render after requesting the brief.
  useLayoutEffect(() => {
    if (!situationId || !railVisible || focusedRequest.current === showFeedRequest) return;
    focusedRequest.current = showFeedRequest;
    if (!controls.current?.closest('main')?.querySelector('.world-scenes-panel')) {
      controls.current?.querySelector<HTMLElement>('.map-situation')?.focus({ preventScroll: true });
    }
  }, [situationId, showFeedRequest, railVisible]);
  useLayoutEffect(() => {
    if (!situationId) return;
    setTab(null);
    setMediaFilter('');
    setSearchAsked(false);
    scope.chooseTopic('');
    scope.setSearch('');
    controls.current?.scrollTo({ top: 0 });
    navigation.current?.scrollTo({ top: 0 });
    setActivityOpen(false);
    // The hook returns new action references on every render. Only a new watch or explicit request resets the scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [situationId, showFeedRequest]);
  useLayoutEffect(() => {
    setChosen(null);
    setVisibleCount(60);
    position.current = 0;
    scroll.current?.scrollTo({ top: 0 });
  }, [situationId, situation?.focus, showFeedRequest, tab]);
  useLayoutEffect(() => {
    if (waiting) resumePosition.current = true;
    else if (resumePosition.current && scroll.current && scroll.current.scrollHeight > scroll.current.clientHeight) {
      scroll.current.scrollTop = position.current;
      resumePosition.current = false;
    }
  }, [waiting, points, visibleCount]);
  // Only a direct choice may send a watched country to the public directory.
  // Keep this transient selection separate from the saved watch and its private terms.
  const [directory, setDirectory] = useState<{ scene: string; code: string }>();
  const countries = useMemo(() => mediaKind === 'radio' && railVisible && situation?.focus && !situation.unavailable
    ? new Map(watchPlaces(situation.scene.watch).map(place => [place.countryCode, place.country]))
    : new Map<string, string>(), [mediaKind, railVisible, situation?.focus, situation?.unavailable, situation?.scene.watch]);
  // Updating a pin temporarily revalidates the same scene. Keep the already requested
  // directory page in place during that check, without accepting a new query or showing it.
  const sameDirectory = directory && directory.scene === situationId && mediaKind === 'radio' && railVisible;
  const country = sameDirectory && (countries.has(directory.code) || situation?.unavailable) ? directory.code : '';
  useEffect(() => { if (directory && !country) setDirectory(undefined); }, [country, directory]);
  const scopedSocial = mediaKind === 'social' && situation?.focus && !situation.unavailable && focusedSocial?.kind === 'social'
    ? focusedSocial : undefined;
  const generalMedia = useGeoFeedMedia(scopedSocial || (waiting && !sameDirectory) ? null : mediaKind, feedCategoryForTopic(scope.topic, 'WORLD'), country);
  const media = scopedSocial ?? generalMedia;
  const mediaShown = useMemo(() => {
    const words = mediaFilter.toLowerCase();
    return situation?.unavailable ? [] : media.items.filter(item => (!situation?.focus || (!situation.unavailable && matchesSituationMedia(item, situation.scene.watch))) &&
      (!words || `${item.title} ${item.source} ${item.place?.label || ''}`.toLowerCase().includes(words)));
  }, [media.items, mediaFilter, situation?.focus, situation?.unavailable, situation?.scene.watch]);
  // Videos and posts that were on screen join Unified Memory with their places, the same rule as Watch and Social.
  useSeenRecords(scroll, mediaKind === 'watch' ? mediaShown : undefined, { endpoint: VIDEO_SEEN_ENDPOINT, attribute: 'data-video-key' });
  useSeenRecords(scroll, mediaKind === 'social' ? mediaShown : undefined, { endpoint: '/api/social/bluesky/seen', attribute: 'data-post-id' });
  // The stories of the chosen hours come to the front, newest first; the rest follow.
  const { ordered, front } = useMemo(() => {
    const newest = [...points].sort((a, b) => {
      const time = (point: NewsGeoPoint) => Date.parse(newsPointRecordedDate(point) || '') || 0;
      return time(b) - time(a);
    });
    if (!chosen) return { ordered: newest, front: 0 };
    const inside = newest.filter(point => newsPointRecordedDate(point) && point.timestamp >= chosen.from && point.timestamp < chosen.to), held = new Set(inside);
    return { ordered: [...inside, ...newest.filter(point => !held.has(point))], front: inside.length };
  }, [points, chosen]);
  useEffect(() => { scroll.current?.scrollTo({ top: 0 }); }, [chosen, scope.scoped, scope.feed.key, tab]);
  // A first page bounds image decoding; every loaded record remains reachable.
  const visible = ordered.slice(0, Math.max(visibleCount, front));
  const leadCount = situation?.focus && !chosen && railVisible ? Math.min(2, visible.length) : 0;
  const isWide = wide && Boolean(onWideChange);
  // Topics and search open from the header; they stay while they narrow the list, and always where there is room for them.
  const narrowed = (!eventsOpen && scope.scoped) || Boolean(mediaFilter), searchOpen = searchAsked || narrowed || isWide;
  useLayoutEffect(() => {
    if (searchAsked && !isWide) navigation.current?.querySelector<HTMLInputElement>('.map-geo-search input')?.focus();
  }, [searchAsked, isWide]);
  // Topic searches resolve their own places. Use the same test as the map wire, including when opening Reader.
  const loadedRows = scope.current ? scope.feed.rows : [];
  const matches = situation && !situation.unavailable ? loadedRows.filter(row => row.point && matchesSituationStory(row.point, situation.scene.watch)) : [];
  const scopedRows = waiting ? [] : situation?.focus ? matches : loadedRows;
  // The reader goes on through the rows as they stand here.
  const readingFrom: MapReadingFrom = eventsOpen
    ? { label: 'Reported events', items: () => readable(eventVisible.map(point => newsReaderArticle({ newsGeoPoint: point }))) }
    : scope.scoped
    ? { label: scope.label, items: () => readable(scopedRows.map(({ article, point }) => point ? newsReaderArticle({ newsGeoPoint: point }) : unplacedStory(article))) }
    : { label: 'Live Geo Feed', items: () => readable(visible.map(point => newsReaderArticle({ newsGeoPoint: point }))) };
  // A moving globe updates the host even when none of the stories changed.
  // Keep row props stable, but dispatch through the latest committed handlers
  // so Reader sees the current topic, order and page after a refresh.
  const handlers = useRef({ onSelect, onFly, onReader, readingFrom });
  useLayoutEffect(() => { handlers.current = { onSelect, onFly, onReader, readingFrom }; });
  const actions = useMemo<CardActions>(() => ({
    onSelect: point => handlers.current.onSelect(point),
    onFly: point => handlers.current.onFly(point),
    onReader: point => handlers.current.onReader(point, handlers.current.readingFrom),
    openingKey, readerBlocked, situation, pins,
  }), [openingKey, readerBlocked, situation, pins]);
  const placed = scopedRows.filter(row => row.point).length;
  const located = mediaShown.filter(item => item.place?.basis === 'words' || item.place?.basis === 'station').length;
  const areas = mediaShown.filter(item => item.place?.basis.endsWith('-country')).length;
  const breakdown = mediaKind ? [
    `${located} ${mediaKind === 'radio' ? 'with station coordinates' : 'with a place in the report'}`,
    `${areas} with a source country only`, `${mediaShown.length - located - areas} without a location`
  ].join(' · ') : undefined;
  const busy = eventsOpen ? refreshing : mediaKind ? media.status === 'loading' : scope.scoped ? !scope.current || scope.feed.status === 'loading' : refreshing;
  const check = eventsOpen ? 'Refresh reported events' : mediaKind ? `Refresh ${MEDIA_WORD[mediaKind]}` : scope.scoped ? 'Refresh these stories' : 'Refresh Flash Wire';
  const count = eventsOpen ? `${eventRows.length} priority reports` : mediaKind ? (mediaShown.length ? `${mediaShown.length} ${mediaShown.length === 1 ? MEDIA_WORD[mediaKind].slice(0, -1) : MEDIA_WORD[mediaKind]}` : '')
    : scope.scoped ? (scope.current && scope.feed.status === 'ready' ? `${placed} of ${scopedRows.length} placed` : '') : !points.length ? '' : `${points.length.toLocaleString()} ${points.length === 1 ? 'story' : 'stories'}`;
  const summary = count ? [count, breakdown].filter(Boolean).join(' · ') : undefined;
  return <section className="world-map-glass map-geo-panel" aria-label="Live Geo Feed" aria-description={summary} data-wide={isWide || undefined}>
    <header className="map-panel-heading" data-compact>
      <div className="map-panel-title"><h3 title={summary}>Live Geo Feed</h3></div>
      <div className="map-panel-header-actions">
      {situation && !eventsOpen && !mediaKind && !scope.scoped && points.length > 0 && <button type="button" aria-label="Hourly activity" title="Located stories in the last 24 hours" aria-expanded={activityOpen}
        onClick={() => { setActivityOpen(open => !open); setChosen(null); }}><ChartColumn size={15}/></button>}
      {!isWide && <button type="button" aria-expanded={searchOpen} disabled={narrowed} onClick={() => setSearchAsked(open => !open)} title={searchOpen ? 'Hide topics and search' : 'Topics and search'} aria-label="Topics and search"><Search size={14}/></button>}
      <button type="button" onClick={eventsOpen ? onRefresh : mediaKind ? media.refresh : scope.scoped ? scope.refresh : onRefresh} disabled={busy} title={eventsOpen || mediaKind ? check : 'Check for new stories now'} aria-label={check}><RefreshCw size={14} className={busy ? 'animate-spin' : ''}/></button>
      {onWideChange && <button type="button" onClick={() => onWideChange(!isWide)} aria-pressed={isWide} title={isWide ? 'Return the Geo Feed to the side' : 'Expand the Geo Feed to the left'} aria-label={isWide ? 'Return the Geo Feed to the side' : 'Expand the Geo Feed to the left'}>{isWide ? <ChevronsRight size={15}/> : <ChevronsLeft size={15}/>}</button>}</div></header>
    <div ref={controls} className="map-geo-controls">
      {situation && <Suspense fallback={null}><SituationBrief key={situationId} {...situation}
        widgets={pins && <WidgetShelf pins={pins} key={pins.sceneId} points={points} media={situation.context?.pinnedMedia}/>}
        onFocus={situation.onFocus}
        inArea={situation.inArea}/></Suspense>}
      {situation && !situation.unavailable && scope.scoped && !mediaKind && !eventsOpen && <p className="map-geo-division" role="status">
        {scope.current && scope.feed.status === 'ready' && `${matches.length} matches in these results. `}
        The brief and report use all matching stories loaded on the map.
      </p>}
    </div>
    <div ref={navigation} className="map-geo-navigation">
      <GeoFeedScopeBar open={searchOpen} scope={scope} media={tab}
        onMedia={kind => { setTab(kind); setMediaFilter(''); }} filter={mediaFilter} onFilter={setMediaFilter}/>
      {!eventsOpen && !mediaKind && !scope.scoped && (!situation || activityOpen) && <GeoFeedPulse points={points} chosen={chosen} onChoose={setChosen}/>}
    </div>
    <div ref={scroll} className="map-geo-scroll custom-scrollbar" onScroll={event => {
      if (!waiting && !resumePosition.current) position.current = event.currentTarget.scrollTop;
    }}>
      {!eventsOpen && !waiting && !chosen && (!mediaKind || mediaKind === 'social') && !scope.scoped && !mediaFilter &&
        <GroundCoverage stories={mediaKind ? noStories : points}
          media={mediaKind ? mediaShown : situation?.focus && focusedSocial?.kind === 'social' ? focusedSocial.items : noPosts}
          onStory={actions.onReader} onLocate={actions.onFly} onPost={item=>onOpenMedia?.(item)} onLocatePost={item=>onFlyMedia?.(item)}/>}
      {waiting ? null : eventsOpen ? <>
        <p className="map-geo-division">Priority reports, newest first. Named places may differ from event locations.</p>
        {!eventRows.length && (points.length ? <p className="map-geo-division" role="status">{mediaFilter ? 'No priority reports match your search.' : 'No priority reports are loaded.'}</p> : <NoStories wait={wait} situation={situation}/>)}
        {eventVisible.map(point => <ReportedEventCard key={point.id} point={point} actions={actions}/>)}
        {eventVisible.length < eventRows.length && <button className="map-geo-more" onClick={() => setVisibleCount(value => value + 60)}>Show more · {eventRows.length - eventVisible.length} remaining</button>}
      </> : mediaKind ? <>
        {situation?.focus && <p className="map-geo-division" role="status">{situation.unavailable ? 'The saved situation is unavailable; media is hidden until it can be checked.' : mediaKind === 'radio' ? 'Stations listed in the watched area. A station’s location does not establish what it reports; watch words do not filter stations.' : 'Showing media with matching report text or a place named in the report.'}</p>}
        {countries.size > 0 && situationId && <div className="map-radio-directory" role="group" aria-label="Find local news stations">
          <small>Search Radio Browser by country code</small>
          {Array.from(countries, ([code, name]) => <button key={code} type="button" aria-pressed={country === code}
            onClick={() => setDirectory(country === code ? undefined : { scene: situationId, code })}>
            {country === code ? 'Clear directory search' : 'Find stations in ' + name}
          </button>)}
        </div>}
        {media.status === 'loading' && !media.items.length && <p className="map-geo-division" role="status">
          {mediaKind === 'radio' ? 'Finding news stations…' : `Reading ${MEDIA_WORD[mediaKind]}…`}</p>}
        {media.locating && situation?.focus && !mediaShown.length && <p className="map-geo-division" role="status">Checking the loaded reports for named places…</p>}
        {media.status === 'failed' && <p className="map-geo-division" role="alert">{media.error} <button type="button" className="map-geo-retry" onClick={media.refresh}>Retry</button></p>}
        {media.status === 'ready' && !mediaShown.length && !situation?.unavailable && <p className="map-geo-division">{mediaFilter ? `No ${MEDIA_WORD[mediaKind]} match “${mediaFilter}”${situation?.focus ? ' in this situation' : ''}.` : situation?.focus ? `No loaded ${MEDIA_WORD[mediaKind]} match this situation.` : `No ${MEDIA_WORD[mediaKind]} right now.`}</p>}
        {mediaShown.map(item => <GeoMediaCard key={item.key} pins={pins} item={item} locating={media.locating} onFly={entry => onFlyMedia?.(entry)} onOpen={entry => onOpenMedia?.(entry)}/>)}
      </> : scope.scoped ? <>
        {busy && !loadedRows.length && <p className="map-geo-division" role="status">Reading {scope.label} stories…</p>}
        {scope.current && (scope.feed.status === 'failed' || scope.feed.placesFailed) && <div className="map-panel-empty" role="alert">
          <p>{scope.feed.placesFailed ? 'Locations unavailable. Area matches may be incomplete.' : loadedRows.length ? 'Refresh failed. Showing earlier results.' : scope.feed.error}</p>
          <button type="button" className="ge-btn" onClick={scope.refresh}>Retry</button>
        </div>}
        {scope.current && scope.feed.status === 'ready' && !loadedRows.length && <p className="map-geo-division">No stories{scope.search ? ` mention “${scope.search}”` : ''} in {scope.label} right now.</p>}
        {scope.current && scope.feed.status === 'ready' && !scope.feed.placesFailed && loadedRows.length > 0 && situation?.focus && !matches.length &&
          <div className="map-panel-empty" role="status">
            <p>No result matches this situation among {loadedRows.length} loaded {loadedRows.length === 1 ? 'story' : 'stories'}.</p>
            <button type="button" className="ge-btn" onClick={() => situation.onFocus(false)}>Show all results</button>
          </div>}
        {scopedRows.map(({ article, point, sourceArea }) => point ? <GeoStoryCard key={article.id} point={point} full={isWide} actions={actions}/> : <UnplacedStoryCard key={article.id} article={article} sourceArea={sourceArea} onFly={onFlyMedia} onOpen={story => openInReader(story, readingFrom)}/>)}
      </> : <>
        {!situation && !chosen && onStartSituation && <SituationSuggestions points={points} onStart={onStartSituation}/>}
        {visible.slice(0, leadCount).map(point => <GeoStoryCard key={point.id} point={point} full={isWide} actions={actions}/>)}
        {situation?.focus && !chosen && railVisible && layerPicks}
        {situation?.context && <SituationSources key={situation.scene.id} context={situation.context}
          inArea={situation.inArea} onRead={article => openInReader(article, readingFrom)}/>}
        {chosen && <p className="map-geo-division" role="status">{front ? `${front.toLocaleString()} ${front === 1 ? 'story' : 'stories'} in these hours` : 'No located stories in these hours'}</p>}
        {visible.slice(leadCount).map((point, index) => <Fragment key={point.id}>{chosen && index === front && <p className="map-geo-division">Other stories</p>}<GeoStoryCard point={point} full={isWide} front={Boolean(chosen && index < front)} actions={actions}/></Fragment>)}
        {!points.length && <NoStories wait={wait} situation={situation}/>}
        {visible.length < points.length && <button className="map-geo-more" onClick={() => setVisibleCount(value => value + 60)}>Show more · {points.length - visible.length} remaining</button>}
      </>}
    </div>
    {onOpenFeed && <button type="button" className="map-geo-open-feed" onClick={onOpenFeed}><span>Open the full feed</span><ArrowUpRight size={15} aria-hidden="true"/></button>}
  </section>;
}
