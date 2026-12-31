import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ChevronDown, LocateFixed, Map as MapIcon, RotateCcw, Scan } from 'lucide-react';
import { areaAroundCamera, situationAreaLabel, type SituationArea } from '../situation';
import { areaFields, type AreaDraft, type AreaFields, type AreaReview } from '../situationAreaDraft';
import { areaOutlines, DATE_LINE_FRAME, drawnArea, frameAround, frameViewBox, WORLD_FRAME, type AreaFrame } from '../situationAreaMap';
import type { WorldScene } from '../worldScenes';
import './situationAreaEditor.css';

type Props = {
  draft?: AreaDraft;
  review: AreaReview;
  original: SituationArea | null;
  readCamera(): WorldScene['camera'];
  onDraft(draft?: AreaDraft): void;
  disabled: boolean;
};

type Drag = {
  id: number; box: DOMRect; start: { x: number; y: number };
  view: AreaFrame; frameId?: number; candidate?: SituationArea | null;
};
const point = (event: PointerEvent<SVGSVGElement>, box: DOMRect) =>
  ({ x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
const grid = Array.from({ length: 23 }, (_, i) => `M${(i + 1) * 60},0v360`).join('') +
  Array.from({ length: 5 }, (_, i) => `M0,${(i + 1) * 60}h1440`).join('');

/** Only the open disclosure needs coastline geometry. Coordinate entry remains available
 * if the local asset is missing. During a drag, only this preview changes. */
function AreaMap({ area, frame, onDraw, disabled }: {
  area: SituationArea | null; frame: AreaFrame; onDraw(area: SituationArea): void; disabled: boolean;
}) {
  const [land, setLand] = useState<string>();
  const [attempt, retry] = useState(0);
  const [preview, setPreview] = useState<SituationArea | null>(null);
  const [hint, setHint] = useState('');
  const drag = useRef<Drag | null>(null);
  const instructions = useId();
  useEffect(() => {
    let open = true;
    void import('../../widgets/worldLand').then(({ WORLD_LAND_PATHS }) => {
      if (open) setLand(WORLD_LAND_PATHS.join(''));
    }).catch(() => { if (open) setLand(''); });
    return () => { open = false; };
  }, [attempt]);
  useEffect(() => () => {
    if (drag.current?.frameId !== undefined) cancelAnimationFrame(drag.current.frameId);
    drag.current = null;
  }, []);

  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || !event.isPrimary || event.button !== 0 || drag.current) return;
    const node = event.currentTarget, box = node.getBoundingClientRect();
    if (!box.width || !box.height) return;
    event.preventDefault();
    node.focus({ preventScroll: true });
    node.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, box, start: point(event, box), view: frame };
    setHint('');
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const held = drag.current;
    if (!held || held.id !== event.pointerId || disabled) return;
    held.candidate = drawnArea(held.view, held.start, point(event, held.box));
    if (held.frameId === undefined) held.frameId = requestAnimationFrame(() => {
      held.frameId = undefined;
      if (drag.current === held) setPreview(held.candidate ?? null);
    });
  };
  const finish = (event: PointerEvent<SVGSVGElement>, cancelled = false) => {
    const held = drag.current;
    if (!held || held.id !== event.pointerId) return;
    drag.current = null;
    if (held.frameId !== undefined) cancelAnimationFrame(held.frameId);
    setPreview(null);
    if (cancelled || disabled || held.view !== frame) return;
    const end = point(event, held.box);
    const next = drawnArea(frame, held.start, end);
    if (!next || Math.abs(end.x - held.start.x) * held.box.width < 3 || Math.abs(end.y - held.start.y) * held.box.height < 3) {
      setHint('Drag from one corner to the opposite corner.');
      return;
    }
    onDraw(next);
  };
  const selected = preview ?? area;
  return <figure className="world-area-figure">
    {land === '' ? <p role="alert">The local map did not load. Enter coordinates below or{' '}
      <button type="button" onClick={() => { setLand(undefined); retry(value => value + 1); }}>Try again</button></p>
      : !land ? <p role="status">Loading the area map…</p>
      : <svg className="world-area-canvas" role="img" viewBox={frameViewBox(frame)} tabIndex={-1}
          aria-label="Watch area map" aria-describedby={instructions}
          onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event)}
          onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}>
        <path className="world-area-coast" d={land} fillRule="evenodd" vectorEffect="non-scaling-stroke"/>
        {frame.west + frame.width > 180 && <path className="world-area-coast" d={land} transform="translate(720 0)" fillRule="evenodd" vectorEffect="non-scaling-stroke"/>}
        <path className="world-area-grid" d={grid} vectorEffect="non-scaling-stroke"/>
        <path className="world-area-line" d="M720,0v360" vectorEffect="non-scaling-stroke"/>
        {selected && areaOutlines(selected, frame).map(box =>
          <rect key={box.x} {...box} className="world-area-outline" vectorEffect="non-scaling-stroke"/>)}
      </svg>}
    <figcaption id={instructions}>
      {preview ? situationAreaLabel(preview) : hint || 'Drag a rectangle or enter the four bounds. Coastlines by Natural Earth.'}
    </figcaption>
  </figure>;
}

const sides = [
  ['north', 'North latitude'], ['south', 'South latitude'], ['west', 'West longitude'], ['east', 'East longitude'],
] as const;
const initialFrame = (area: SituationArea | null) => area && area.west > area.east ? DATE_LINE_FRAME : WORLD_FRAME;

export default function SituationAreaEditor({ draft, review, original, readCamera, onDraft, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [frame, setFrame] = useState(() => initialFrame(review.area));
  const [cameraError, setCameraError] = useState(false);
  const editor = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (open) editor.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  const body = useId(), message = useId(), help = useId();
  const { area, error, invalid } = review, fields = draft?.fields || areaFields(original);
  const set = (next: AreaDraft | undefined) => {
    setCameraError(false);
    onDraft(next);
  };
  const change = (key: keyof AreaFields, value: string) => {
    const next = { ...fields, [key]: value };
    set({ fields: next });
    // A manual edit can move the box anywhere. Return from a local zoom to show the result.
    if (frame.width < 360) setFrame(WORLD_FRAME);
  };
  const useCurrent = () => {
    const camera = readCamera(), position = areaAroundCamera(camera);
    if (!camera || !position) { setCameraError(true); return; }
    set({ camera, fields: areaFields(position) });
    setFrame(frameAround(position));
  };
  return <div className="world-area-editor" ref={editor} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    }
  }}>
    <div className="world-area-heading">
      <button ref={toggle} type="button" disabled={disabled} aria-expanded={open} aria-controls={body}
        onClick={() => setOpen(value => !value)}>
        <MapIcon size={14} aria-hidden="true"/>Watch area<ChevronDown size={14} aria-hidden="true"/>
      </button>
      <p id={message} data-error={!!error || undefined} aria-live="polite">
        {error || (area ? `${draft && !draft.camera ? 'Selected area' : 'Approximate area'} · ${situationAreaLabel(area)}`
          : 'Waiting for the map position. You can also draw an area.')}
      </p>
    </div>
    <div id={body} hidden={!open}>
      {open && <div className="world-area-layout">
        <div className="world-area-drawing">
          <div role="group" aria-label="Area map view" className="world-area-tools">
            <button type="button" disabled={disabled} aria-pressed={frame === WORLD_FRAME}
              onClick={() => setFrame(WORLD_FRAME)}>World</button>
            <button type="button" disabled={disabled} aria-pressed={frame === DATE_LINE_FRAME}
              title="Center the date line to draw across it" onClick={() => setFrame(DATE_LINE_FRAME)}>Date line</button>
            <button type="button" disabled={disabled || !area} onClick={() => area && setFrame(frameAround(area))}>
              <Scan size={14} aria-hidden="true"/>Zoom to area
            </button>
          </div>
          <AreaMap frame={frame} area={area} disabled={disabled} onDraw={box => set({ fields: areaFields(box) })}/>
        </div>
        <div className="world-area-values">
          <div className="world-area-fields">
            {sides.map(([key, label]) => <label key={key}>{label}
              <input value={fields[key]} type="text" autoComplete="off" spellCheck={false} maxLength={24}
                disabled={disabled} aria-invalid={invalid?.includes(key) || undefined} aria-describedby={error ? message : help}
                onChange={event => change(key, event.target.value)}/>
            </label>)}
          </div>
          <p id={help}>Degrees south of the equator or west of Greenwich are negative. To cross 180°, draw in Date line view or set west greater than east.</p>
          <div className="world-area-tools">
            <button type="button" disabled={disabled} onClick={useCurrent}><LocateFixed size={14} aria-hidden="true"/>Use current map position</button>
            <button type="button" disabled={disabled} onClick={() => { set(undefined); setFrame(initialFrame(original)); }}>
              <RotateCcw size={14} aria-hidden="true"/>Reset area
            </button>
          </div>
          {cameraError && <p role="alert">Map position unavailable. Your bounds are unchanged.</p>}
        </div>
      </div>}
    </div>
  </div>;
}
