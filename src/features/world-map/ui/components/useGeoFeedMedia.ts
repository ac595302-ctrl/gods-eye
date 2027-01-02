import { useEffect, useRef, useState } from 'react';
import { useXReadingRevision } from '../../../global-feed/ui/xReading';
import { readMapSocialPage } from './mapSocialPage';
import type { MediaSourceArea } from '../../../../shared/mediaSourceArea';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import type { VideoCategory, VideoItem } from '../../../global-feed/shared/videoFeed';
import type { RadioStation } from '../../../global-feed/shared/radio';
import { readVideos } from '../../../global-feed/ui/video/videoClient';
import { stationList, radioLogoUrl, stationObservation } from '../../../global-feed/ui/radio/radioClient';
import { videoPlaceItem, socialPostPlaceItem, socialPostPlaceKey, stationListedPlace } from '../../runtime/geographic-data/mediaPlaces';
import { type ArticlePlaceResult, isCurrentArticlePlace } from '../../runtime/geographic-data/articlePlace';
import { fetchArticlePlaces } from '../articlePlaces';
import type { PlacePath } from '../../../../shared/placePath';

export type GeoMediaKind = 'watch' | 'radio' | 'social';
/** Where a medium is on the map, and on what basis: the place its words name, or (radio) where the station is listed. */
export type GeoMediaPlace = { label: string; lat: number; lng: number; basis: 'words' | 'station' | MediaSourceArea['basis']; approximate: boolean; placePath?: PlacePath; precision?: 'city' | 'region' | 'coordinates' };
export type GeoMediaItem = {
  key: string; kind: GeoMediaKind; title: string; source: string; at?: string; image?: string; url?: string; live?: boolean;
  place: GeoMediaPlace | null; objectId?: string; video?: VideoItem; station?: RadioStation;
  /** Source-owned link-card words are separate from the publisher and can support a mention. */
  reportText?: string[];
  /** The id the Watch or Social seen route keeps in Memory once the item was on screen. */ seenId?: string;
};
export type GeoFlyItem = GeoMediaItem | { kind: 'story'; title: string; source: string; place: GeoMediaPlace; url?: string; image?: string };
export type GeoMediaState = { kind: GeoMediaKind | null; status: 'idle' | 'loading' | 'ready' | 'failed'; items: GeoMediaItem[]; error?: string; locating?: boolean };

export type GeoSocialPost = { sourceArea?: MediaSourceArea; id: string; platform?: 'x'; readVia?: 'x-api'; url: string; publisher: string; text: string; createdAt: string; image?: string; link?: { title?: string; description?: string; thumb?: string }; objectId?: string; articlePlace?: ArticlePlaceResult };
const VIDEO_CATEGORIES: readonly VideoCategory[] = ['WORLD', 'TECHNOLOGY', 'FINANCE', 'SPORTS', 'CYBERSECURITY'];
/** Bounds what a tab shows and places: one page of each source. */
const MEDIA_PAGE = 40;

export const wordsPlace = (answer: ArticlePlaceResult | undefined): GeoMediaPlace | null =>
  answer && (answer.status === 'resolved' || answer.status === 'needs-review') && answer.place && Number.isFinite(answer.place.lat) && Math.abs(answer.place.lat) <= 90 &&
    Number.isFinite(answer.place.lng) && Math.abs(answer.place.lng) <= 180
    ? { label: answer.place.label, lat: answer.place.lat, lng: answer.place.lng, basis: 'words',
      approximate: answer.status !== 'resolved' || !['city', 'coordinates'].includes(answer.place.precision),
      placePath: answer.place.placePath, precision: answer.place.precision }
    : null;

export function areaPlace(area: MediaSourceArea | undefined, basis: MediaSourceArea['basis']): GeoMediaPlace | null {
  if (!area || area.schema !== 'gods-eye.media-source-area/v1' || area.basis !== basis || area.eventLocation !== false ||
      !area.label || !Number.isFinite(area.lat) || Math.abs(area.lat) > 90 || !Number.isFinite(area.lng) || Math.abs(area.lng) > 180) return null;
  return { label: area.label, lat: area.lat, lng: area.lng, basis, approximate: true };
}

function radioItems(stations: RadioStation[]): GeoMediaItem[] {
  return stations.map(station => {
    const listed = stationListedPlace(station);
    return { key: 'radio:' + station.id, kind: 'radio', title: station.name,
      source: stationObservation(station) || [station.language, station.codec].filter(Boolean).join(' · ') || 'Radio Browser',
      image: radioLogoUrl(station), url: station.homepage || undefined, station,
      place: listed ? { label: station.country || station.countryCode || 'Listed location', lat: listed.lat, lng: listed.lng, basis: 'station', approximate: false }
        : areaPlace(station.sourceArea, 'station-country') };
  });
}

/** A retained article place is tied to this exact observation; a publisher's home
 * is displayed only in the general feed where its different basis is labelled. */
export function socialMediaRows(posts: GeoSocialPost[], focused: boolean, retained = false): GeoMediaItem[] {
  return posts.map(post => ({
    key: socialPostPlaceKey(post), kind: 'social', title: post.text || post.link?.title || (focused ? 'Post' : post.publisher),
    reportText: [post.text, post.link?.title || '', post.link?.description || ''],
    source: [post.publisher, post.platform === 'x' ? 'X' : 'Bluesky', retained ? 'Retained in Memory' : 'Public feed', ...(post.readVia === 'x-api' ? ['Public API'] : [])].join(' · '), at: post.createdAt,
    image: post.image || post.link?.thumb || undefined, url: post.url, objectId: post.objectId,
    seenId: retained ? undefined : post.id,
    place: retained && isCurrentArticlePlace(post.articlePlace) ? wordsPlace(post.articlePlace)
      : focused ? null : areaPlace(post.sourceArea, 'publisher-country'),
  }));
}

type Progress = (items: GeoMediaItem[], locating?: boolean) => void;
async function readMedia(kind: GeoMediaKind, category: string, signal: AbortSignal, refresh: boolean, show: Progress): Promise<GeoMediaItem[]> {
  if (kind === 'radio') {
    const stations = await stationList({ tag: 'news', ...(category && { countryCode: category }) }, signal, { refresh, limit: MEDIA_PAGE, progress: part => show(radioItems(part)) });
    return radioItems(stations);
  }
  // Show the records and their labelled source geography immediately. A slow city lookup never hides the feed.
  let rows: GeoMediaItem[], inputs: ReturnType<typeof videoPlaceItem>[], issue: string | undefined;
  if (kind === 'watch') {
    const wanted = category.toUpperCase();
    const read = await readVideos(VIDEO_CATEGORIES.includes(wanted as VideoCategory) ? wanted : 'WORLD', refresh, signal);
    const videos = read.items.slice(0, MEDIA_PAGE);
    inputs = videos.map(videoPlaceItem);
    rows = videos.map(video => ({ key: video.key, seenId: video.key, kind, title: video.title, source: video.channel.name,
      at: video.publishedAt, image: video.thumbnail || undefined, url: video.url, live: video.live === 'live',
      objectId: video.objectId, video, place: areaPlace(video.sourceArea, 'channel-country') }));
  } else {
    const body = await readMapSocialPage('networks=all&page=0&scope=map', refresh, signal,
      posts => show(socialMediaRows(posts.slice(0, MEDIA_PAGE), false)));
    issue = body.issue;
    const posts = body.posts.slice(0, MEDIA_PAGE);
    inputs = posts.map(socialPostPlaceItem);
    rows = socialMediaRows(posts, false);
  }
  if (!rows.length && issue) throw Error(issue);
  if (!rows.length) return rows;
  show(rows, true);
  const places = await fetchArticlePlaces(inputs, signal);
  const placed = rows.map((row, i) => ({ ...row, place: wordsPlace(places.get(inputs[i].key)) ?? row.place }));
  if (issue) { show(placed); throw Error(issue); }
  return placed;
}

/** One request for the active medium. A category change affects Watch alone. A manual refresh keeps usable rows
 * visible; changing tabs, hiding the screen and unmounting cancel all remaining lookups and artwork timers. */
export function useGeoFeedMedia(kind: GeoMediaKind | null, category: string, radioCountry = '') {
  const visible = useScreenShown(), topic = kind === 'watch' ? category : kind === 'radio' && /^[A-Z]{2}$/.test(radioCountry) ? radioCountry : '';
  const revision = useXReadingRevision();
  const key = (kind || '') + ':' + (kind === 'social' ? revision : topic);
  const [state, setState] = useState<GeoMediaState & { key: string }>({ key: '', kind: null, status: 'idle', items: [] });
  const [turn, bump] = useState(0), requested = useRef('');
  useEffect(() => {
    if (!kind || !visible) {
      requested.current = '';
      if (!kind) setState(last => last.kind ? { key, kind: null, status: 'idle', items: [] } : last);
      return;
    }
    const owner = new AbortController(), refresh = requested.current === key;
    requested.current = '';
    const show = (items: GeoMediaItem[], locating = false) => {
      if (owner.signal.aborted) return;
      setState(last => {
        // Do not replace a settled page by one or two logos during a refresh.
        if (kind === 'radio' && !last.items[0]?.station?.retained && last.key === key && last.items.length > items.length) return last;
        return { key, kind, status: 'loading', items, locating };
      });
    };
    setState(current => ({ key, kind, status: 'loading', items: key === current.key ? current.items : [] }));
    const timer = setTimeout(() => owner.abort('timeout'), kind === 'social' ? 55_000 : 25_000);
    readMedia(kind, topic, owner.signal, refresh, show)
      .then(items => { if (!owner.signal.aborted) setState({ key, kind, status: 'ready', items }); })
      .catch(error => {
        if (owner.signal.aborted && owner.signal.reason !== 'timeout') return;
        setState(current => ({ ...current, status: 'failed', locating: false, error: owner.signal.aborted
          ? 'The feed took too long to respond.' : current.locating
          ? 'Place lookup failed. Refresh to try again.' : error instanceof Error ? error.message : 'Could not load this feed.' }));
      }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); owner.abort(); };
  }, [key, kind, topic, turn, visible]);
  const current: GeoMediaState = state.key === key ? state : { kind, status: kind ? 'loading' : 'idle', items: [] };
  return { ...current, refresh() { requested.current = key; bump(n => n + 1); } };
}
