import { useEffect, useRef, useState } from 'react';
import { useXReadingRevision } from '../../../global-feed/ui/xReading';
import { readMapSocialPage } from './mapSocialPage';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { isCurrentArticlePlace } from '../../runtime/geographic-data/articlePlace';
import { socialPostPlaceItem } from '../../runtime/geographic-data/mediaPlaces';
import { fetchArticlePlaces } from '../articlePlaces';
import { inWatchArea } from '../../contracts/situationPlace';
import { matchesSituationMedia, type MediaWatch } from './situationMediaFilter';
import { socialMediaRows, wordsPlace, type GeoMediaItem, type GeoMediaState, type GeoSocialPost } from './useGeoFeedMedia';

type PostRead = { posts: GeoSocialPost[]; issue?: string };
type Source = 'live' | 'retained';
const LIMIT = 80, DEADLINE_MS = 55_000;
const EMPTY: GeoMediaState = { kind: null, status: 'idle', items: [] };

/** Cross-source references use the existing canonical social key. A live edit
 * keeps its own wording and resolver result; a retained record supplies identity. */
export function mergeSituationSocialMedia(live: GeoMediaItem[], retained: GeoMediaItem[]): GeoMediaItem[] {
  const found = new Map(retained.map(item => [item.key, item]));
  for (const item of live) {
    const previous = found.get(item.key);
    found.set(item.key, { ...item, objectId: item.objectId || previous?.objectId });
  }
  return [...found.values()].sort((a, b) => (b.at || '').localeCompare(a.at || '') || a.key.localeCompare(b.key)).slice(0, LIMIT);
}

const checked = (posts: GeoSocialPost[]) => posts.slice(0, LIMIT).filter(post => typeof post?.id === 'string' && typeof post.text === 'string' &&
  typeof post.publisher === 'string' && Number.isFinite(Date.parse(post.createdAt)));

async function readRetained(query: string, signal: AbortSignal): Promise<PostRead> {
  const response = await fetch('/api/social/bluesky?' + query, { credentials: 'same-origin', signal });
  if (!response.ok) throw Error('Retained posts could not be checked.');
  const value = await response.json() as PostRead;
  if (!Array.isArray(value.posts)) throw Error('Posts returned an invalid answer.');
  return { ...value, posts: value.posts.filter(post => typeof post?.objectId === 'string') };
}

async function readLocations(posts: GeoSocialPost[], source: Source, signal: AbortSignal, progress: (items: GeoMediaItem[]) => void) {
  const retained = source === 'retained', rows = socialMediaRows(posts, true, retained);
  progress(rows);
  // Retained checked answers, including unresolved, belong to the record's
  // source revision. Only absent or older resolver answers need another read.
  const inputs = posts.filter(post => !retained || !isCurrentArticlePlace(post.articlePlace)).map(socialPostPlaceItem);
  const places = inputs.length ? await fetchArticlePlaces(inputs, signal) : new Map();
  signal.throwIfAborted();
  return rows.map(row => ({ ...row, place: row.place || wordsPlace(places.get(row.key)) }));
}

/** Owned by the focused map situation. The rail and map use the same result
 * (one bounded pair of reads), while the canonical and public source results
 * arrive independently. The saved watch's terms stay on the local server. */
export function useSituationSocialMedia(watch: MediaWatch | undefined, active: boolean) {
  const shown = useScreenShown();
  const revision = useXReadingRevision();
  const queryWatch = active && shown && watch ? JSON.stringify({ area: watch.area, place: watch.place, additionalPlaces: watch.additionalPlaces, words: watch.words }) : '';
  const key = queryWatch && revision + ':' + queryWatch;
  const currentWatch = useRef(watch); currentWatch.current = watch;
  const [state, setState] = useState<{ key: string; media: GeoMediaState }>({ key: '', media: EMPTY });
  const [turn, bump] = useState(0), requested = useRef('');
  useEffect(() => {
    if (!key) { setState({ key: '', media: EMPTY }); return; }
    const scope = currentWatch.current;
    if (!scope) return;
    const owner = new AbortController(), refresh = requested.current === key;
    requested.current = '';
    const timer = setTimeout(() => owner.abort('timeout'), DEADLINE_MS);
    const items: Record<Source, GeoMediaItem[]> = { live: [], retained: [] };
    const errors: Partial<Record<Source, string>> = {};
    const matches = (rows: GeoMediaItem[]) => rows.filter(row => matchesSituationMedia(row, scope)).map(row =>
      row.place && !inWatchArea(row.place, scope) ? { ...row, place: null } : row);
    const merged = () => mergeSituationSocialMedia(matches(items.live), matches(items.retained));
    const publish = (source: Source, rows: GeoMediaItem[]) => {
      if (owner.signal.aborted) return;
      items[source] = rows;
      const next = merged();
      setState(last => ({ key, media: { kind: 'social', status: 'loading', items: next.length ? next : last.key === key ? last.media.items : [], locating: true } }));
    };
    setState(last => ({ key, media: { kind: 'social', status: 'loading', items: last.key === key ? last.media.items : [] } }));
    const load = async (source: Source) => {
      try {
        const query = new URLSearchParams({ scope: 'map-situation', mode: source, networks: 'all', watch: queryWatch }).toString();
        const locate = (posts: GeoSocialPost[]) => readLocations(checked(posts), source, owner.signal, rows => publish(source, rows));
        const value = source === 'retained' ? await readRetained(query, owner.signal)
          : await readMapSocialPage(query, refresh, owner.signal, async posts => {
            // Resolve the first usable set promptly, then the settled one. A
            // provisional lookup failure must not end the public read.
            if (!items.live.length) await locate(posts).then(rows => publish(source, rows)).catch(() => owner.signal.throwIfAborted());
            else if (!matches(items.live).length) publish(source, socialMediaRows(checked(posts), true));
          });
        if (value.issue) errors[source] = value.issue;
        items[source] = await locate(value.posts);
        publish(source, items[source]);
      } catch (error) {
        if (!owner.signal.aborted) errors[source] = error instanceof Error ? error.message : 'Location lookup failed.';
      }
    };
    void Promise.all([load('live'), load('retained')]).then(() => {
      if (owner.signal.aborted && owner.signal.reason !== 'timeout') return;
      const error = owner.signal.aborted ? 'Some situation posts took too long to respond.' : Object.values(errors).join(' ');
      setState({ key, media: { kind: 'social', status: error ? 'failed' : 'ready', items: merged(), ...(error ? { error } : {}) } });
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); owner.abort(); };
  }, [key, queryWatch, turn]);
  const media: GeoMediaState = state.key === key ? state.media : key ? { kind: 'social', status: 'loading', items: [] } : EMPTY;
  return { ...media, refresh() { if (key) { requested.current = key; bump(n => n + 1); } } };
}
