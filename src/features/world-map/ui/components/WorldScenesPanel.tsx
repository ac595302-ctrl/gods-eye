import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { GitCompareArrows, Radar, RotateCcw, Save, X } from 'lucide-react';
import { isHTMLElement } from '../../../../platform/dom/realmSafe';
import { MAP_LAYERS } from '../layerRegistry';
import {
  captureWorldScene, commitWorldScenes, compareWorldScenes, inspectWorldScenes, readWorldScenes, subscribeWorldScenes,
  WORLD_SCENE_LIMIT, withSituationWatch, type WorldScene,
} from '../worldScenes';
import {
  assertWorldViewEditable, combinedMarks, confirmedWorldViewRecord, reconcileWorldViews, refreshActiveWorldView, removedWorldViewIds,
  resolveWorldViewConflict, restoreWorldView, retainWorldView, unlistWorldView, withdrawWorldView, worldViewPending, worldViewSourceId, type WorldViewConflict,
} from '../worldViewsMemory';
import { invalidatedSources, isSeenMedia } from '../../../unified-memory/runtime/worldMemoryInvalidation';
import type { PinnedCamera } from '../cameraCard';
import { situationStartName, type SituationStart } from '../../contracts/situationStart';
import { areaAroundCamera, situationSummary, situationWords, type SituationWatch } from '../situation';
import { areaCamera, areaFields, editSituationArea, reviewArea, sameArea, samePlaces, placeSelection, type AreaDraft, type AreaReview } from '../situationAreaDraft';
import { activeSituation, useActiveSituation, watchSituation } from '../situationStore';
import { watchCamera } from '../situationCoverage';
import { watchPlaces, watchAreaDescription, type SituationPlace } from '../../contracts/situationPlace';
import { SituationFinder, SituationLocations } from './SituationFinder';
import SituationAreaEditor from './SituationAreaEditor';
import './worldView.css';

type Props = {
  start?: SituationStart;
  getView(): {
    camera: WorldScene['camera'];
    layers: Record<string, boolean>;
    cameras: PinnedCamera[];
  };
  onRestore(scene: WorldScene): void;
  onAreaSaved?(camera: NonNullable<WorldScene['camera']>): void;
  onWatch?(): void;
  onClose(): void;
};

const commit = (change: (current: WorldScene[]) => WorldScene[]) =>
  commitWorldScenes(localStorage, change, navigator.locks);

function latestView(id: string) {
  const scene = inspectWorldScenes(localStorage).scenes.find(item => item.id === id);
  if (!scene) throw Error('This view is no longer in Situations.');
  if (removedWorldViewIds(localStorage).has(id)) throw Error('This view has a pending removal or restore.');
  return scene;
}

function ViewComparison({ pair, comparingMap, clear }: { pair: WorldScene[]; comparingMap: boolean; clear(): void }) {
  const detail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    detail.current?.scrollIntoView({ block: 'nearest' });
  }, [pair[0]?.id, pair[1]?.id]);
  if (!pair.length) return null;
  if (pair.length !== 2) return <div ref={detail} role="status">Choose a second situation to compare. The current map cannot be read.</div>;
  const camera = (scene: WorldScene) => scene.camera
    ? [scene.camera.lat.toFixed(2) + '°', scene.camera.lng.toFixed(2) + '°', ...(scene.camera.range ? [Math.round(scene.camera.range / 1000).toLocaleString() + ' km'] : [])].join(', ')
    : 'No camera position';
  const difference = compareWorldScenes(pair[0], pair[1]);
  const layers = difference.layers.map(id => MAP_LAYERS.find(layer => layer.id === id)?.label || id);
  return <div ref={detail} className="world-memory-detail world-comparison" role="region" aria-label="Settings comparison" aria-live="polite">
    <strong>{pair[0].name} ↔ {pair[1].name}</strong>
    <p>{difference.cameraChanged ? 'Camera positions differ.' : 'Same camera position.'}{' '}
      {difference.cameraCardsChanged ? 'Pinned camera references differ.' : 'Same pinned camera references.'}</p>
    {difference.cameraChanged && <small>{camera(pair[0])} → {camera(pair[1])}</small>}
    <p>{layers.length ? `Different public layers: ${layers.join(', ')}` : 'Same public layer settings.'}</p>
    <small>{comparingMap ? 'Choose Compare settings on a second item to compare the two.' : 'Settings only. No historical readings or imagery.'}</small>
    <button type="button" onClick={clear}>Done comparing</button>
  </div>;
}

/** The device list is a cache of Unified Memory views. The active situation refers to one of those same views. */
export default function WorldScenesPanel({ start, getView, onRestore, onAreaSaved, onWatch, onClose }: Props) {
  const panel = useRef<HTMLElement>(null);
  const movingToFeed = useRef(false);
  const title = useId(), formId = useId();
  const returningToFinder = useRef(false);
  const [scenes, setScenes] = useState<WorldScene[]>([]);
  const [compare, setCompare] = useState<string[]>([]);
  const [reference, setReference] = useState<WorldScene>();
  const [selections, setSelections] = useState<SituationPlace[]>([]);
  const place = selections.at(0);
  const [creating, setCreating] = useState(!!start);
  const [removed, setRemoved] = useState<WorldScene | null>(null);
  const [pendingRestore, setPendingRestore] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState('');
  const [readFailed, setReadFailed] = useState(false);
  const [unsupported, setUnsupported] = useState(0);
  const [conflicts, setConflicts] = useState<WorldViewConflict[]>([]);
  const [confirmedViews, setConfirmedViews] = useState<ReadonlyMap<string, string>>(new Map());
  const invalidationGeneration = useRef(0);
  const panelLifetime = useRef(new AbortController());
  const [interruptedRestores, setInterruptedRestores] = useState<string[]>([]);
  const [olderRemovals, setOlderRemovals] = useState<{ id: string; name?: string }[]>([]);
  const [capacity, setCapacity] = useState(false);
  const [syncProblem, setSyncProblem] = useState('');
  const [reading, setReading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const undoButton = useRef<HTMLButtonElement>(null);
  const [origin, setOrigin] = useState(start);
  const [editing, setEditing] = useState<WorldScene>();
  const [mapStart, setMapStart] = useState<WorldScene['camera']>(null);
  const [areaDraft, setAreaDraft] = useState<AreaDraft>();
  const [watchOn, setWatchOn] = useState(!!start);
  const [name, setName] = useState(() => start ? situationStartName(start.title) : '');
  const [question, setQuestion] = useState('');
  useEffect(() => {
    const owner = new AbortController();
    panelLifetime.current = owner;
    return () => owner.abort();
  }, []);
  const [wordsText, setWordsText] = useState(() => start?.words.join(', ') || '');
  const priorForm = useRef<{ name: string; question: string; wordsText: string; watchOn: boolean; areaDraft?: AreaDraft; selections: SituationPlace[] } | undefined>(undefined);
  const resetForm = () => {
    setEditing(undefined);
    setOrigin(undefined);
    const prior = priorForm.current;
    if (!prior) setCreating(false);
    setSelections(prior?.selections || []);
    priorForm.current = undefined;
    if (!prior?.watchOn && !prior?.areaDraft) setMapStart(null);
    setAreaDraft(prior?.areaDraft);
    setName(prior?.name ?? '');
    setWatchOn(prior?.watchOn ?? false);
    setWordsText(prior?.wordsText ?? '');
    setQuestion(prior?.question ?? '');
  };
  const edit = (scene: WorldScene) => {
    if (!scene.watch && !areaAroundCamera(scene.camera)) { setNotice('Restore the map, then select Watch this area.'); return; }
    priorForm.current = { name, question, wordsText, watchOn, areaDraft, selections };
    setSelections(scene.watch ? watchPlaces(scene.watch) : []);
    setEditing(scene);
    setAreaDraft(undefined);
    setOrigin(undefined);
    setName(scene.name);
    setQuestion(scene.watch?.question || '');
    setWordsText(scene.watch?.words.join(', ') || '');
    setWatchOn(true);
    setNotice('');
  };
  useLayoutEffect(() => {
    if (returningToFinder.current) {
      returningToFinder.current = false;
      if (!editing && !creating) {
        const finder = panel.current?.querySelector<HTMLInputElement>('.world-situation-find input:enabled');
        (finder ?? panel.current)?.focus();
        finder?.scrollIntoView({ block: 'nearest' });
      }
    }
    if (!editing && !creating) return;
    const field = panel.current?.querySelector<HTMLTextAreaElement>('.world-scenes-name textarea');
    field?.focus();
    field?.scrollIntoView({ block: 'center' });
  }, [editing, creating]);
  const active = useActiveSituation().scene;
  const full = scenes.length >= WORLD_SCENE_LIMIT;
  const initialCamera = origin?.camera ?? mapStart;
  const originalArea = editing ? editing.watch?.area ?? areaAroundCamera(editing.camera) : place?.area ?? areaAroundCamera(initialCamera);
  const review: AreaReview = areaDraft ? reviewArea(areaDraft.fields) : { area: originalArea };
  const selected = place && review.area && sameArea(place.area, review.area) ? selections : [];
  const areaChanged = !!editing?.watch && !!review.area && (!sameArea(editing.watch.area, review.area)
    || !samePlaces(watchPlaces(editing.watch), selected));
  const saveCopy = areaChanged && !!editing?.watch?.verified.length;
  const switchToCopy = saveCopy && active?.id === editing?.id;
  const needsSpace = full && (!editing || saveCopy);

  useLayoutEffect(() => {
    if (removed && !busy && panel.current?.ownerDocument.activeElement === panel.current?.ownerDocument.body) {
      undoButton.current?.focus();
    }
  }, [removed, busy]);

  useLayoutEffect(() => {
    const dialog = panel.current;
    const previous = dialog?.ownerDocument.activeElement;
    dialog?.focus();
    return () => {
      if (!movingToFeed.current && dialog?.contains(dialog.ownerDocument.activeElement) && isHTMLElement(previous) && previous.isConnected) previous.focus();
    };
  }, []);

  const showForm = !!editing || creating;
  // The map toolbar can wrap as a window narrows or labels change. Its actual
  // bottom edge, independent of the camera, sets the top of this dialog.
  useLayoutEffect(() => {
    const dialog = panel.current, host = dialog?.parentElement;
    const bar = host?.querySelector<HTMLElement>('.world-map-header');
    if (!dialog || !host || typeof ResizeObserver === 'undefined') return;
    const body = dialog.querySelector<HTMLElement>('.world-scenes-body');
    const actions = dialog.querySelector<HTMLElement>('.world-scenes-action');
    const relocate = () => {
      const top = bar && Math.ceil(bar.getBoundingClientRect().bottom - host.getBoundingClientRect().top) + 12;
      const reserved = actions?.offsetHeight ?? 0;
      if (top != null) dialog.style.setProperty('--scenes-top', Math.max(12, top) + 'px');
      dialog.style.setProperty('--scenes-actions-height', reserved + 'px');
      const focused = dialog.ownerDocument.activeElement;
      if (focused && body?.contains(focused) && !actions?.contains(focused)) focused.scrollIntoView({ block: 'nearest' });
    };
    relocate();
    const resize = new ResizeObserver(relocate);
    resize.observe(host);
    if (bar) resize.observe(bar);
    if (actions) resize.observe(actions);
    if (body) resize.observe(body);
    return () => resize.disconnect();
  }, [showForm]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const refresh = () => {
      try {
        const { scenes: kept, unsupported: skipped } = inspectWorldScenes(localStorage);
        setUnsupported(skipped);
        setPendingRestore(removedWorldViewIds(localStorage));
        setScenes(kept);
        setConflicts(items => items.filter(item => kept.some(view =>
          view.id === item.local.id && JSON.stringify(view) === JSON.stringify(item.local))));
        setReadFailed(false);
        setCompare(ids => ids.filter(id => kept.some(scene => scene.id === id)));
        setRemoved(view => view && kept.some(scene => scene.id === view.id) ? null : view);
        return skipped ? null : kept;
      } catch {
        setReadFailed(true);
        return null;
      }
    };
    const unsubscribe = subscribeWorldScenes(refresh);
    const read = async () => {
      setSyncProblem('');
      const kept = refresh();
      if (!kept) return;
      setReading(true);
      const generation = invalidationGeneration.current;
      const result = await reconcileWorldViews(kept, undefined, signal);
      if (signal.aborted) return;
      if (generation !== invalidationGeneration.current) return;
      setConfirmedViews(new Map(result.confirmed.map(scene => [scene.id, JSON.stringify(scene)])));
      setConflicts(result.conflicts);
      setInterruptedRestores(result.interruptedRestores);
      setOlderRemovals(result.olderRemovals);
      setCapacity(result.notListed > 0);
      // Reconciliation already updated the subscribed cache and its receipt together.
      const added = result.added.length;
      if (added) {
        const count = added === 1 ? 'A saved view' : `${added} saved views`;
        setNotice(value => value || `${count} from Unified Memory added to this list.`);
      }
      if (result.failed) setSyncProblem('Some changes could not be synced with Unified Memory. Retry to check them again.');
      else if (result.notListed) setSyncProblem(`${result.notListed} more in Unified Memory. Free device space and retry, or open the retained views in Unified Files.`);
      else if (retry && result.sent) setNotice('Changes queued for Unified Memory.');
    };
    void read().catch(() => {
      if (!signal.aborted) setSyncProblem('Could not refresh from Unified Memory. This device’s saved views are still available.');
    }).finally(() => {
      if (!signal.aborted) setReading(false);
    });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [retry]);

  useEffect(() => {
    let timer: number | undefined;
    const invalidate = (event: Event) => {
      if (isSeenMedia(event)) return;
      const sources = invalidatedSources(event);
      if (sources && !sources.some(source => source.startsWith(worldViewSourceId('')))) return;
      invalidationGeneration.current++;
      setConfirmedViews(previous => {
        if (!sources) return new Map();
        return new Map([...previous].filter(([id]) => !sources.includes(worldViewSourceId(id))));
      });
      if (timer === undefined) timer = window.setTimeout(() => { timer = undefined; setRetry(value => value + 1); }, 300);
    };
    window.addEventListener('world-memory:invalidated', invalidate);
    return () => { window.removeEventListener('world-memory:invalidated', invalidate); if (timer !== undefined) window.clearTimeout(timer); };
  }, []);

  const confirmed = (scene: WorldScene) => confirmedViews.get(scene.id) === JSON.stringify(scene);
  const checkView = async (scene: WorldScene) => {
    const signal = AbortSignal.any([panelLifetime.current.signal, AbortSignal.timeout(12_000)]);
    const latest = latestView(scene.id);
    if (JSON.stringify(latest) !== JSON.stringify(scene)) throw Error('This view changed. Review its latest version first.');
    const checked = await refreshActiveWorldView(scene, signal);
    signal.throwIfAborted();
    if (JSON.stringify(checked) !== JSON.stringify(scene) || worldViewPending(localStorage, checked) || !confirmedWorldViewRecord(checked))
      throw Error('This view changed or is waiting for Unified Memory. Review it before continuing.');
    return checked;
  };

  const run = async (message: string, action: () => Promise<void>) => {
    if (pending.current || readFailed || unsupported) return;
    pending.current = true;
    setBusy(true);
    setNotice(message);
    try {
      await action();
    } catch (error) {
      if (error instanceof Error && /device storage limit|device space/i.test(error.message)) setCapacity(true);
      setNotice(error instanceof Error && error.name !== 'ZodError' ? error.message : 'Check the view and try again. Existing views were preserved.');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  };

  const showWatchedView = (id: string, close: boolean) => {
    if (!panel.current || !onWatch || activeSituation().scene?.id !== id) return;
    movingToFeed.current = close;
    onWatch();
    if (close) onClose();
  };

  const save = async () => {
    const owner = panelLifetime.current.signal;
    let scene: WorldScene;
    if (watchOn && review.error) throw Error(review.error);
    if (editing) {
      await checkView(editing);
      if (!review.area) throw Error('Choose a watch area before saving.');
      scene = editing.watch ? editSituationArea(editing, name, situationWords(wordsText), question, review.area, areaDraft?.camera, new Date(), selected)
        : withSituationWatch({ ...editing, name, camera: areaDraft ? areaDraft.camera ?? areaCamera(review.area) : editing.camera }, {
            words: situationWords(wordsText), area: review.area, ...placeSelection(selected), verified: [], createdAt: new Date().toISOString(),
            startedFrom: { kind: 'view', title: editing.name }, ...(question.trim() && { question: question.trim() }),
          });
      await commit(current => {
        owner.throwIfAborted();
        const latest = current.find(item => item.id === editing.id);
        if (!latest || JSON.stringify(latest) !== JSON.stringify(editing))
          throw Error('This situation changed. Open Edit again to review the latest brief.');
        assertWorldViewEditable(latest, localStorage);
        if (worldViewPending(localStorage, latest)) throw Error('Wait for Unified Memory to confirm this view before editing.');
        if (saveCopy) {
          if (current.length >= WORLD_SCENE_LIMIT) throw Error('Free device space in Situations first.');
          return [scene, ...current];
        }
        return current.map(item => item.id === scene.id ? scene : item);
      });
    } else {
      const view = getView();
      let watch: SituationWatch | undefined;
      if (watchOn) {
        // Freeze what the form showed. The provider may still be flying to a selected place.
        if (areaDraft && review.area) view.camera = areaDraft.camera ?? areaCamera(review.area);
        else if (initialCamera) view.camera = initialCamera;
        const area = review.area ?? areaAroundCamera(view.camera);
        if (!area) throw Error('The map position is unavailable. Move to the area you want to watch and try again.');
        watch = {
          words: situationWords(wordsText), area, verified: [], createdAt: new Date().toISOString(),
          ...placeSelection(selected),
          startedFrom: origin ? { kind: origin.from, title: origin.title, ...(origin.storyId && { id: origin.storyId }) }
            : { kind: 'view', title: name.trim() },
          ...(question.trim() ? { question: question.trim() } : {}),
        };
      }
      scene = captureWorldScene(name, view, watch);
      await commit(current => {
        owner.throwIfAborted();
        if (current.length >= WORLD_SCENE_LIMIT) throw Error('Free device space in Situations first.');
        return [scene, ...current];
      });
    }
    const prior = priorForm.current;
    const keepDraft = !!(prior?.name || prior?.question || prior?.wordsText || prior?.areaDraft);
    resetForm();
    const watching = scene.watch && (switchToCopy ? watchSituation(scene, editing!.id)
      : editing?.watch ? activeSituation().scene?.id === scene.id : watchSituation(scene));
    const status = scene.watch && (!editing?.watch || switchToCopy) && !watching ? ' Could not start watching. Select Watch to try again.' : '';
    const kind = scene.watch ? 'Situation' : 'View';
    setNotice(`${kind} saved on this device. Sending to Unified Memory…${status}`);
    let queued = false;
    try {
      await retainWorldView(scene);
      queued = true;
      setNotice(`${kind} saved and queued for Unified Memory.${status}`);
    } catch {
      setNotice(`${kind} saved on this device.${status}`);
      setSyncProblem('Unified Memory did not accept the view. Retry to send it again.');
    }
    if (watching) {
      // A later selection or edit must not receive this save's camera. The map can move
      // to the area without restoring unrelated layers or pinned cameras.
      if (queued && panel.current && scene.camera && (editing ? areaChanged || !editing.watch : !!areaDraft)
          && JSON.stringify(activeSituation().scene) === JSON.stringify(scene)) onAreaSaved?.(scene.camera);
      showWatchedView(scene.id, queued && !keepDraft);
    }
  };

  const restore = async (seen: WorldScene, startWatching = false) => {
    try {
      const scene = await checkView(seen);
      if (startWatching) {
        if (!watchSituation(scene)) {
          setNotice('Could not start watching. Check the saved situation and try again.');
          return;
        }
        onRestore(scene);
        setNotice(`Watching ${scene.name} in Live Geo Feed.`);
        showWatchedView(scene.id, true);
      } else {
        onRestore(scene);
        setNotice(`Restored ${scene.name}. The map uses current provider images.`);
      }
    } catch {
      setNotice('The saved view could not be opened. Check the list and try again.');
    }
  };

  const remove = async (scene: WorldScene) => {
    const { confirmed, scene: removedView } = await withdrawWorldView(scene.id, undefined, scene);
    if (!removedView) return;
    if (removedView.watch) watchSituation(null, removedView.id);
    setRemoved(removedView);
    setNotice(confirmed
      ? `Removed ${removedView.name}. Undo is available while this panel is open.`
      : `Removed ${removedView.name} from this list. Unified Memory has not confirmed removal.`);
    if (!confirmed) setSyncProblem('Removal is pending. Retry to check its status.');
  };

  const confirmRestore = async (view: WorldScene | string) => {
    try {
      const { queued } = await restoreWorldView(view);
      setPendingRestore(removedWorldViewIds(localStorage));
      setRemoved(null);
      setInterruptedRestores(current => current.filter(id => id !== (typeof view === 'string' ? view : view.id)));
      setOlderRemovals(current => current.filter(row => row.id !== (typeof view === 'string' ? view : view.id)));
      setSyncProblem('');
      setNotice(queued ? 'View restored on this device. Its latest changes are queued for Unified Memory.' : 'View restored in Unified Memory.');
    } catch (error) {
      const id = typeof view === 'string' ? view : view.id;
      if (!readWorldScenes(localStorage).some(scene => scene.id === id)) throw error;
      setNotice('Unified Memory has not confirmed this restore. The view stays inactive until you retry or review its versions.');
      setRetry(value => value + 1);
    }
  };

  const resolve = async (conflict: WorldViewConflict, choice: 'local' | 'memory', combine = false) => {
    const { queued } = await resolveWorldViewConflict(conflict, choice, combine);
    setConflicts(current => current.filter(item => item.local.id !== conflict.local.id));
    setNotice(queued ? 'Your choice is queued for Unified Memory.' : 'Your choice is saved on this device.');
    if (!queued) setSyncProblem('Unified Memory could not queue that choice. Retry to send it again.');
  };

  const freeSpace = async (scene: WorldScene) => {
    if (activeSituation().scene?.id === scene.id) throw Error('Stop watching this situation before freeing its device space.');
    await unlistWorldView(scene);
    setNotice(`${scene.name} stays in Unified Memory. A later refresh may add it back to this device.`);
  };

  const chooseComparison = async (scene: WorldScene) => {
    await checkView(scene);
    const id = scene.id;
    const ids = compare.includes(id) ? compare.filter(value => value !== id) : [...compare.slice(-1), id];
    if (ids.length === 1) {
      try { setReference(captureWorldScene('Current map', getView())); }
      catch { setReference(undefined); }
    }
    setCompare(ids);
  };
  const pair = compare.map(id => scenes.find(scene => scene.id === id)).filter((scene): scene is WorldScene => !!scene && confirmed(scene));
  const comparingMap = pair.length === 1 && !!reference;
  if (comparingMap && reference) pair.push(reference);
  const begin = (watch: boolean, selected?: SituationPlace) => {
    setSelections(selected ? [selected] : []);
    setCompare([]);
    setNotice('');
    if (selected) {
      const { label, lat, lng, range, area } = selected;
      const camera = { lat, lng, range };
      setOrigin({ version: 1, from: 'place', title: label, place: label, camera, words: [] });
      setName(situationStartName(label));
      setAreaDraft({ fields: areaFields(area), camera });
    } else if (watch) setMapStart(getView().camera);
    setWatchOn(watch);
    setCreating(true);
  };
  const refinePlaces = (next: SituationPlace[]) => {
    if (!next.length || next.length > 4) return;
    if (!editing && (!name.trim() || name === situationStartName(selections.map(p => p.label).join(' + ')))) {
      setName(situationStartName(next.map(p => p.label).join(' + ')));
    }
    setSelections(next);
    setAreaDraft({ fields: areaFields(next[0].area), camera: watchCamera(next) });
  };
  const clearsAnswer = !!editing?.watch?.answer && !saveCopy && (editing.watch.question !== question.trim() || areaChanged);
  const listed = [...scenes].sort((a, b) => Number(!!b.watch) - Number(!!a.watch));
  const locked = busy || readFailed || unsupported > 0;
  const saveAction = <button className="ge-btn ge-btn-primary" type="submit" form={formId} disabled={locked || (!!editing && !confirmed(editing)) || !name.trim() || needsSpace || (watchOn && !!review.error)}>
          {watchOn ? <Radar size={14} aria-hidden="true"/> : <Save size={14} aria-hidden="true"/>}
          {saveCopy ? switchToCopy ? 'Save and watch new situation' : 'Save new situation'
            : editing?.watch ? 'Save changes' : watchOn ? 'Save and watch' : 'Save current view'}
        </button>;

  return <section ref={panel} tabIndex={-1} role="dialog" aria-modal="false" aria-labelledby={title}
    className="world-map-glass world-memory-panel world-scenes-panel"
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    }}>
    <header>
      <h3 id={title}><Radar size={16} aria-hidden="true"/>Situations</h3>
      <button type="button" aria-label="Close situations" onClick={onClose}><X size={15} aria-hidden="true"/></button>
    </header>
    <div className="world-scenes-body">
      {showForm ? <>
      <p>{editing ? (editing.watch ? 'Edit this situation. Its pinned cameras and layer settings stay the same.' : 'Watch the saved area. Your camera and layers stay on the same record.')
        : selected.length && watchOn ? `Follow ${selected.map(p => p.label).join(' · ')} and related reporting elsewhere.`
        : origin && watchOn ? `Starting from ${origin.from === 'story' ? 'a story near' : origin.from === 'search' ? 'a search for' : 'the place'} ${origin.place}. Review the area and words before saving.`
        : watchOn ? 'Watch the area on the map. Give it a name, then save to see the coverage.' : 'Save only the camera, public layers and pinned cameras.'}</p>
      <form id={formId} className="world-scenes-form" data-watch={watchOn || undefined} onFocus={event => {
        // Chromium may leave a partially visible field clipped when tabbing in a short map window.
        if (event.target.tagName === 'TEXTAREA') event.target.closest('label')?.scrollIntoView({ block: 'nearest' });
      }} onSubmit={event => {
        event.preventDefault();
        if (name.trim() && !needsSpace && !(watchOn && review.error) && (!editing || confirmed(editing))) void run('Saving…', save);
      }}>
        {editing && !confirmed(editing) && <p role="status">{reading ? 'Checking the saved view in Unified Memory. Your changes stay in this form.'
          : 'The saved view changed or could not be confirmed. Your changes stay in this form; copy them before closing and review the latest view.'}</p>}
        <label className="world-scenes-name">{watchOn ? 'Situation name' : 'View name'}
          <textarea rows={1} aria-label={watchOn ? 'Situation name' : 'View name'} value={name} maxLength={80}
            disabled={busy} onChange={event => setName(event.target.value.replace(/[\r\n]+/g, ' '))}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!locked) event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={watchOn ? 'Name this situation' : 'Name this view'}/>
        </label>
        {watchOn && <>
          <SituationLocations key={editing?.id ?? 'new'} places={selected} disabled={busy} onChange={refinePlaces}/>
          <label className="world-scenes-question"><span>Headline question <small>You give the answer</small></span>
            <textarea aria-label="Headline question" value={question} maxLength={200} rows={1} disabled={busy}
              onChange={event => setQuestion(event.target.value)} placeholder="Optional question"/>
          </label>
          <label className="world-scenes-terms"><span>Words to watch <small>Separate with commas</small></span>
            <textarea aria-label="Words to watch" value={wordsText} maxLength={520} rows={1} disabled={busy}
              onChange={event => setWordsText(event.target.value)} placeholder="Optional words or phrases"/>
          </label>
          {selected.length < 2 && <SituationAreaEditor key={'area-' + (editing?.id ?? 'new')}
            draft={areaDraft} review={review} original={originalArea}
            readCamera={() => getView().camera} onDraft={setAreaDraft} disabled={busy}/>}
          {selected.length > 1 && <p className="world-situation-pair-hint">To draw custom bounds, keep one place.</p>}
          <div className="world-scenes-note">
            <p>Add up to 12 terms of 40 characters each.</p>
            {saveCopy && <p role="status">Saving this area creates a new situation. Verified stories and any answer stay with the original.</p>}
            {clearsAnswer && <p role="status">Changing the {areaChanged ? 'area' : 'question'} clears your previous answer and check time.</p>}
            {editing && <p>Saved alerts keep their original area and words. Update them separately in Alerts.</p>}
          </div>
        </>}
      </form>
      {/* Keep the fixed actions immediately after the form in tab order, before any saved records. */}
      <div className="world-scenes-action">
        <button type="button" disabled={busy} onClick={() => { returningToFinder.current = true; resetForm(); }}>
          {editing ? 'Cancel edit' : 'Back'}
        </button>
        {saveCopy ? <span>Original checks stay with the original area.</span>
          : clearsAnswer ? <span>Saving clears the previous answer and check time.</span> : null}
        {saveAction}
      </div>
      </> : <SituationFinder onSelect={selection => begin(true, selection)} onArea={() => begin(true)}
        onSettings={() => begin(false)} disabled={locked || full}/>}
      {unsupported > 0 && <p role="alert">This version cannot open {unsupported} saved {unsupported === 1 ? 'view' : 'views'}. This list is read-only. You can restore compatible map settings here and check retained records in Unified Files. Original data is preserved.</p>}
      {(full || capacity) && <p>Keep a confirmed view in Memory only to free device space. Remove withdraws it from Unified Memory on all devices.</p>}
      {(readFailed || syncProblem) && <div className="world-scenes-feedback" role="alert">
        <p>{readFailed ? 'Saved views could not be read. The original data was preserved.' : syncProblem}</p>
        <button type="button" disabled={reading || busy} onClick={() => setRetry(value => value + 1)}>Retry</button>
      </div>}
      {(notice || reading || removed) && <div className="world-scenes-feedback">
        <p role="status">{notice || (reading ? 'Checking Unified Memory…' : '')}</p>
        {removed && <button ref={undoButton} type="button" disabled={locked} onClick={() => void run('Restoring…', () => confirmRestore(removed))}>Undo removal</button>}
      </div>}
      <ViewComparison pair={pair} comparingMap={comparingMap} clear={() => setCompare([])}/>
      {olderRemovals.length > 0 && <details>
        <summary>Older removals ({olderRemovals.length})</summary>
        <p>This device cannot confirm these older removals. Restoring makes the last retained version available again in Unified Memory.</p>
        {olderRemovals.map(({ id, name }) => <div key={id} className="world-scenes-feedback">
          <p>{name || 'Saved view'} · {id}</p>
          <button type="button" disabled={locked} onClick={() => void run('Restoring…', () => confirmRestore(id))}>Restore view</button>
        </div>)}
      </details>}
      {interruptedRestores.map(id => <div key={id} className="world-scenes-feedback">
        <p>A restore was interrupted before this device saved the view. Retry to recover its last retained version.</p>
        <button type="button" disabled={locked} onClick={() => void run('Restoring…', () => confirmRestore(id))}>Retry restore</button>
      </div>)}
      <div className="world-memory-records">
        {listed.map(scene => {
          const watching = active?.id === scene.id;
          const layerCount = Object.values(scene.layers).filter(Boolean).length;
          const label = `${title}-${scene.id}`;
          const unconfirmed = pendingRestore.has(scene.id);
          const conflict = conflicts.find(item => item.local.id === scene.id);
          if (!confirmed(scene) && !conflict) return <article key={scene.id} data-unconfirmed="true" aria-label="Unconfirmed saved view">
            <strong>{scene.watch ? 'Situation' : 'Map settings'} awaiting confirmation</strong>
            <small>{reading ? 'Checking Unified Memory…' : 'This device’s copy has not been confirmed. Retry to review it.'}</small>
            <div>
              <button type="button" disabled={reading || busy} onClick={() => setRetry(value => value + 1)}>Retry</button>
              {watching && <button type="button" onClick={() => watchSituation(null, scene.id)}>Stop watching</button>}
            </div>
          </article>;
          return <article key={scene.id} aria-labelledby={label} data-situation={scene.watch ? true : undefined}
            data-watching={watching || undefined} data-unconfirmed={unconfirmed || undefined}>
            <strong id={label}>{scene.watch && <span className="world-scenes-tag">{watching ? 'Watching' : 'Situation'}</span>}{scene.name}</strong>
            {scene.watch?.question && <small>{scene.watch.question}</small>}
            {scene.watch && (scene.watch.additionalPlaces || listed.some(item => item.id !== scene.id && item.name === scene.name)) &&
              <small>Watched area · {watchAreaDescription(scene.watch)}</small>}
            <small><time dateTime={scene.savedAt}>{new Date(scene.savedAt).toLocaleString()}</time>
              {' · '}{layerCount} public {layerCount === 1 ? 'layer' : 'layers'}
              {' · '}{scene.cameras.length} pinned {scene.cameras.length === 1 ? 'camera' : 'cameras'}</small>
            {unconfirmed && <small>Unified Memory has not confirmed this restore.</small>}
            {conflict && <small>Local copy · review needed</small>}
            {conflict && <details open>
              <summary>Two versions need review</summary>
              <p>Choose the version to keep. Combining marks keeps both sets of checks and the answer from the version you choose.</p>
              {(['local', 'memory'] as const).map(choice => {
                const view = conflict[choice], origin = choice === 'local' ? 'device' : 'Memory';
                return <div key={choice}>
                  <strong>{choice === 'local' ? 'This device' : 'Unified Memory'}</strong>
                  <small>{view.watch ? situationSummary(view.name, view.watch) : `${view.name} · Map settings only`}</small>
                  {view.watch?.verified.map(mark => <small key={mark.id}>{mark.title} · {new Date(mark.at).toLocaleString()}</small>)}
                  <button type="button" disabled={locked} onClick={() => void run('Saving choice…', () => resolve(conflict, choice))}>
                    Keep {origin} version
                  </button>
                  {combinedMarks(conflict) && <button type="button" disabled={locked}
                    onClick={() => void run('Combining checks…', () => resolve(conflict, choice, true))}>
                    Keep {origin} version and combine marks
                  </button>}
                </div>;
              })}
            </details>}
            <div>
              {unconfirmed && !conflict && <button type="button" disabled={locked} aria-describedby={label}
                onClick={() => void run('Restoring…', () => confirmRestore(scene.id))}>Retry restore</button>}
              {scene.watch && <button type="button" disabled={locked || unconfirmed || (!!conflict && !watching)} aria-pressed={watching} aria-describedby={label} onClick={() => {
                if (!watching) { void run('Checking saved situation…', () => restore(scene, true)); return; }
                setNotice(watchSituation(null, scene.id)
                  ? `Stopped watching ${scene.name}. It stays in Situations.` : 'The watched situation changed. Check the list and try again.');
              }}><Radar size={13} aria-hidden="true"/>{watching ? 'Stop watching' : 'Watch'}</button>}
              {!scene.watch && scene.camera && <button type="button" disabled={locked || unconfirmed || !!conflict || !!editing || !!origin}
                aria-describedby={label} onClick={() => void run('Checking saved view…', async () => edit(await checkView(scene)))}>Start situation</button>}
              {scene.watch && <button type="button" disabled={locked || unconfirmed || !!conflict || !!editing || !!origin}
                aria-describedby={label} onClick={() => void run('Checking saved situation…', async () => edit(await checkView(scene)))}>Edit</button>}
              <button type="button" disabled={locked || unconfirmed || !!conflict} aria-describedby={label} onClick={() => void run('Checking saved view…', () => restore(scene))}><RotateCcw size={13} aria-hidden="true"/>Restore</button>
              <button type="button" disabled={locked || unconfirmed || !!conflict} aria-pressed={compare.includes(scene.id)} aria-describedby={label} onClick={() => void run('Checking saved view…', () => chooseComparison(scene))}>
                <GitCompareArrows size={13} aria-hidden="true"/>Compare settings
              </button>
              {(full || capacity) && !watching && !unconfirmed && !conflict && <button type="button" disabled={locked}
                aria-describedby={label} onClick={() => void run('Checking saved view…', () => freeSpace(scene))}>Keep in Memory only</button>}
              <button type="button" disabled={locked || unconfirmed || !!conflict} aria-label={`Remove ${scene.name}`}
                onClick={() => void run('Removing…', () => remove(scene))}>Remove</button>
            </div>
          </article>;
        })}
      </div>
      {!scenes.length && !readFailed && !reading && <p>Saved situations and map settings will appear here.</p>}
    </div>
  </section>;
}
