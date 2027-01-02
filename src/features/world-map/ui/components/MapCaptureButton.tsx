import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Camera, Check, ChevronDown, Copy, FileText, Loader2, X } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { abortable } from '../../../../utils/abortable';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { useMapTheme } from '../mapThemes';
import {
  captureMapArea, confirmMapCapture, mapCaptureAvailable, saveMapCapture,
  type MapCaptureSave, type MapCaptureView,
} from '../mapCapture';
import { cameraMatchesRequest, settlePictureRequest, waitForCamera, type WaitingPictureRequest } from '../mapPictureRequests';
import { confirmedSituationSource, mapPictureReport, openWorldMapReport, reportFromSnapshot, snapshotSituation } from '../situationReport';
import { inWatchArea } from '../../contracts/situationPlace';
import type { WatchedScene } from './Situation';
import { revalidateActiveSituation } from '../situationStore';
import { MapPictureTitle } from './MapPictureTitle';
import { prepareMapFrame } from './mapFrame';
import { captureRect, MIN_CAPTURE_WITH_PANELS, SNAP_FRAMES, type MapFrameSelection } from '../mapCaptureGeometry';
import type { MapCaptureOptions } from './MapCaptureEditor';
import { GRAPH_FRAME_RESTRICTION, BUILDING_FRAME_RESTRICTION } from '../mapCapturePrivacy';
import { interruptedMapCaptures as interrupted } from './mapCaptureSession';
import './mapCapture.css';

const MapCaptureEditor = lazy(() => import('./MapCaptureEditor'));
type Selection = {
  capture: Awaited<ReturnType<typeof captureMapArea>>;
  view: MapCaptureView;
  snapshot?: ReturnType<typeof snapshotSituation>;
  request?: WaitingPictureRequest;
};
type Saved = Selection & { kind: 'saved'; recordId: string; originalId: string; copied?: boolean; message?: string; working?: 'copy' | 'report' | 'settle' };
type Retry = Selection & { kind: 'retry'; text: string };
type Preview = Selection & { kind: 'preview' };
type Status = Retry | Preview | { kind: 'idle' | 'copying' } | { kind: 'working' | 'error'; text: string }
  | (Selection & { kind: 'pending'; receipt: Extract<MapCaptureSave, { pending: string }> }) | Saved;

export type InterruptedMapCapture = Extract<Status, { kind: 'pending' | 'retry' }>;
const sameWatch = (a?: WatchedScene, b?: WatchedScene | null) =>
  !!a && !!b && a.id === b.id && a.name === b.name && JSON.stringify(a.watch) === JSON.stringify(b.watch);

async function checkedPicture(saved: Saved, signal: AbortSignal) {
  const { readSavedMapPicture } = await import('../../../report-studio/runtime/reportMapPictures');
  const image = await readSavedMapPicture(saved.recordId, saved.originalId, signal);
  signal.throwIfAborted();
  return new Blob([new Uint8Array(image.bytes)], { type: 'image/png' });
}

export type MapCaptureTarget = {
  temporaryGraph?: boolean;
  temporaryBuilding?: boolean;
  removeGraph?():void;
  target(): HTMLElement | null;
  getView(): Omit<MapCaptureView, 'look'> & { blocked?: string };
  flyTo?(place: { lat: number; lng: number; range: number }): void;
  reportScene?: WatchedScene | null;
  reportStories?: readonly NewsGeoPoint[];
};

const SNAP_KEY = 'world-map-snap-v1';
const whole: MapCaptureOptions = { frame: 'map', hidePanels: false };
const initial: MapCaptureOptions = { frame: 'selection', hidePanels: false };
function readSnap(): MapCaptureOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(SNAP_KEY) || '{}');
    return { frame: SNAP_FRAMES.find(option => option.id === saved.frame)?.id || initial.frame, hidePanels: saved.hidePanels === true };
  } catch { return initial; }
}

function painted(host: Window, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = () => { host.cancelAnimationFrame(id); reject(signal.reason); };
    const id = host.requestAnimationFrame(() => { signal.removeEventListener('abort', cancel); resolve(); });
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function PicturePreview({ capture }: { capture: Selection['capture'] }) {
  const host = useOwnerWindow() as Window & typeof globalThis;
  const [url, setUrl] = useState('');
  useLayoutEffect(() => {
    const next = host.URL.createObjectURL(capture.blob);
    setUrl(next);
    return () => host.URL.revokeObjectURL(next);
  }, [host, capture.blob]);
  return url ? <img className="world-capture-preview" alt="Preview of the map picture" src={url}/> : null;
}

const message = (error: unknown) => error instanceof Error ? error.message : 'Could not save the map picture. Try again.';

export type MapCapturePanelProps = MapCaptureTarget & { openOnMount: boolean; focusOnMount: boolean; waitingRequests: WaitingPictureRequest[] };

export default function MapCaptureButton({ target, getView, flyTo, temporaryGraph, temporaryBuilding, removeGraph, reportScene, reportStories = [], openOnMount, focusOnMount, waitingRequests }: MapCapturePanelProps) {
  const host = useOwnerWindow(), theme = useMapTheme();
  const [status, setStatus] = useState<Status>(() => interrupted.get(host) ?? { kind: 'idle' });
  const [titleFor, setTitleFor] = useState<{ scene: WatchedScene; cinematic: boolean }>();
  const [strip, setStrip] = useState<{ main: HTMLElement; scene: WatchedScene; captured?: Date }>();
  const useTitle = sameWatch(titleFor?.scene, reportScene);
  const [snap, setSnap] = useState(readSnap), [editing, setEditing] = useState<HTMLElement | null>(null);
  const open = !!editing;
  const [requests, setRequests] = useState(waitingRequests);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const owner = useRef<AbortController | null>(null);
  // An overlay may arrive and disappear inside the desktop capture await.
  // Keep this counter out of the picture's saved metadata.
  const graphEpoch = useRef(0);
  useLayoutEffect(() => { if (temporaryGraph || temporaryBuilding) graphEpoch.current++; }, [temporaryGraph, temporaryBuilding]);
  const live = useRef({ getView, theme, reportScene, reportStories });
  useLayoutEffect(() => { live.current = { getView, theme, reportScene, reportStories }; });
  useLayoutEffect(() => () => owner.current?.abort(), []);
  const desktop = mapCaptureAvailable(host);
  const busy = status.kind === 'working' || status.kind === 'copying' || (status.kind === 'saved' && !!status.working);
  const unfinished = status.kind === 'retry' || status.kind === 'pending';
  const choose = (next: MapCaptureOptions) => {
    setSnap(next);
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(next)); } catch { /* This opening only. */ }
  };

  useEffect(() => setRequests(waitingRequests), [waitingRequests]);

  const cancelEditor = () => {
    setEditing(null);
    trigger.current?.focus({ preventScroll: true });
  };
  const openEditor = () => {
    if (temporaryGraph || temporaryBuilding) {
      const reason = live.current.getView().blocked;
      if (reason) {
        setStatus(previous => previous.kind === 'saved'
          ? { ...previous, message:reason } : {kind:'error', text:reason});
        return;
      }
    }
    const main = target();
    if (main) setEditing(main);
    else setStatus({ kind: 'error', text: 'The map is not ready. Wait for it to open and try again.' });
  };
  const initiallyOpened = useRef(false);
  useLayoutEffect(() => {
    if (initiallyOpened.current) return;
    initiallyOpened.current = true;
    if (openOnMount || focusOnMount) trigger.current?.focus({ preventScroll: true });
    if (openOnMount && !unfinished) openEditor();
  }, [openOnMount, focusOnMount]);

  // A popover must fit its map, including a short docked view. Reposition only
  // while it is open, never on camera movement.
  const popup = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (busy || !returnFocus.current || open || !root.current) return;
    returnFocus.current = false;
    const doc = root.current.ownerDocument;
    if (doc.activeElement === doc.body) {
      const action = popup.current?.querySelector<HTMLButtonElement>('button:enabled') || trigger.current;
      action?.focus({ preventScroll: true });
    }
  }, [busy, open, status.kind]);
  const graphWarning=status.kind==='error' && status.text===GRAPH_FRAME_RESTRICTION;
  useLayoutEffect(()=>{
    if((graphWarning && !temporaryGraph) || (status.kind==='error' && status.text===BUILDING_FRAME_RESTRICTION && !temporaryBuilding))setStatus({kind:'idle'});
  },[graphWarning,temporaryGraph,temporaryBuilding,status]);
  const request = status.kind === 'idle' ? requests[0] : undefined;
  useLayoutEffect(() => {
    const main = target(), panel = popup.current;
    if (!panel || !main || !root.current) return;
    const graphHeader=graphWarning?main.querySelector('.world-graph-panel header'):null;
    const position = () => {
      if (!root.current) return;
      const bounds = main.getBoundingClientRect(), button = root.current.getBoundingClientRect();
      const inset = 10;
      panel.style.maxWidth = `${Math.max(0, bounds.width - 2 * inset)}px`;
      // Keep the brief visible while the user checks what was saved. The receipt is anchored
      // to the toolbar, but can move left into the map instead of obscuring the story controls.
      const rail = main.querySelector<HTMLElement>('.map-geo-rail[data-visible=true]');
      const offset = rail ? button.right - (bounds.right - rail.offsetWidth) + inset * 2 : 0;
      const min = button.right - bounds.right + inset;
      const max = button.right - bounds.left - panel.offsetWidth - inset;
      const right=Math.min(max, Math.max(0, min, offset));
      panel.style.right = `${right}px`;
      // Keep the original dismiss target reachable on narrow map windows.
      const header=graphHeader?.getBoundingClientRect();
      const drop=header && button.right-right-panel.offsetWidth<header.right+inset
        ? Math.max(8,header.bottom-button.bottom+inset) : 8;
      panel.style.top=`calc(100% + ${drop}px)`;
      panel.style.maxHeight=`${Math.max(0,bounds.bottom-button.bottom-drop-inset)}px`;
    };
    const observer = new ResizeObserver(position);
    if(graphHeader)observer.observe(graphHeader);
    observer.observe(main);
    observer.observe(root.current);
    const rail = main.querySelector('.map-geo-rail');
    const visibility = new MutationObserver(position);
    if (rail) {
      observer.observe(rail);
      visibility.observe(rail, { attributes: true, attributeFilter: ['data-visible'] });
    }
    position();
    return () => { visibility.disconnect(); observer.disconnect(); };
  }, [target, open, status.kind, request, graphWarning]);

  // Serialize capture, delivery and follow-up actions. Keep the saved picture
  // available if a clipboard, report or outside-request operation fails.
  const run = async (work: (signal: AbortSignal) => Promise<void>) => {
    if (owner.current) return;
    const node = root.current;
    returnFocus.current = open || !!node?.contains(node.ownerDocument.activeElement);
    const controller = new AbortController();
    owner.current = controller;
    try { await work(controller.signal); }
    catch (error) {
      if (!controller.signal.aborted) setStatus(current => current.kind === 'saved'
        ? { ...current, working: undefined, message: message(error) } : { kind: 'error', text: message(error) });
    } finally { if (owner.current === controller) owner.current = null; }
  };

  const settle = async (saved: Saved, signal: AbortSignal) => {
    const request = saved.request;
    if (!request) return;
    setStatus({ ...saved, working: 'settle', message: undefined });
    await checkedPicture(saved, signal);
    await settlePictureRequest(request.id, { outcome: 'taken', recordId: saved.recordId }, AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
    signal.throwIfAborted();
    setRequests(rows => rows.filter(row => row.id !== request.id));
    setStatus({ ...saved, request: undefined, working: undefined, message: 'The agent can now read this record.' });
  };

  const finish = async (selection: Selection, receipt: MapCaptureSave, signal: AbortSignal) => {
    signal.throwIfAborted();
    if ('pending' in receipt) {
      const held = { ...selection, kind: 'pending' as const, receipt };
      interrupted.set(host, held);
      setStatus(held);
      return;
    }
    interrupted.delete(host);
    const saved: Saved = { ...selection, kind: 'saved', recordId: receipt.recordId, originalId: receipt.originalId };
    if (selection.request) await settle(saved, signal);
    else setStatus(saved);
  };

  const deliver = async (selection: Selection, signal: AbortSignal) => {
    const retry: Retry = { ...selection, kind: 'retry', text: 'The picture was interrupted. Try saving the same picture again.' };
    interrupted.set(host, retry);
    setStatus({ kind: 'working', text: 'Saving the map picture to Unified Memory…' });
    let receipt: MapCaptureSave;
    try {
      receipt = await saveMapCapture(selection.capture, selection.view, signal);
    } catch (error) {
      if (!signal.aborted) setStatus({ ...retry, text: message(error) });
      return;
    }
    await finish(selection, receipt, signal);
  };

  const take = (outside?: WaitingPictureRequest, selectedFrame?: MapFrameSelection) => run(async signal => {
    const main = target();
    setEditing(null);
    if (!desktop) throw Error('Map pictures need the desktop app. Open World Map in its main window.');
    if (!main) throw Error('The map is not ready. Wait for it to open and try again.');
    const initialBlock = live.current.getView().blocked;
    if (initialBlock) throw Error(initialBlock);
    const epoch = graphEpoch.current;
    if (outside && flyTo) {
      setStatus({ kind: 'working', text: `Moving to ${outside.label}…` });
      flyTo({ lat: outside.lat, lng: outside.lng, range: outside.rangeKm * 1000 });
      if (!await waitForCamera(() => live.current.getView().camera, outside, { signal, steadyMs: 3_000 }))
        throw Error(`The map did not reach ${outside.label}. The request is still open. Try again.`);
    }

    const expected = !outside && useTitle ? reportScene : null;
    // If a situation is visible in the toolbar or feed, its pixels carry
    // the same restrictions as an explicit title. Map-only requests do not.
    const options = outside ? { ...whole, hidePanels: true } : snap;
    const hasPanels = !options.hidePanels && captureRect(main.getBoundingClientRect(), options.frame, selectedFrame).width >= MIN_CAPTURE_WITH_PANELS;
    const included = expected || (hasPanels ? reportScene : null);
    let situationParent: MapCaptureView['situationParent'];
    if (included) {
      setStatus({ kind: 'working', text: 'Checking your answer in Unified Memory…' });
      const latest = await revalidateActiveSituation(included.id, signal);
      if (!latest.watch || !sameWatch(included, latest as WatchedScene))
        throw Error('The situation changed. Review the title before taking the picture.');
      situationParent = (await confirmedSituationSource(included, signal)).pin;
      signal.throwIfAborted();
      if (expected) setStrip({ main, scene: expected, captured: titleFor?.cinematic ? new Date() : undefined });
    }
    setStatus({ kind: 'copying' });
    const paint = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
    let selection: Selection;
    let frame: ReturnType<typeof prepareMapFrame> | undefined;
    const restore = () => frame?.restore();
    paint.addEventListener('abort', restore, { once: true });
    try {
      // React can defer a portal past the next animation callback. Wait for this actual
      // title node, bounded by the same paint deadline as the renderer, before sizing the frame.
      do { await painted(host, paint); }
      while (expected && !main.querySelector(':scope > .world-capture-title'));
      const brand = main.querySelector<HTMLImageElement>(':scope > .world-capture-title img');
      if (brand) await abortable(brand.decode(), paint);
      const width = captureRect(main.getBoundingClientRect(), options.frame, selectedFrame).width;
      const hidePanels = options.hidePanels || width < MIN_CAPTURE_WITH_PANELS;
      if (hasPanels === hidePanels) throw Error('The frame changed size. Take the picture again.');
      frame = prepareMapFrame(main, { ...options, selection: selectedFrame, hidePanels, title: !!expected });
      // Changing the native viewport can request more tiles. Require a
      // settled pose and a full additional paint before reading the pixels.
      await painted(host, paint);
      await painted(host, paint);
      while (live.current.getView().camera?.steady === false) await painted(host, paint);
      await painted(host, paint);
      const { getView: read, theme: look, reportScene: scene, reportStories: points } = live.current;
      const { blocked, ...current } = read();
      if (blocked) throw Error(blocked);
      if (epoch !== graphEpoch.current) throw Error('The map selection changed. Take the picture again.');
      if (!current.camera || current.camera.steady === false || frame.look !== look.id)
        throw Error('Wait for the 3D map to settle, then take the picture again.');
      if (outside && !cameraMatchesRequest(current.camera, outside))
        throw Error('The map moved away from the requested view. Try again.');
      const matches = !outside && scene && inWatchArea(current.camera, scene.watch);
      if (hasPanels && (reportScene || scene) && !sameWatch(reportScene ?? undefined, scene))
        throw Error('The watched situation changed. Wait for the feed before taking a picture.');
      if (expected && (!matches || !sameWatch(expected, scene)))
        throw Error('Go to the situation area and check its title before including it.');
      frame.assertFits();
      frame.isolate();
      await painted(host, paint);
      await painted(host, paint);
      frame.assertFits();
      const view = { ...current, look: look.label, ...options, ...(selectedFrame && options.frame !== 'map' ? { frameRegion: selectedFrame } : {}), hidePanels, titleStrip: !!expected, ...(situationParent && { situationParent }) };
      // The selection can change while the isolation frames are painted.
      // Discard the request before asking the native bridge for pixels.
      if (epoch !== graphEpoch.current || live.current.getView().blocked)
        throw Error('The map selection changed. Take the picture again.');
      const capture = await abortable(captureMapArea(main, frame.rect), paint);
      paint.throwIfAborted();
      frame.assertFits();
      const after = live.current.getView();
      if (epoch !== graphEpoch.current || after.blocked || JSON.stringify(current) !== JSON.stringify(after) || live.current.theme.id !== look.id ||
          (included && !sameWatch(included, live.current.reportScene)) || (hasPanels && !scene && live.current.reportScene))
        throw Error('The map changed during capture. Wait for it to settle and try again.');
      const snapshot = matches && scene ? snapshotSituation(scene, points, capture.capturedAt!) : undefined;
      selection = { capture, view, snapshot, request: outside };
    } finally {
      paint.removeEventListener('abort', restore);
      restore();
      if (!signal.aborted) setStrip(undefined);
    }
    signal.throwIfAborted();
    if (outside) await deliver(selection, signal);
    else setStatus({ ...selection, kind: 'preview' });
  });

  const saved = status.kind === 'saved' ? status : null;
  const snapshot = saved?.snapshot;
  const sameSituation = snapshot && sameWatch(snapshot.scene, reportScene);
  const send = (value: Saved) => run(async signal => {
    setStatus({ ...value, working: 'report', message: undefined });
    const { width, height, capturedAt } = value.capture;
    const picture = { recordId: value.recordId, originalId: value.originalId, width, height, capturedAt, view: value.view };
    if (sameSituation && value.snapshot) {
      const latest = await revalidateActiveSituation(value.snapshot.scene.id, signal);
      if (!latest.watch || !sameWatch(value.snapshot.scene, latest as WatchedScene))
        throw Error('The situation changed. Check the current brief before creating a report.');
    }
    if (value.view.titleStrip && (!sameSituation || !value.snapshot))
      throw Error('The title belongs to a different situation. Return to that version or take a new picture.');
    const made = sameSituation && value.snapshot ? reportFromSnapshot(value.snapshot, picture) : mapPictureReport(picture);
    await openWorldMapReport(made, signal);
    if (!signal.aborted) setStatus({ kind: 'idle' });
  });

  const copy = (value: Saved) => run(async signal => {
    setStatus({ ...value, working: 'copy', message: undefined });
    const blob = await checkedPicture(value, signal);
    try {
      const Item = (host as Window & typeof globalThis).ClipboardItem;
      await host.navigator.clipboard.write([new Item({ 'image/png': blob })]);
      if (!signal.aborted) setStatus({ ...value, copied: true });
    } catch { throw Error('Could not copy the picture. Check clipboard access and try again.'); }
  });

  const pending = status.kind === 'pending' ? status : null;
  const preview = status.kind === 'preview' ? status : null;
  const dismiss = () => {
    interrupted.delete(host);
    setStatus({ kind: 'idle' });
    trigger.current?.focus({ preventScroll: true });
  };
  const picture = preview || saved;
  const caption = picture ? [
    `${picture.capture.width} × ${picture.capture.height} pixels`,
    picture.view.frame !== 'map' && SNAP_FRAMES.find(frame => frame.id === picture.view.frame)?.label, picture.view.hidePanels && 'panels hidden',
  ].filter(Boolean).join(' · ') : '';
  const text = status.kind === 'working' || status.kind === 'error' || status.kind === 'retry' ? status.text
    : status.kind === 'copying' ? 'Taking the map picture…' : preview ? 'Review map picture' : saved ? 'Map picture saved to Unified Memory.' : pending?.receipt.pending;

  return <div ref={root} className="world-capture">
    {strip && <MapPictureTitle {...strip}/>}
    <div className="world-capture-split">
      <button type="button" onClick={open ? cancelEditor : openEditor} disabled={busy || unfinished} className="world-bar-button"
        ref={trigger} data-on={busy || undefined} aria-haspopup="dialog" aria-expanded={open}
        title={desktop ? 'Choose the picture frame and contents' : 'Map pictures need the desktop app'}
        aria-label="Capture" onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); openEditor(); }
          else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); cancelEditor(); }
        }}>
        {busy ? <Loader2 className="animate-spin" aria-hidden="true"/> : <Camera aria-hidden="true"/>}
        <span>Capture</span><ChevronDown aria-hidden="true" className="world-capture-chevron"/>
      </button>
    </div>
    {editing && <Suspense fallback={<div className="world-capture-status" role="status">Opening picture options…</div>}>
      <MapCaptureEditor main={editing} options={snap} onOptions={choose} sceneName={reportScene?.name}
        titleStrip={useTitle ? titleFor?.cinematic ? 'cinematic' : 'standard' : undefined}
        onTitle={style => setTitleFor(style && reportScene ? { scene: reportScene, cinematic: style === 'cinematic' } : undefined)}
        available={desktop}
        onCancel={cancelEditor} onCapture={selection => void take(undefined, selection)}/>
    </Suspense>}
    {!open && text && <div ref={popup} className="world-capture-status" role="region" aria-label="Map picture" data-kind={status.kind}
      onKeyDown={event => { if (!busy && event.key === 'Escape') { event.stopPropagation(); dismiss(); } }}>
      <p role={status.kind === 'error' ? 'alert' : 'status'}>{text}</p>
      {preview && <>
        <PicturePreview capture={preview.capture}/>
        <p className="world-capture-request-meta">{caption}</p>
        <p>Save this picture to use it in Unified Files, copy it or send it to Report Studio.</p>
      </>}
      {saved && <>
        <p className="world-capture-request-meta">{caption}</p>
        {sameSituation && <p>Report with {snapshot.scene.name} at capture time.</p>}
        {!sameSituation && (snapshot || reportScene) && <p>{saved.view.titleStrip ? 'The title belongs to another situation. Return to that version or take a new picture.' : 'Picture only. The view or watched situation differs.'}</p>}
        {saved.message && <p role="status">{saved.message}</p>}
      </>}
      <span className="world-capture-actions">
        {graphWarning && removeGraph && <button type="button" className="ge-btn ge-btn-small"
          onClick={()=>{removeGraph();dismiss();}}>Remove selection</button>}
        {preview && <>
          <button type="button" className="ge-btn ge-btn-small" onClick={openEditor}>Retake</button>
          <button type="button" className="ge-btn ge-btn-small ge-btn-primary"
            onClick={() => void run(signal => deliver(preview, signal))}>Save to Unified Memory</button>
        </>}
        {status.kind === 'retry' && <button type="button" className="ge-btn ge-btn-small"
          onClick={() => void run(signal => deliver(status, signal))}>Retry save</button>}
        {pending && <button type="button" className="ge-btn ge-btn-small" onClick={() => void run(async signal => {
          setStatus({ kind: 'working', text: 'Checking Unified Memory…' });
          const receipt = await confirmMapCapture(pending.receipt, signal);
          await finish(pending, receipt, signal);
        })}>Check again</button>}
        {saved && <>
          <button type="button" className="ge-btn ge-btn-small" disabled={busy}
            onClick={() => useAppStore.getState().openWindow('files', 'Unified Files', { objectId: saved.recordId })}>Open in Unified Files</button>
          <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void copy(saved)}>
            {saved.copied ? <Check aria-hidden="true"/> : <Copy aria-hidden="true"/>}{saved.copied ? 'Copied' : 'Copy'}
          </button>
          {saved.request ? <button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={busy}
            onClick={() => void run(signal => settle(saved, signal))}>{busy ? 'Updating request…' : 'Retry request update'}</button>
            : <button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={busy} onClick={() => void send(saved)}>
              <FileText aria-hidden="true"/>{saved.working === 'report' ? 'Opening report…' : 'Send to Report Studio'}
            </button>}
        </>}
        {!busy && <button type="button" className="ge-btn ge-btn-small" aria-label={unfinished ? 'Dismiss this receipt' : 'Dismiss'} onClick={dismiss}>
          {unfinished ? 'Dismiss this receipt' : <X aria-hidden="true"/>}</button>}
      </span>
    </div>}
    {!open && request && <div ref={popup} className="world-capture-status" role="region" aria-label="Map picture request" data-kind="request">
      <p className="world-capture-request-title">An outside agent asked for a picture of {request.label}.</p>
      {request.reason && <p>{request.reason}</p>}
      <p className="world-capture-request-meta">You approved this in External Apps. The map moves there first. Unified Memory saves the map without panels or a situation title.{requests.length > 1 ? ` ${requests.length - 1} more waiting.` : ''}</p>
      <span className="world-capture-actions">
        <button type="button" className="ge-btn ge-btn-small" onClick={() => void run(async signal => {
          setStatus({ kind: 'working', text: 'Declining request…' });
          await settlePictureRequest(request.id, { outcome: 'declined' }, AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
          signal.throwIfAborted();
          setRequests(rows => rows.filter(row => row.id !== request.id));
          setStatus({ kind: 'idle' });
        })}>Decline</button>
        <button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={() => void take(request)}>Take picture</button>
      </span>
    </div>}
  </div>;
}
