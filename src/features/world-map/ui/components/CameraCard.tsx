import { sharedCameraRead, cameraPictureKey } from '../sharedCameraRead';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { ChevronLeft, ChevronRight, Play, Search, Square } from 'lucide-react';
import { frameNear, readCameraFrames, recordCameraFrame, type CameraFrame } from '../../runtime/cameraFrames';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { cameraChoices, cameraImagePath, searchCameras, type CameraChoice, type PinnedCamera } from '../cameraCard';
import { useCameraLayers } from '../layerInsightStore';
import AddToInvestigation from '../../../investigations/ui/AddToInvestigation';
import './cameraCard.css';

export type CameraLayerSwitch = { id: string; label: string; on: boolean };
/** One moment the camera can show: live, or an earlier picture from its provider or recorded here. */
type Moment = { minutesAgo?:number; at: number; url: string; origin: 'provider' | 'recorded' };
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const ago = (ms: number) => { const minutes = Math.max(1, Math.round(ms / 60_000)); return minutes >= 90 ? `${Math.round(minutes / 60)} h ago` : `${minutes} min ago`; };
const RECORD_EVERY_MS = 60_000;

/** Recorded while a camera is open or pinned, so it can be looked back at. Nothing runs for a hidden window. */
export function useCameraRecorder(camera: PinnedCamera | null, onFrame?: (frame: CameraFrame) => void, onPicture?: (blob: Blob) => void) {
  const observed = useRef(onPicture); observed.current = onPicture;
  const told = useRef(onFrame); told.current = onFrame;
  const id = camera && cameraPictureKey(camera), seen = useScreenShown();
  useEffect(() => {
    if (!camera || !seen) return;
    const owner = new AbortController();
    const take = async () => {
      const picture = await sharedCameraRead(camera, owner.signal);
      if (!picture || owner.signal.aborted || !picture.blob.type.startsWith('image/')) return;
      observed.current?.(picture.blob);
      const frame = await recordCameraFrame(camera.id, async () => picture, owner.signal);
      if (!frame || owner.signal.aborted) return;
      told.current?.(frame);
      void import('../../runtime/visualLayerMemory').then(module => module.retainCameraObservation(camera, frame))
        .catch(() => console.warn('Camera receipt could not be queued. Retrying on next frame.'));
    };
    void take();
    const timer = startVisibilityOwnedInterval(() => { void take(); }, RECORD_EVERY_MS);
    return () => { owner.abort(); timer.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one recording per camera
  }, [id, seen]);
}

/** The camera's live picture: read through the app every minute, or its short provider clip when asked. */
function LivePicture({ camera, onTime }: { camera: PinnedCamera; onTime(at: number | null): void }) {
  const [source, setSource] = useState<string>(''), [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading');
  const held = useRef(''), seen = useScreenShown();
  const identity = cameraPictureKey(camera);
  const latestCamera = useRef(camera);
  latestCamera.current = camera;
  const retry = useRef<AbortController | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const picture = await sharedCameraRead(latestCamera.current, signal);
      if (signal.aborted) return;
      if (!picture || !picture.blob.size) { setState(current => current === 'shown' ? current : 'failed'); return; }
      const next = URL.createObjectURL(picture.blob), old = held.current;
      held.current = next; setSource(next); setState('shown'); onTime(picture.at);
      if (old) window.setTimeout(() => URL.revokeObjectURL(old), 1500);
    } catch { if (!signal.aborted) setState(current => current === 'shown' ? current : 'failed'); }
  }, [identity, onTime]);
  useEffect(() => () => { if (held.current) { URL.revokeObjectURL(held.current); held.current = ''; } }, []);
  useEffect(() => {
    if (!seen) return;
    const owner = new AbortController();
    void load(owner.signal);
    const timer = startVisibilityOwnedInterval(() => { void load(owner.signal); }, RECORD_EVERY_MS);
    return () => { owner.abort(); retry.current?.abort(); timer.stop(); };
  }, [load, seen]);
  return source ? <img src={source} alt={camera.name} decoding="async"/>
    : <div className="camera-empty">{state === 'failed' ? <><span>This camera's picture is not available now.</span><button type="button" onClick={() => { setState('loading'); retry.current?.abort(); retry.current = new AbortController(); void load(retry.current.signal); }}>Try again</button></> : <span role="status">Reading the picture…</span>}</div>;
}

export default function CameraCard({ info, camera, layers, onToggleLayer, onSelect, mapTime, pinned }: {
  info: any; camera: PinnedCamera; layers: CameraLayerSwitch[]; onToggleLayer(id: string): void; onSelect(info: any): void; mapTime: Date | null; pinned: boolean;
}) {
  const [frames, setFrames] = useState<CameraFrame[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false), [clip, setClip] = useState(false), seen = useScreenShown();
  const [liveAt, setLiveAt] = useState<number | null>(null);
  const [query, setQuery] = useState(''), [only, setOnly] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null), openedAt = useMemo(() => Date.now(), [camera.id]);
  // The order the arrows step through starts from the camera that was opened first, so stepping walks outwards from it.
  const [anchor, setAnchor] = useState({ lat: camera.lat, lng: camera.lng });
  const stepping = useRef(false);
  useEffect(() => { if (stepping.current) stepping.current = false; else setAnchor({ lat: camera.lat, lng: camera.lng }); }, [camera.id, camera.lat, camera.lng]);
  const cameraLayers = useCameraLayers();
  const choices = useMemo(() => cameraChoices(cameraLayers, anchor), [cameraLayers, anchor]);
  const inLayer = useMemo(() => only ? choices.filter(choice => choice.layerId === only || choice.id === camera.id) : choices, [choices, only, camera.id]);
  const place = inLayer.findIndex(choice => choice.id === camera.id);
  // The list is always open under the picture (owner, 30 Nov 2026: use the card's empty space): nearest first, or what
  // is searched for. The open camera stays in view as the arrows step.
  const found = useMemo(() => searchCameras(choices, query, only), [choices, query, only]);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }); }, [camera.id, found]);
  const go = (choice: CameraChoice | undefined) => { if (!choice) return; stepping.current = true; onSelect(choice.info); };
  const step = (by: number) => { if (inLayer.length > 1) go(inLayer[(Math.max(0, place) + by + inLayer.length) % inLayer.length]); };

  useEffect(() => {
    let live = true;
    setFrames([]); setChosen(null); setPlaying(false); setClip(false); setLiveAt(null);
    void readCameraFrames(camera.id).then(value => { if (live) setFrames(value); });
    return () => { live = false; };
  }, [camera.id]);
  useCameraRecorder(mapTime ? null : camera, frame => setFrames(current => [...current.filter(item => item.at !== frame.at), frame]));
  const urls = useMemo(() => frames.map(frame => URL.createObjectURL(frame.blob)), [frames]);
  useEffect(() => () => urls.forEach(url => URL.revokeObjectURL(url)), [urls]);
  const moments = useMemo<Moment[]>(() => {
    const provider = (mapTime ? [] : camera.history || []).map(item => ({ minutesAgo:item.minutesAgo, at: openedAt - item.minutesAgo * 60_000, url: cameraImagePath(item.url), origin: 'provider' as const }));
    return [...provider, ...frames.map((frame, index) => ({ at: frame.at, url: urls[index], origin: 'recorded' as const }))].sort((a, b) => a.at - b.at);
  }, [camera.history, openedAt, frames, urls, mapTime]);
  // Follow the map time when older pictures arrive asynchronously. Live mode keeps the user's own selection.
  useEffect(() => { if (!mapTime) setChosen(null); }, [mapTime]);
  useEffect(() => {
    if (!mapTime) return;
    const near = frameNear(moments, mapTime.getTime());
    setChosen(near >= 0 ? near : null);
  }, [mapTime, moments]);
  useEffect(() => {
    if (!playing || !seen) return;
    const timer = startVisibilityOwnedInterval(() => setChosen(current => {
      const next = (current === null ? -1 : current) + 1;
      if (next >= moments.length) { setPlaying(false); return null; }
      return next;
    }), 650);
    return () => timer.stop();
  }, [playing, moments.length, seen]);
  useEffect(() => { const owned = video.current; return () => { if (owned) { owned.pause(); owned.removeAttribute('src'); owned.load(); } }; }, [clip, camera.id, seen]);
  const shown = chosen !== null ? moments[chosen] : undefined;
  // A publisher's rolling archive URL does not establish an exact historical capture.
  const shownTime = shown?.origin === 'provider' ? `Provider · about ${shown.minutesAgo} min earlier` : shown ? `${clock(shown.at)} · ${ago(Date.now() - shown.at)}` : '';
  const first = moments[0]?.at, span = first ? Math.max(1, Date.now() - first) : 1;
  const left = (at: number) => `${Math.min(100, Math.max(0, (at - (first || 0)) / span * 100))}%`;
  const provided = mapTime ? 0 : camera.history?.length || 0;
  const pastMissing = Boolean(mapTime && !shown);
  return <section className="camera-card" aria-label={`Camera: ${camera.name}`} onKeyDown={event => {
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); } else if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
  }}>
    <div className="camera-picture" data-past={Boolean(shown || mapTime)}>
      {shown ? <img key={shown.url} src={shown.url} alt={`${camera.name}, ${shownTime}`} decoding="async"/>
        : pastMissing ? <div className="camera-empty"><span>No earlier picture is available near this map time.</span></div>
        : clip && seen && camera.video ? <video ref={video} src={camera.video} autoPlay loop muted playsInline preload="metadata" onError={() => setClip(false)}/>
        : <LivePicture key={camera.id} camera={camera} onTime={setLiveAt}/>}
      <span className="camera-when">{shown ? shownTime : pastMissing ? 'Historical picture unavailable' : clip ? 'Provider clip' : liveAt ? `Latest · ${clock(liveAt)}` : 'Latest'}</span>
      {camera.video && !shown && !mapTime && <button type="button" className="camera-clip" onClick={() => setClip(value => !value)}>{clip ? <><Square size={11}/>Picture</> : <><Play size={12}/>Clip</>}</button>}
      {inLayer.length > 1 && <><button type="button" className="camera-step is-back" aria-label="Previous camera" title="Previous camera" onClick={() => step(-1)}><ChevronLeft size={20}/></button>
        <button type="button" className="camera-step is-next" aria-label="Next camera" title="Next camera" onClick={() => step(1)}><ChevronRight size={20}/></button></>}
    </div>
    <div className="camera-time">
      {moments.length > 0 ? <>
        <button type="button" className="camera-play" aria-label={playing ? 'Stop' : 'Play earlier pictures'} onClick={() => { if (playing) setPlaying(false); else { setChosen(0); setPlaying(true); } }}>{playing ? <Square size={11}/> : <Play size={13}/>}</button>
        <div className="camera-rail">
          <input type="range" aria-label="Camera time" aria-valuetext={shown ? shownTime : mapTime ? 'Historical picture unavailable' : 'Live'} min={0} max={mapTime ? moments.length - 1 : moments.length} step={1} value={chosen === null ? (mapTime ? 0 : moments.length) : chosen}
            onChange={event => { const next = Number(event.target.value); setPlaying(false); setChosen(next >= moments.length ? null : next); }}/>
          <i className="camera-ticks" aria-hidden="true">{moments.map((moment, index) => <b key={`${moment.origin}${moment.at}`} data-on={index === chosen} style={{ left: left(moment.at) }}/>)}</i>
          <small><span>{clock(first!)}</span><span>Now</span></small>
        </div>
        <button type="button" className="camera-live" aria-pressed={!shown && !mapTime} disabled={Boolean(mapTime)} title={mapTime ? "Return World Map to live time first" : undefined} onClick={() => { setPlaying(false); setChosen(null); }}>Live</button>
      </> : <p>{mapTime ? 'No earlier pictures are available for this camera.' : pinned ? 'Recording. Earlier pictures appear here as they are taken.' : `${camera.provider} publishes only the latest picture. Pin the camera to record it here.`}</p>}
    </div>
    <p className="camera-facts"><span>{camera.provider}</span><span>{Math.abs(camera.lat).toFixed(4)}° {camera.lat < 0 ? 'S' : 'N'}, {Math.abs(camera.lng).toFixed(4)}° {camera.lng < 0 ? 'W' : 'E'}</span>
      {camera.sourceUrl && /^https?:\/\//i.test(camera.sourceUrl) && <a href={camera.sourceUrl} target="_blank" rel="noopener noreferrer">Provider source</a>}{camera.licenseUrl && /^https?:\/\//i.test(camera.licenseUrl) && <a href={camera.licenseUrl} target="_blank" rel="noopener noreferrer">License terms</a>}
      {moments.length > 0 && <span>{[provided ? `${provided} from the provider` : '', frames.length ? `${frames.length} recorded here` : ''].filter(Boolean).join(' · ')}</span>}
      <AddToInvestigation iconOnly className="camera-keep" items={() => [{ kind: 'place', lat: camera.lat, lng: camera.lng, title: camera.name.slice(0, 500), subtitle: `Camera · ${camera.provider}`.slice(0, 240), from: 'World Map', ...(!shown && !mapTime && camera.image && cameraImagePath(camera.image).length <= 2000 ? { thumb: cameraImagePath(camera.image) } : {}) }]}/></p>
    <div className="camera-find">
      <label><Search size={15}/><input type="search" aria-label="Find a camera" placeholder={choices.length ? `Find in ${choices.length.toLocaleString()} cameras` : 'Find a camera'} value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery(''); } else if (event.key === 'Enter' && found.found[0]) { event.preventDefault(); go(found.found[0]); } }}/>
        <span>{place >= 0 && inLayer.length > 1 ? `${place + 1} of ${inLayer.length.toLocaleString()}` : ''}</span></label>
      <div className="camera-layers" role="group" aria-label="Camera layers">
        <button type="button" aria-pressed={only === null} onClick={() => setOnly(null)}>All</button>
        {layers.map(layer => <button type="button" key={layer.id} data-off={!layer.on} aria-pressed={only === layer.id} title={layer.on ? `Only ${layer.label}` : `Turn on ${layer.label}`} onClick={() => { if (!layer.on) { onToggleLayer(layer.id); setOnly(layer.id); } else setOnly(only === layer.id ? null : layer.id); }}>{layer.label}</button>)}
      </div>
      {choices.length > 0 && <ul className="camera-results" aria-label={query ? 'Cameras found' : 'Nearest cameras'} ref={list}>
        {found.found.map(choice => <li key={choice.id}><button type="button" aria-current={choice.id === camera.id} onClick={() => go(choice)}><strong>{choice.name}</strong><small>{choice.layer} · {choice.km < 10 ? choice.km.toFixed(1) : Math.round(choice.km).toLocaleString()} km</small></button></li>)}
        {!found.total && <li className="camera-none">{only && layers.some(layer => layer.id === only) ? 'Loading this layer, or it has no cameras here.' : 'No camera matches.'}</li>}
        {found.total > found.found.length && <li className="camera-none">{(found.total - found.found.length).toLocaleString()} more. Type to narrow.</li>}
      </ul>}
    </div>
  </section>;
}
