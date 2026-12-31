import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CameraOff, Cctv, ChevronRight, MapPin, Newspaper, PanelsTopLeft, X } from 'lucide-react';
import { mapProjector, type MapViewCamera } from '../../runtime/mapProjection';
import { groundUnder } from '../../runtime/layerGlyphs';
import { closeMapLevel, newsLocationLabel, planCloseMapPreview, type Box, type CloseMapEntry, type CloseMapLevel, type PreviewPlacement } from '../closeMapPreview';
import { detailDistanceKm } from '../detailFocus';
import { sharedCameraRead } from '../sharedCameraRead';
import type { PinnedCamera } from '../cameraCard';
import type { MapInsets } from '../situationOverlay';
import './closeMapPreview.css';

type MapElement = HTMLElement & MapViewCamera;
type Still = { state: 'ready'; url: string; at: number; timeBasis: 'provider-modified' | 'retrieved'; providerTimeLabel?: string } | { state: 'unavailable' };
const CAMERA_EVENTS = ['gmp-centerchange', 'gmp-headingchange', 'gmp-tiltchange', 'gmp-rangechange', 'gmp-rollchange', 'gmp-steadychange', 'gods-eye-map-wake'];
const PRESETS: Record<CloseMapLevel, number> = { district: 4_500, street: 1_500, junction: 500 };
const labels: Record<CloseMapLevel, string> = { district: 'District', street: 'Street', junction: 'Junction' };
const timestamp = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
const clockUtc = (at: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(at) + ' UTC';
const cameraOffline = (camera: PinnedCamera) => /^(offline|inactive|disabled|out of service|unavailable|not available)$/i.test(camera.status?.trim() || '');
const cameraCanShow = (camera: PinnedCamera) => Boolean(camera.image || camera.txdot) && !cameraOffline(camera);
const shortStill = (still: Still | undefined) => still?.state === 'ready' ? still.providerTimeLabel ? `Provider time ${still.providerTimeLabel}` : `${still.timeBasis === 'provider-modified' ? 'Modified' : 'Retrieved'} ${clockUtc(still.at)}` : still?.state === 'unavailable' ? 'Still unavailable' : 'Reading still…';
const labelStill = (still: Still | undefined) => !still ? 'Reading still…' : still.state === 'unavailable' ? 'Still unavailable' : still.providerTimeLabel ? `Provider time ${still.providerTimeLabel}` : `${still.timeBasis === 'provider-modified' ? 'Provider modified' : 'Retrieved'} ${timestamp(still.at)}`;

/** A small session-only image cache. A zoom reads visible stills, with no recording or durable writes.
 * Abort the underlying request when the card goes away. A comparison reuses the same object URLs. */
function usePreviewStills(cameras: readonly PinnedCamera[], enabled: boolean) {
  const cache = useRef(new Map<string, Still>()), pending = useRef(new Map<string, { owner: AbortController; timer: number }>());
  const expires = useRef(new Map<string, number>());
  const wanted = useRef(new Set<string>());
  const ownerWindow = useOwnerWindow();
  const [revision, setRevision] = useState(0);
  const desired = useMemo(() => new Map(cameras.map(camera => [camera.id, camera])), [cameras]);
  useEffect(() => {
    if (!enabled || !desired.size) return;
    const timer = startVisibilityOwnedInterval(() => setRevision(n => n + 1), 60_000, { ownerWindow });
    return () => timer.stop();
  }, [enabled, desired.size, ownerWindow]);
  useEffect(() => {
    wanted.current = new Set(desired.keys());
    const replace = (id: string, still: Still) => {
      const old = cache.current.get(id);
      cache.current.set(id, still);
      expires.current.set(id, Date.now() + 59_000);
      if (old?.state === 'ready') URL.revokeObjectURL(old.url);
    };
    const update = () => setRevision(value => value + 1);
    for (const [id, request] of pending.current) {
      if (enabled && desired.has(id)) continue;
      window.clearTimeout(request.timer); request.owner.abort(); pending.current.delete(id);
    }
    if (!enabled) return;
    for (const [id, camera] of desired) {
      if (pending.current.size >= 2) break;
      if ((expires.current.get(id) || 0) > Date.now() || pending.current.has(id) || !cameraCanShow(camera)) continue;
      const owner = new AbortController();
      const timer = window.setTimeout(async () => {
        const timeout = window.setTimeout(() => owner.abort(), 12_000);
        try {
          const picture = await sharedCameraRead(camera, owner.signal);
          if (owner.signal.aborted) return;
          const still: Still = picture && picture.blob.type.startsWith('image/') && picture.blob.size > 0 && picture.blob.size <= 3_000_000
            ? { state: 'ready', url: URL.createObjectURL(picture.blob), at: picture.at, timeBasis: picture.timeBasis, providerTimeLabel: picture.providerTimeLabel }
            : { state: 'unavailable' };
          replace(id, still); update();
        } catch {
          if (!owner.signal.aborted || pending.current.get(id)?.owner === owner) { replace(id, { state: 'unavailable' }); update(); }
        } finally {
          window.clearTimeout(timeout);
          if (pending.current.get(id)?.owner === owner) pending.current.delete(id);
          if (cache.current.size > 10) {
            for (const [key, item] of cache.current) {
              if (wanted.current.has(key)) continue;
              if (item.state === 'ready') URL.revokeObjectURL(item.url);
              cache.current.delete(key); expires.current.delete(key);
              if (cache.current.size <= 10) break;
            }
          }
        }
      }, 380);
      pending.current.set(id, { owner, timer });
    }
  }, [desired, enabled, revision]);
  useEffect(() => () => {
    for (const request of pending.current.values()) { window.clearTimeout(request.timer); request.owner.abort(); }
    pending.current.clear();
    for (const item of cache.current.values()) if (item.state === 'ready') URL.revokeObjectURL(item.url);
    cache.current.clear(); expires.current.clear();
  }, []);
  return useMemo(() => new Map(cache.current), [revision]);
}
function StillPicture({ camera, still }: { camera: PinnedCamera; still?: Still }) {
  const [failed, setFailed] = useState<string>();
  if (still?.state === 'ready' && failed !== still.url) return <img src={still.url} decoding="async" alt={`Still from ${camera.name}`} onError={() => setFailed(still.url)}/>;
  const unavailable = !cameraCanShow(camera) || still?.state === 'unavailable' || Boolean(failed);
  return <div className="close-preview-empty"><CameraOff size={21} aria-hidden="true"/><span>{unavailable ? 'Still unavailable' : 'Reading still…'}</span></div>;
}
function CameraComparison({ cameras, ids, setIds, stills, onClose }: { cameras: (CloseMapEntry & { kind: 'camera' })[]; ids: [string, string]; setIds(ids: [string, string]): void; stills: ReadonlyMap<string, Still>; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { const node = dialog.current; node?.showModal(); return () => { if (node?.open) node.close(); }; }, []);
  return <dialog ref={dialog} className="close-preview-comparison" aria-label="Compare cameras" onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="close-preview-comparison-inner">
      <header><h2><PanelsTopLeft size={19}/>Compare cameras</h2><small>Independent stills</small><button type="button" aria-label="Close comparison" onClick={onClose}><X size={19}/></button></header>
      <div className="close-preview-comparison-grid">{ids.map((id, index) => {
        const entry = cameras.find(row => row.camera.id === id), other = ids[index === 0 ? 1 : 0];
        if (!entry) return null;
        const { camera } = entry, still = stills.get(camera.id);
        return <article key={index}>
          <label><span>Camera {index + 1}</span><select value={id} onChange={event => setIds(index === 0 ? [event.target.value, other] : [other, event.target.value])}>{cameras.map(row => <option key={row.camera.id} disabled={row.camera.id === other} value={row.camera.id}>{row.camera.name}</option>)}</select></label>
          <div className="close-preview-compare-media"><StillPicture camera={camera} still={still}/></div>
          <strong>{camera.name}</strong><p>{camera.provider} · {labelStill(still)}</p>
          <div className="close-preview-compare-actions"><button type="button" onClick={() => { onClose(); entry.onSelect(); }}>Camera details <ChevronRight size={13}/></button>{camera.sourceUrl && /^https?:\/\//i.test(camera.sourceUrl) && <a href={camera.sourceUrl} target="_blank" rel="noopener noreferrer">Provider source</a>}{camera.licenseUrl && /^https?:\/\//i.test(camera.licenseUrl) && <a href={camera.licenseUrl} target="_blank" rel="noopener noreferrer">License terms</a>}</div>
        </article>;
      })}</div>
      <footer>Each still has its own retrieval or provider modification time. Capture times may differ.</footer>
    </div>
  </dialog>;
}

export default function CloseMapPreviewLayer({ map, level, entries, broadNews, blocked, mapTime, lite = false }: {
  lite?:boolean;
  map: MapElement; level: CloseMapLevel; entries: readonly CloseMapEntry[]; broadNews: readonly (CloseMapEntry & { kind: 'news' })[]; blocked: MapInsets; mapTime: Date | null;
}) {
  const root = useRef<HTMLDivElement>(null), layoutRef = useRef<() => void>(() => {});
  const measurements = useRef({ width: 0, height: 0, top: 112, bottom: 100 });
  const [layout, setLayout] = useState<{ rows: PreviewPlacement[]; bounds: Box }>({ rows: [], bounds: { left: 0, top: 0, right: 0, bottom: 0 } });
  const [compare, setCompare] = useState<[string, string] | null>(null);
  const replay = Boolean(mapTime);
  layoutRef.current = () => {
    const { width, height, top, bottom } = measurements.current;
    const currentLevel = closeMapLevel(map.range ?? 0);
    const bounds = { left: blocked.left + 12, top: top + 44, right: width - blocked.right - 12, bottom: height - Math.max(bottom, blocked.bottom ?? 0) - 12 };
    const project = currentLevel ? mapProjector(map, width, height, 0) : null;
    const rows = project ? planCloseMapPreview(entries, currentLevel!, (lat, lng) => project(lat, lng, groundUnder(map)), bounds, !replay, lite) : [];
    setLayout({ rows, bounds });
  };
  useLayoutEffect(() => {
    const host = root.current, win = host?.ownerDocument.defaultView;
    if (!host || !win) return;
    let frame = 0;
    const schedule = () => { if (!frame) frame = win.requestAnimationFrame(() => { frame = 0; layoutRef.current(); }); };
    const parent = host.closest('main');
    const measure = () => {
      const rect = host.getBoundingClientRect();
      const header = parent?.querySelector('.world-map-header')?.getBoundingClientRect();
      const controls = parent?.querySelector('.world-map-camera-controls')?.getBoundingClientRect();
      const tray = parent?.querySelector('.world-camera-tray')?.getBoundingClientRect();
      measurements.current = { width: host.clientWidth, height: host.clientHeight, top: Math.max(22, header ? header.bottom - rect.top + 14 : 104, tray ? tray.bottom - rect.top + 10 : 0), bottom: Math.max(76, controls ? rect.bottom - controls.top + 12 : 0) };
      schedule();
    };
    const observer = new win.ResizeObserver(measure);
    observer.observe(host);
    for (const node of parent?.querySelectorAll('.world-map-header,.world-map-camera-controls,.world-camera-tray') || []) observer.observe(node);
    for (const event of CAMERA_EVENTS) map.addEventListener(event, schedule);
    measure();
    return () => { observer.disconnect(); for (const event of CAMERA_EVENTS) map.removeEventListener(event, schedule); win.cancelAnimationFrame(frame); };
  }, [map, blocked]);
  useLayoutEffect(() => { layoutRef.current(); }, [level, entries, blocked, replay, lite]);
  const cameras = useMemo(() => {
    const center = map.center;
    const nearby = entries.filter((entry): entry is CloseMapEntry & { kind: 'camera' } => entry.kind === 'camera');
    return center ? nearby.filter(entry => detailDistanceKm(entry, center) <= Math.max(8, (map.range || 0) / 1000))
      .sort((a, b) => detailDistanceKm(a, center) - detailDistanceKm(b, center) || a.id.localeCompare(b.id)).slice(0, 30) : [];
  }, [entries, map, level]);
  const selectedCameras = useMemo(() => {
    const selected = new Map<string, PinnedCamera>();
    if (!compare) for (const row of layout.rows) if (row.box && row.entry.kind === 'camera') selected.set(row.entry.camera.id, row.entry.camera);
    for (const entry of cameras) if (compare?.includes(entry.camera.id)) selected.set(entry.camera.id, entry.camera);
    return [...selected.values()];
  }, [layout.rows, cameras, compare]);
  const stills = usePreviewStills(selectedCameras, !replay);
  useEffect(() => { if (compare && (replay || !compare.every(id => cameras.some(row => row.camera.id === id)))) setCompare(null); }, [compare, cameras, replay]);
  const openComparison = () => {
    const visible = layout.rows.flatMap(row => row.box && row.entry.kind === 'camera' ? [row.entry.camera.id] : []);
    const ids = [...new Set([...visible, ...cameras.map(row => row.camera.id)])].filter(id => cameras.some(row => row.camera.id === id));
    if (ids.length >= 2) setCompare([ids[0], ids[1]]);
  };
  const area = broadNews[0];
  return <div className="world-close-preview-layer" ref={root} aria-label={`${labels[level]} map previews`}>
    {layout.bounds.right - layout.bounds.left >= 220 && <div className="close-preview-toolbar" style={{ left: layout.bounds.left, top: layout.bounds.top - 39, maxWidth: layout.bounds.right - layout.bounds.left }}>
      <div role="group" aria-label="Close map range">{(Object.keys(PRESETS) as CloseMapLevel[]).map(key => <button key={key} type="button" aria-pressed={key === level} title={`${labels[key]} view`} onClick={() => { map.range = PRESETS[key]; }}>{labels[key]}</button>)}</div>
      {!replay && cameras.length >= 2 && <button type="button" onClick={openComparison}><PanelsTopLeft size={15}/> Compare cameras</button>}
      {replay && cameras.length > 0 && <span title="Open a camera to inspect available earlier pictures">Past view · camera locations</span>}
    </div>}
    <svg className="close-preview-leaders" aria-hidden="true">{layout.rows.map(({ entry, at, connector }) => connector && <g key={entry.id} data-kind={entry.kind}><line x1={at.x} y1={at.y} x2={connector.x} y2={connector.y}/><circle cx={at.x} cy={at.y} r={5}/></g>)}</svg>
    {layout.rows.map(({ entry, at, box }) => {
      const isCamera = entry.kind === 'camera', name = isCamera ? entry.camera.name : entry.news.title;
      if (!box) return <button key={entry.id} type="button" className="close-preview-marker" data-kind={entry.kind} data-offline={isCamera && !cameraCanShow(entry.camera) || undefined} style={{ left: at.x, top: at.y }} title={name} aria-label={`${isCamera ? 'Camera' : 'Story'}: ${name}`} onClick={entry.onSelect}>{isCamera ? cameraCanShow(entry.camera) ? <Cctv size={17}/> : <CameraOff size={17}/> : <Newspaper size={16}/>}</button>;
      const style = { left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top };
      if (entry.kind === 'camera') {
        const still = stills.get(entry.camera.id);
        return <button key={entry.id} type="button" className="close-preview-card close-preview-camera" style={style} aria-label={`Camera: ${name}. ${labelStill(still)}`} onClick={entry.onSelect}>
          <span className="close-preview-picture"><StillPicture camera={entry.camera} still={still}/></span><strong title={name}>{name}</strong>
          <small><Cctv size={14}/><span>{entry.camera.provider} · Still</span></small><small className="close-preview-time" title={labelStill(still)}>{cameraCanShow(entry.camera) ? shortStill(still) : 'Still unavailable'}</small>{entry.camera.licenseUrl && <small className="close-preview-license">License in camera details</small>}
        </button>;
      }
      const news = entry.news;
      return <button key={entry.id} type="button" className="close-preview-card close-preview-news" style={style} onClick={entry.onSelect} aria-label={`Story: ${name}. ${newsLocationLabel(news)}`}>
        <small className="close-preview-kicker"><Newspaper size={15}/><span>{news.locationName || newsLocationLabel(news)}</span><ChevronRight size={15}/></small>
        <strong title={name}>{name}</strong><small title={news.source + (news.timestamp > 0 ? ` · ${timestamp(news.articleTimestamp || news.timestamp)}` : '')}>{news.source}{news.timestamp > 0 ? ` · ${clockUtc(news.articleTimestamp || news.timestamp)}` : ''}</small>
      </button>;
    })}
    {area && layout.bounds.right - layout.bounds.left >= 310 && layout.bounds.bottom - layout.bounds.top > 180 && <button type="button" className="close-preview-area" style={{ left: layout.bounds.left, top: layout.bounds.bottom + 15, maxWidth: layout.bounds.right - layout.bounds.left }} title={area.news.title} onClick={area.onSelect}><MapPin size={14}/><span>{area.news.locationName} · {newsLocationLabel(area.news)}{broadNews.length > 1 ? ` · ${broadNews.length} area stories` : ''}</span><ChevronRight size={13}/></button>}
    {compare && !replay && <CameraComparison cameras={cameras} ids={compare} setIds={setCompare} stills={stills} onClose={() => setCompare(null)}/>}
  </div>;
}
