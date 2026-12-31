import { DelayedReadStatus } from '../../../shared/ui/DelayedReadStatus';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useWidgetInView } from '../../../platform/widgets/inView';
import { useReportEmpty, useWidgetRead } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { useForYouStore } from '../../../store/useForYouStore';
import { CURATED_CHANNELS, type VideoItem } from '../shared/videoFeed';
import { videoForResearch } from '../shared/youtubeRetention';
import { VideoPlayer } from '../ui/video/VideoPlayer';
import { readVideos, VIDEO_SEEN_ENDPOINT } from '../ui/video/videoClient';
import { ago, durationText, videoByline } from '../ui/video/videoFormat';
import { rankVideosForYou } from '../ui/video/videoRanking';
import { reportSeen } from '../ui/useSeenRecords';
import { keepVideoChoice, readVideoChoice, VIDEO_SUBJECTS, videoCategoryToRead, videoChoiceLabel, videosOfChoice, type VideoChoice } from './videoChoice';

/** Videos on the overview (22 Dec 2026): the newest from the same public channels as Watch, one large and playable in
 * place, the next ones beside it. A video starts without sound; the player's own control turns it on. The line's menu
 * chooses a subject or single channels. Reading the list is free; a player loads only when a video is played. */
type Row = Pick<VideoItem, 'schema' | 'key' | 'platform' | 'platformId' | 'url' | 'title' | 'thumbnail' | 'channel' | 'publishedAt' | 'live' | 'duration' | 'stats' | 'liveDetails' | 'media' | 'categories' | 'source' | 'licence' | 'embeddable' | 'apiObservation' | 'retention' | 'objectId'>;
const KEPT = 40;
const small = (item: VideoItem): Row => ({ schema: item.schema, key: item.key, platform: item.platform, platformId: item.platformId, url: item.url, title: item.title, thumbnail: item.thumbnail, channel: item.channel, publishedAt: item.publishedAt,
  live: item.live, duration: item.duration, stats: item.stats, liveDetails: item.liveDetails, media: item.media, categories: item.categories, source: item.source, licence: item.licence, embeddable: item.embeddable, apiObservation: item.apiObservation, retention: item.retention, objectId: item.objectId });
const whole = (row: Row): VideoItem => ({ description: '', hashtags: [], ...row });
// YouTube's normal thumbnail variants can be irreversibly flattened for portrait videos. The same ID's source
// aspect variant is available for some videos; try it once and keep both successes and failures in a bounded cache.
const thumbnailKey = (item: VideoItem) => `${item.key}:${item.thumbnail || ''}`;
const shortPage = (item: VideoItem) => item.platform === 'youtube' && /^https:\/\/(?:www\.)?youtube\.com\/shorts\//i.test(item.url);
const portraitRatio = 9 / 16, landscapeRatio = 16 / 9;
type Picture = { src: string; ratio: number };
const originalAspectPictures = new Map<string, Picture | null>();
function originalAspectUrl(item: VideoItem): string | undefined {
  if (item.platform !== 'youtube' || item.live === 'live' || item.live === 'upcoming' || !item.thumbnail) return;
  const match = /^https:\/\/i\d?\.ytimg\.com\/vi\/([\w-]{6,20})\/(?:hqdefault|mqdefault|sddefault|maxresdefault|hq720|default)\.jpg$/i.exec(item.thumbnail);
  if (!match || match[1] !== item.platformId) return;
  return item.thumbnail.replace(/[^/]+$/, 'oar2.jpg');
}
function keepOriginalAspect(id: string, picture: Picture | null) {
  originalAspectPictures.delete(id); originalAspectPictures.set(id, picture);
  if (originalAspectPictures.size > 160) originalAspectPictures.delete(originalAspectPictures.keys().next().value!);
}
function knownAspect(item: VideoItem, picture?: Picture) {
  return picture && (!shortPage(item) || picture.ratio <= 1) ? picture.ratio : shortPage(item) ? portraitRatio : landscapeRatio;
}
function VideoThumbnail({ item, onPicture }: { item: VideoItem; onPicture(image: Picture): void }) {
  const inView = useWidgetInView(), candidate = originalAspectUrl(item);
  const [fallback, setFallback] = useState(''), [failed, setFailed] = useState('');
  const kept = candidate ? originalAspectPictures.get(item.platformId) : undefined;
  const alternative = candidate && kept !== null && fallback !== candidate && (inView || kept) ? kept?.src || candidate : undefined;
  const src = alternative || (inView || kept !== undefined || !candidate ? item.thumbnail : undefined);
  const reject = () => {
    if (!candidate) return;
    keepOriginalAspect(item.platformId, null); setFallback(candidate);
  };
  return src && failed !== src ? <img key={src} src={src} style={{ visibility: 'hidden' }} alt="" loading="lazy" decoding="async" onError={() => {
    if (alternative) reject(); else setFailed(src);
  }} onLoad={event => {
    const image = event.currentTarget;
    if (!image.naturalWidth || !image.naturalHeight) return;
    const picture = { src, ratio: image.naturalWidth / image.naturalHeight };
    // Do not display a missing-image placeholder or misclassify a normal landscape image as portrait.
    if (alternative && (image.naturalWidth < 160 || picture.ratio > 1)) { reject(); return; }
    if (alternative) keepOriginalAspect(item.platformId, picture);
    image.style.visibility = 'visible';
    onPicture(picture);
  }} /> : null;
}

function ChoiceMenu({ choice, channels, onChange }: { choice: VideoChoice; channels: ReadonlyMap<string, string>; onChange(next: VideoChoice): void }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null), id = useId();
  useEffect(() => {
    if (!open) return;
    const view = root.current?.ownerDocument.defaultView || window;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); opener.current?.focus(); } };
    view.addEventListener('pointerdown', outside, true); view.addEventListener('keydown', escape, true);
    return () => { view.removeEventListener('pointerdown', outside, true); view.removeEventListener('keydown', escape, true); };
  }, [open]);
  // The list ends inside the window; what does not fit scrolls in it.
  const fit = (node: HTMLDivElement | null) => { if (node) node.style.maxHeight = `${Math.max(200, Math.min(380, (node.ownerDocument.defaultView || window).innerHeight - node.getBoundingClientRect().top - 16))}px`; };
  const names = [...channels].sort((a, b) => a[1].localeCompare(b[1]));
  const toggle = (channel: string) => onChange({ ...choice, channels: choice.channels.includes(channel) ? choice.channels.filter(item => item !== channel) : [...choice.channels, channel] });
  return <div ref={root} className="cw-choice">
    <button ref={opener} type="button" className="cw-link" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`Choose the videos: ${videoChoiceLabel(choice, channels)}`} onClick={() => setOpen(value => !value)}>{videoChoiceLabel(choice, channels)}<ChevronDown aria-hidden="true" /></button>
    {open && <div id={id} ref={fit} className="cw-choice-menu" role="group" aria-label="Videos to show"><div className="cw-choice-list">
      <div className="cw-choice-subjects">{VIDEO_SUBJECTS.map(subject => { const on = !choice.channels.length && choice.subject === subject.id;
        return <button type="button" key={subject.id} aria-pressed={on} onClick={() => { onChange({ subject: subject.id, channels: [] }); setOpen(false); opener.current?.focus(); }}><Check aria-hidden="true" />{subject.label}</button>; })}</div>
      <p>Only these channels</p>
      <div className="cw-choice-channels">{names.map(([channel, name]) => <button type="button" key={channel} aria-pressed={choice.channels.includes(channel)} onClick={() => toggle(channel)}><Check aria-hidden="true" />{name}</button>)}</div>
    </div></div>}
  </div>;
}

export default React.memo(function VideosWidget({ variant, onOpen, onEmpty, refreshKey = 0 }: FeatureWidgetProps) {
  // Older builds persisted complete video snapshots in widget display caches. These are rebuildable, never user records.
  useEffect(() => { try { for (const key of Object.keys(localStorage)) if (key.startsWith('gods-eye:widget-answer:videos:')) localStorage.removeItem(key); } catch { /* no local storage */ } }, []);
  const interests = useForYouStore(state => state.global);
  const [choice, setChoice] = useState(readVideoChoice), [playing, setPlaying] = useState('');
  const [aspects, setAspects] = useState<ReadonlyMap<string, Picture>>(() => new Map());
  const category = videoCategoryToRead(choice);
  const read = useWidgetRead<Row[]>(`videos:${category}`, async (signal, refresh) => (await readVideos(category, refresh, signal)).items.slice(0, KEPT * 2).map(small), { refreshKey, freshMs: 10 * 60_000, transient: true, refreshWhileVisible: true });
  const items = useMemo(() => {
    const found = videosOfChoice((read.value || []).map(whole), choice);
    return choice.subject === 'FOR_YOU' && !choice.channels.length ? rankVideosForYou(found, { topics: interests.topics, keywords: interests.keywords }).map(entry => entry.item)
      : found.sort((a, b) => Number(b.live === 'live') - Number(a.live === 'live') || b.publishedAt.localeCompare(a.publishedAt));
  }, [read.value, choice, interests.topics, interests.keywords]);
  const channels = useMemo(() => new Map([...CURATED_CHANNELS.map(channel => [channel.id, channel.name] as const), ...(read.value || []).map(item => [item.channel.id, item.channel.name] as const)]), [read.value]);
  // A playing video stays while the list is read again.
  const held = useRef<VideoItem | null>(null), lead = playing ? items.find(item => item.key === playing) || held.current : null;
  const next = items.filter(item => item.key !== lead?.key).slice(0, lead ? 4 : variant === 'detail' ? 6 : 3);
  const picture = (item: VideoItem) => aspects.get(thumbnailKey(item)) || (originalAspectUrl(item) ? originalAspectPictures.get(item.platformId) || undefined : undefined);
  const aspect = (item: VideoItem) => knownAspect(item, picture(item));
  const measure = (item: VideoItem, image: Picture) => {
    const key = thumbnailKey(item);
    setAspects(current => {
      const previous = current.get(key);
      if (previous?.ratio === image.ratio && previous.src === image.src) return current;
      const updated = new Map(current); updated.delete(key); updated.set(key, image);
      if (updated.size > KEPT * 2) updated.delete(updated.keys().next().value!);
      return updated;
    });
  };
  const playerAspect = lead ? lead.platform === 'youtube' && aspect(lead) > 1 ? landscapeRatio : aspect(lead) : landscapeRatio;
  // Keep the grid stable while individual thumbnails decode. The player still uses the measured aspect.
  const columns = !lead && next.length <= 3 ? next.map(item => `minmax(0,${Math.max(.65, Math.min(1.8, knownAspect(item)))}fr)`).join(' ') : undefined;
  useReportEmpty(read.value ? !items.length && !choice.channels.length : null, onEmpty);
  // A player is a page of its own: it goes when it leaves the view or the window is hidden, and the poster comes back.
  const inView = useWidgetInView(), stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!playing) return;
    const node = stage.current, view = node?.ownerDocument.defaultView;
    if (!inView || !node || !view) { setPlaying(''); return; }
    const observer = new view.IntersectionObserver(entries => { if (!entries[entries.length - 1].isIntersecting) setPlaying(''); });
    observer.observe(node);
    return () => observer.disconnect();
  }, [playing, inView]);
  const change = (value: VideoChoice) => { setChoice(value); keepVideoChoice(value); setPlaying(''); };
  const play = (item: VideoItem) => { held.current = item; setPlaying(item.key); reportSeen(VIDEO_SEEN_ENDPOINT, item.key); };
  const watch = (item?: VideoItem) => onOpen({ initialView: 'watch', ...(item ? { initialWatchFocus: videoForResearch(item) } : {}) });
  return <section className="cw-card cw-videos" aria-label="Videos widget">
    <WidgetHead title="Videos" onOpen={() => watch()} openLabel="Open Watch in Global Feed">{lead && <button type="button" autoFocus className="cw-link" onClick={() => setPlaying('')}>Close the player</button>}<ChoiceMenu choice={choice} channels={channels} onChange={change} /></WidgetHead>
    {!read.value ? read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>{read.problem}</WidgetProblem> : <div className="cw-video-pending"><DelayedReadStatus><WidgetWaiting label="Reading the newest videos" rows={1} height={226} /></DelayedReadStatus></div>
      : items.length ? <div className={lead ? 'cw-video-row' : 'cw-video-tiles'}>
        {lead && <div className="cw-video-lead">
          <div ref={stage} className="cw-video-stage" data-portrait={playerAspect < 1 || undefined} style={{ '--cw-video-aspect': playerAspect } as React.CSSProperties}><VideoPlayer key={lead.key} source={{ kind: 'video', item: { ...lead, thumbnail: picture(lead)?.src || lead.thumbnail } }} autoPlay muted /></div>
          <h3><button type="button" onClick={() => watch(lead)} aria-label={`Open in Watch: ${lead.title}`}>{lead.title}</button></h3>
          <p>{lead.channel.name}, {videoByline(lead)}</p>
        </div>}
        <ul className="cw-video-next" style={{ '--cw-video-columns': columns } as React.CSSProperties}>{next.map(item => { const length = item.live === 'none' || item.live === 'ended' || item.live === 'unknown' ? durationText(item.duration) : undefined;
          return <li key={item.key}><button type="button" onClick={() => play(item)} aria-label={`Play ${item.title}`}>
            <span className="cw-video-thumb" data-portrait={aspect(item) < 1 || undefined}><VideoThumbnail item={item} onPicture={image => measure(item, image)} />{(item.live === 'live' || length) && <b>{item.live === 'live' ? 'Live' : length}</b>}</span>
            <span><strong>{item.title}</strong><small>{[item.channel.name, item.live === 'none' || item.live === 'ended' || item.live === 'unknown' ? ago(item.publishedAt) : videoByline(item)].filter(Boolean).map((part, index, parts) => <span key={part}>{index < parts.length - 1 ? `${part}, ` : part}</span>)}</small></span>
          </button></li>; })}</ul>
      </div> : <p className="cw-quiet">No new video from {choice.channels.length ? 'these channels' : 'this subject'}.</p>}
  </section>;
});
