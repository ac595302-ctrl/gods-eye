import { isBackgroundMapReceipt } from './mapReceipt';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { InvestigationLensItem } from '../../../shared/investigationLensMatch';
import { newsPointRecordedDate } from '../runtime/recordedNewsDate';
import { invalidatedSources } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { watchAreaDescription, watchPlaces } from '../contracts/situationPlace';
import { matchesSituationWords } from '../contracts/situationFilter';
import type { SituationCoverage } from '../contracts/situationCoverage';
import { extractNewsGeoPointBatch, type NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { activeSituation, requestSituationCheck, useActiveSituation } from './situationStore';
import { contributingSources, refusedEditions, visibleSituationEditions, combineSituationPoints, focusedReporting, situationFrame, watchCamera } from './situationCoverage';
import { areaCamera } from './situationAreaDraft';
import { confirmedWorldViewRecord } from './worldViewsMemory';
import type { MapSituationPin } from '../../../shared/mapResearch';
import { worldSceneChangedAt, type WorldScene } from './worldScenes';
import { isInitialWorldMapPose, type MapCapturePose } from './mapCameraDefaults';

type Frame = { lat: number; lng: number; range: number };
import {mapChoices,type MapChoice} from './situationGraphSelection';
export type SituationContext = {
  mapChoices?:MapChoice[];
  name: string;
  related: NewsGeoPoint[];
  objectId?: string;
  evidenceIds: string[];
  media: SituationCoverage['media'];
  pinnedMedia?: SituationCoverage['pinnedMedia'];
  unplaced: SituationCoverage['articles'];
  partial?: boolean;
  loading?: boolean;
  issue?: string;
  onFit?: () => void;
  onFitRelated?: () => void;
  refresh(): void;
};
type Loaded = { owner: string; key: string; attempt: number; data?: SituationCoverage; issue?: string };
const NONE = { ids: [] as string[], records: new Map<string, Set<string>>(), key: '', partial: false };
const EMPTY: NewsGeoPoint[] = [];

class TemporaryCoverageError extends Error {}

function sameWatch(scene: WorldScene, pin: MapSituationPin) {
  const current = activeSituation();
  return current.confirmed && !current.pending && !current.issue && current.scene?.id === scene.id &&
    current.pin?.objectId === pin.objectId && current.pin.sourceId === pin.sourceId &&
    current.pin.version === pin.version && confirmedWorldViewRecord(scene) === pin.objectId;
}

/** Confirm the saved watch first. The caller cannot supply keywords or an area to the
 * evidence endpoint. Indicate which displayed publication IDs should also be rechecked. */
async function readCoverage(scene: WorldScene, pin: MapSituationPin, signal: AbortSignal, visible: string[]) {
  const response = await fetch('/api/world-map/situation-evidence', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    credentials: 'same-origin', redirect: 'error', cache: 'no-store', body: JSON.stringify({ ...pin, visible }),
  }).catch(error => {
    signal.throwIfAborted();
    if (error instanceof TypeError) throw new TemporaryCoverageError();
    throw error;
  });
  signal.throwIfAborted();
  if ([502, 503, 504].includes(response.status) && !response.headers.has('Retry-After')) throw new TemporaryCoverageError();
  if (response.status === 409) requestSituationCheck();
  if (!response.ok) throw Error();
  const data: SituationCoverage = await response.json();
  if (data.version !== 1 || data.pin.sourceId !== pin.sourceId || data.pin.objectId !== pin.objectId ||
      data.pin.version !== pin.version || (data.checked?.length || 0) !== visible.length ||
      data.checked?.some((row, i) => row.id !== visible[i]) || (data.pinnedMedia && (!Array.isArray(data.pinnedMedia) || data.pinnedMedia.length > 4)) ||
      data.articles.length > 80 || data.media.length > 18 || data.terms.length > 4 ||
      !sameWatch(scene, pin)) throw Error();
  return data;
}

export function useSituationCoverage(live: NewsGeoPoint[], shown: boolean, matches: (point: InvestigationLensItem) => boolean,
  fly: (view: Frame) => void, view: () => MapCapturePose | null, epoch: number, fitInitialWatch: boolean, openingGlobe: boolean | undefined) {
  const host = useOwnerWindow();
  const selected = useActiveSituation(), { scene, focus } = selected;
  const watch = selected.confirmed && !selected.pending && !selected.issue ? scene?.watch : undefined;
  const [foreground, setForeground] = useState(() => host.document.visibilityState !== 'hidden');
  useEffect(() => {
    const sync = () => setForeground(host.document.visibilityState !== 'hidden');
    host.document.addEventListener('visibilitychange', sync);
    sync();
    return () => host.document.removeEventListener('visibilitychange', sync);
  }, [host]);
  const ready = !!(shown && foreground && scene && watch);
  const objectId = ready ? selected.pin?.objectId : undefined;
  const revisions = useMemo(() => watch && objectId
    ? visibleSituationEditions(live, watch, watchPlaces(watch).flatMap(place => [place.label, ...place.aliases])) : NONE,
  [live, watch, objectId]);
  const visibleIds = revisions.ids.join(',');
  const ownerKey = objectId && scene && watch && (watch.place || watch.words.length || visibleIds || watch.cards?.some(card => card.source))
    ? scene.id + '/' + objectId + '/' + selected.pin?.version + '/' + worldSceneChangedAt(scene) : '';
  // The selected Memory revision and invalidation epoch authorize retained coverage.
  // A growing set of live articles only requests a newer supplement.
  const coverageOwner = ownerKey && ownerKey + '/' + epoch;
  const key = coverageOwner && coverageOwner + '/' + revisions.key;
  // Keep negative decisions (IDs only) across a failed retry. They can suppress
  // a withdrawn cached edition but never authorize a different copy.
  const [checked, setChecked] = useState<{ owner: string; rows: Set<string> }>();
  const retired = checked?.owner === ownerKey ? checked.rows : undefined;
  const contributors = useRef(new Set<string>());
  const active = useRef<{ abort: AbortController; writes: Set<string> } | undefined>(undefined);
  const [read, setRead] = useState<Loaded>();
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => {
    requestSituationCheck();
    setRead(previous => previous?.issue ? undefined : previous);
    setAttempt(n => n + 1);
  }, []);
  const current = useRef(scene);
  current.current = scene;
  useEffect(() => {
    const owner = current.current, pin = selected.pin;
    if (!key || !owner || !pin) { setRead(undefined); contributors.current.clear(); return; }
    const abort = new AbortController();
    const pending = { abort, writes: new Set<string>() };
    active.current = pending;
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(25_000)]);
    // The first page and its locations can arrive just after confirmation. Coalesce the
    // empty request with them while still allowing places without any live stories.
    let timer: number;
    const load = async (mayRetry: boolean) => {
      let retrying = false;
      try {
        signal.throwIfAborted();
        if (host.document.visibilityState === 'hidden') return;
        if (!sameWatch(owner, pin)) throw Error('The saved situation changed.');
        const data = await readCoverage(owner, pin, signal, visibleIds ? visibleIds.split(',') : []);
        signal.throwIfAborted();
        const sources = contributingSources(data);
        if ([...pending.writes].some(id => sources.has(id))) {
          setRead(undefined);
          setAttempt(n => n + 1);
          return;
        }
        contributors.current = sources;
        setChecked({ owner: ownerKey, rows: refusedEditions(revisions.records, data) });
        setRead({ owner: coverageOwner, key, attempt, data });
      } catch (error) {
        if (abort.signal.aborted) return;
        // Only repeat the local supplemental read. Both attempts share one deadline,
        // cancellation owner and withdrawal history. Never loop on a conflict or denial.
        if (mayRetry && !signal.aborted && error instanceof TemporaryCoverageError) {
          retrying = true;
          timer = host.setTimeout(() => load(false), 1_500);
          return;
        }
        setRead({ owner: coverageOwner, key, attempt, issue: 'More coverage is unavailable. Showing the loaded map stories.' });
      } finally {
        if (!retrying && active.current === pending) active.current = undefined;
      }
    };
    timer = host.setTimeout(() => load(true), visibleIds ? 120 : 650);
    return () => {
      host.clearTimeout(timer); abort.abort();
      if (active.current === pending) active.current = undefined;
    };
  }, [key, coverageOwner, ownerKey, attempt, visibleIds, host]);
  // Retire actual dependencies immediately. Other changes only need one
  // trailing discovery read, even if hundreds of sources arrive at once.
  useEffect(() => {
    if (!ownerKey) return;
    let timer: number | undefined;
    const invalidate = (event: Event) => {
      if (isBackgroundMapReceipt(event)) return;
      const ids = invalidatedSources(event);
      const running = active.current;
      if (running && ids) for (const id of ids) {
        if (running.writes.size >= 1_000) break;
        running.writes.add(id);
      }
      const affected = !ids || (event as CustomEvent).detail?.kind === 'policy' ||
        (running && running.writes.size >= 1_000) || ids.some(id => contributors.current.has(id) || id.startsWith('wm_news_'));
      if (affected) {
        running?.abort.abort();
        setRead(undefined);
        contributors.current.clear();
        host.clearTimeout(timer); timer = undefined;
        // Use the same render and debounce as the map's publication change.
        // A separate retry timer would cancel the first healthy request.
        if (host.document.visibilityState !== 'hidden') setAttempt(n => n + 1);
        return;
      }
      if (timer !== undefined) return;
      timer = host.setTimeout(() => {
        timer = undefined;
        if (host.document.visibilityState !== 'hidden') setAttempt(n => n + 1);
      }, 60_000);
    };
    window.addEventListener('world-memory:invalidated', invalidate);
    if (host !== window) host.addEventListener('world-memory:invalidated', invalidate);
    return () => {
      host.clearTimeout(timer);
      window.removeEventListener('world-memory:invalidated', invalidate);
      if (host !== window) host.removeEventListener('world-memory:invalidated', invalidate);
    };
  }, [ownerKey, host]);
  const loaded = coverageOwner && read?.owner === coverageOwner ? read : undefined;
  const data = loaded?.data;
  const retained = useMemo(() => !data ? EMPTY : extractNewsGeoPointBatch({
    articles: data.articles.map(row => row.article), places: new Map(Object.entries(data.places)),
  }), [data]);
  const all = useMemo(() => combineSituationPoints(live, data, retained.filter(point =>
    matches({ text: [point.title, point.summary, point.source].join(' '), date: newsPointRecordedDate(point) || undefined, url: point.url })), retired), [live, data, retained, matches, retired]);
  const scoped = useMemo(() => watch && !selected.issue ? focusedReporting(all, watch, data?.terms || []) : undefined,
    [all, watch, data, selected.issue]);
  const related = scoped?.related || EMPTY;
  const frame = useMemo(() => watch?.place && situationFrame(watch.place, related, watch.additionalPlaces), [watch?.place, watch?.additionalPlaces, related]);
  const placeFrame = useMemo(() => watch
    ? watch.place ? watchCamera(watchPlaces(watch)) : areaCamera(watch.area)
    : undefined, [watch]);
  const initialWatch = useRef(fitInitialWatch ? scene?.id : undefined);
  const [fitRequest, setFitRequest] = useState<{ id: string; at: number; camera: MapCapturePose | null }>();
  const requestFit = useCallback(() => {
    const active = activeSituation().scene;
    setFitRequest(active?.watch ? { id: active.id, at: Date.now(), camera: view() } : undefined);
  }, [view]);
  // A separate World Map window begins on the default globe, even if a saved watch is active.
  // Fit once after confirmation; an explicit launch or a remembered/panned camera takes precedence.
  useEffect(() => {
    const id = initialWatch.current;
    if (!id) return;
    if (!scene || scene.id !== id || selected.issue || !focus || fitRequest) { initialWatch.current = undefined; return; }
    if (!placeFrame || openingGlobe === undefined) return;
    initialWatch.current = undefined;
    // Permission may arrive before SDK attachment, or after an operator pan.
    // Require both the opening decision and a still-untouched live camera.
    const current = view();
    if (openingGlobe && current?.steady && isInitialWorldMapPose(current)) fly(placeFrame);
  }, [scene, selected.issue, focus, placeFrame, fitRequest, view, fly, openingGlobe]);
  // Fit a confirmed selection once, independently of the slower report lookup.
  // A late Memory response must not recenter after a pan or a situation switch.
  useEffect(() => {
    if (!fitRequest) return;
    if (!scene || fitRequest.id !== scene.id || selected.issue || !focus) {
      setFitRequest(undefined);
      return;
    }
    if (!placeFrame || !focus) return;
    setFitRequest(undefined);
    const at = view(), start = fitRequest.camera;
    if (Date.now() - fitRequest.at > 300 && (start && at
      ? (at.lat !== start.lat || at.lng !== start.lng || at.range !== start.range || at.heading !== start.heading || at.tilt !== start.tilt)
      : !start && !isInitialWorldMapPose(at ?? null))) return;
    fly(placeFrame);
  }, [fitRequest, focus, placeFrame, scene, selected.issue, fly, view]);
  const context = useMemo<SituationContext | undefined>(() => {
    if (!scene || !watch || selected.issue) return;
    const visible = new Map(scoped?.points.map(point => [point.canonicalArticleId, point.canonicalRevisionId]));
    const placed = new Set(retained.map(point => point.canonicalArticleId));
    const rows = data?.articles || [];
    const unplaced = rows.filter(({ article }) => !placed.has(article.canonicalArticleId) &&
      [article.title, article.contentSnippet].some(text => matchesSituationWords(text, watch.words)) &&
      matches({ text: [article.title, article.contentSnippet, article.source].join(' '), date: article.pubDate, url: article.link }));
    const media = (data?.media || []).filter(item => matches({ text: [item.title, item.publisher, item.place].join(' '), date: item.date }));
    const admitted = (data?.checked || []).flatMap(row => row.recordId && row.revision && visible.get(row.id) === row.revision ? [row.recordId] : []);
    const ids = rows.flatMap(row => row.recordId && row.article.canonicalRevisionId && visible.get(row.article.canonicalArticleId) === row.article.canonicalRevisionId ? [row.recordId] : []);
    return { name: watch.place ? watchAreaDescription(watch) : scene.name, objectId, related,
      evidenceIds: [...new Set([...(objectId ? [objectId] : []), ...ids, ...admitted, ...media.map(row => row.id)])],
      mapChoices:data?mapChoices(data,scene.name,visible,media,new Map(scoped?.points.map(p=>[p.canonicalArticleId,p.title]))):undefined,
      unplaced, media, pinnedMedia: data?.pinnedMedia, partial: data?.incomplete || revisions.partial,
      // Keep confirmed rows visible while a newer attempt owns the Retry action.
      loading: !!key && (loaded?.key !== key || loaded?.attempt !== attempt), issue: loaded?.issue, refresh,
      onFit: placeFrame ? () => fly(placeFrame) : undefined,
      onFitRelated: frame && related.length ? () => fly(frame) : undefined };
  }, [scene, watch, matches, selected.issue, objectId, retained, data, frame, placeFrame, fly, related, scoped, loaded, key, attempt, refresh, revisions.partial]);
  // A confirmation gap is never permission to substitute unrelated global
  // stories for the current watch, including on the globe and in Ask Map.
  return { context, points: focus && scene ? scoped?.points ?? EMPTY : all, requestFit };
}
