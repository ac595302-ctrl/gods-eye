import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, ChevronsDown, ChevronsUp, X } from 'lucide-react';
import {
  adjustMapSelection, initialMapSelection, MIN_CAPTURE_WITH_PANELS, MIN_MAP_FRAME, reflowMapSelection, SNAP_FRAMES,
  type MapFrameSelection, type MapFrameSize, type MapResizeHandle, type MapSnapFrame,
} from '../mapCaptureGeometry';

export type MapCaptureOptions = { frame: MapSnapFrame; hidePanels: boolean };

const handles: ReadonlyArray<[MapResizeHandle, string]> = [
  ['nw', 'top left'], ['n', 'top'], ['ne', 'top right'], ['e', 'right'],
  ['se', 'bottom right'], ['s', 'bottom'], ['sw', 'bottom left'], ['w', 'left'],
];
const sizeOf = (main: HTMLElement): MapFrameSize => {
  const { width, height } = main.getBoundingClientRect();
  return { width, height };
};
const sameSize = (a: MapFrameSize, b: MapFrameSize) => Math.abs(a.width - b.width) < .1 && Math.abs(a.height - b.height) < .1;
const focusable = 'button:not(:disabled), [tabindex="0"]';

export default function MapCaptureEditor({ main, options, onOptions, sceneName, titleStrip, onTitle, available, onCancel, onCapture }: {
  main: HTMLElement;
  options: MapCaptureOptions;
  onOptions(next: MapCaptureOptions): void;
  sceneName?: string;
  titleStrip?: 'standard' | 'cinematic';
  onTitle(style?: 'standard' | 'cinematic'): void;
  available: boolean;
  onCancel(): void;
  onCapture(selection: MapFrameSelection): void;
}) {
  const label = useId(), instructions = useId(), dimensions = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState(() => initialMapSelection(sizeOf(main), options.frame));
  const rect = selection.rect;
  const [controlsAbove, setControlsAbove] = useState(false);
  const editedBasis = useRef<MapFrameSelection | null>(null);
  const lastBounds = useRef(selection.bounds);
  const drag = useRef<{ pointer: number; start: MapFrameSelection; handle: MapResizeHandle; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const resize = () => {
      const bounds = sizeOf(main);
      if (sameSize(lastBounds.current, bounds)) return;
      lastBounds.current = bounds;
      drag.current = null;
      // Use the last operator edit as the reference, so a resize and its
      // reversal cannot progressively shrink a fixed-ratio picture.
      setSelection(editedBasis.current ? reflowMapSelection(editedBasis.current, bounds, options.frame) : initialMapSelection(bounds, options.frame));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(main);
    resize();
    return () => observer.disconnect();
  }, [main, options.frame]);

  const chooseFrame = (frame: MapSnapFrame) => {
    editedBasis.current = null;
    drag.current = null;
    lastBounds.current = sizeOf(main);
    setSelection(initialMapSelection(lastBounds.current, frame));
    onOptions({ ...options, frame });
  };
  const startDrag = (event: PointerEvent<HTMLButtonElement>, handle: MapResizeHandle) => {
    if (event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, start: selection, handle, x: event.clientX, y: event.clientY };
  };
  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    event.stopPropagation();
    const next = adjustMapSelection(active.start, options.frame, active.handle, event.clientX - active.x, event.clientY - active.y);
    editedBasis.current = next;
    setSelection(next);
  };
  const stopDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  };
  const keyAdjust = (event: KeyboardEvent<HTMLButtonElement>, handle: MapResizeHandle) => {
    const step = event.shiftKey ? 32 : 8;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    event.stopPropagation();
    const next = adjustMapSelection(selection, options.frame, handle, dx, dy);
    editedBasis.current = next;
    setSelection(next);
  };
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    // The map tool underneath must not handle this Escape or camera keyboard motion.
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Tab') {
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>(focusable)];
      const first = items[0], last = items.at(-1), current = event.currentTarget.ownerDocument.activeElement;
      if (event.shiftKey && current === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  };
  const pointer = (handle: MapResizeHandle) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => startDrag(event, handle),
    onPointerMove: moveDrag, onPointerUp: stopDrag, onPointerCancel: stopDrag, onLostPointerCapture: stopDrag,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => keyAdjust(event, handle),
  });
  const omitPanels = rect.width < MIN_CAPTURE_WITH_PANELS;
  const canFit = rect.width >= MIN_MAP_FRAME.width && rect.height >= MIN_MAP_FRAME.height;
  const capture = () => {
    const bounds = sizeOf(main);
    if (!sameSize(bounds, selection.bounds)) {
      lastBounds.current = bounds;
      setSelection(editedBasis.current ? reflowMapSelection(editedBasis.current, bounds, options.frame) : initialMapSelection(bounds, options.frame));
      return;
    }
    onCapture(selection);
  };

  return createPortal(<div ref={dialog} className="world-capture-editor" role="dialog" aria-modal="true"
    aria-labelledby={label} aria-describedby={instructions} onKeyDown={navigate} onPointerDown={event => event.stopPropagation()}
    onWheel={event => event.stopPropagation()}>
    <div className="world-capture-region" data-testid="map-capture-region" onFocus={event => {
      // Keyboard focus can enter a handle behind the floating palette.
      const control = event.target;
      if (!control.hasAttribute('data-handle') || !control.matches(':focus-visible')) return;
      const box = control.getBoundingClientRect();
      const menu = dialog.current?.querySelector('.world-capture-controls')?.getBoundingClientRect();
      if (menu && box.right > menu.left && box.left < menu.right && box.top < menu.bottom && box.bottom > menu.top) {
        const area = main.getBoundingClientRect();
        setControlsAbove(box.top + box.height / 2 > area.top + area.height / 2);
      }
    }} style={{
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    }}>
      {options.frame !== 'map' && <>
        <button type="button" className="world-capture-move" aria-label="Move picture frame" aria-describedby={dimensions} {...pointer('move')}/>
        {handles.map(([handle, name]) => <button key={handle} type="button" className="world-capture-handle"
          data-handle={handle} aria-label={'Resize ' + name} aria-describedby={dimensions} {...pointer(handle)} />)}
      </>}
    </div>
    <section className="world-capture-controls" data-above={controlsAbove || undefined}>
      <div className="world-capture-heading">
        <h3 id={label}>Picture options</h3>
        <p id={dimensions} className="world-capture-dimensions" title="Frame size before desktop scaling">{Math.round(rect.width)} × {Math.round(rect.height)}</p>
        <button type="button" className="ge-btn ge-btn-small world-capture-close" aria-label={controlsAbove ? 'Move options to bottom' : 'Move options to top'}
          title={controlsAbove ? 'Move options to bottom' : 'Move options to top'} onClick={() => setControlsAbove(value => !value)}>
          {controlsAbove ? <ChevronsDown aria-hidden="true"/> : <ChevronsUp aria-hidden="true"/>}
        </button>
        <button type="button" className="ge-btn ge-btn-small world-capture-close" aria-label="Cancel capture" onClick={onCancel}><X aria-hidden="true"/></button>
      </div>
      <div className="world-capture-presets" role="group" aria-label="Picture frame">
        {SNAP_FRAMES.map(frame => <button type="button" key={frame.id} aria-pressed={options.frame === frame.id}
          title={frame.note} className="world-capture-preset" onClick={() => chooseFrame(frame.id)}>
          <span className="world-capture-frame" data-frame={frame.id} aria-hidden="true"/>
          <span>{frame.label}</span>
          {frame.id === '16:9' && <span className="world-capture-preset-note">X</span>}
        </button>)}
      </div>
      <div className="world-capture-settings">
        <button type="button" role="checkbox" aria-checked={omitPanels || options.hidePanels} disabled={omitPanels} className="world-capture-check-option"
          onClick={() => onOptions({ ...options, hidePanels: !options.hidePanels })}>
          <span className="world-capture-box" aria-hidden="true">{(omitPanels || options.hidePanels) && <Check/>}</span>Leave out panels
        </button>
        {sceneName && (['standard', 'cinematic'] as const).map(style =>
          <button type="button" role="checkbox" key={style} aria-checked={titleStrip === style}
            className="world-capture-check-option" onClick={() => onTitle(titleStrip === style ? undefined : style)}
            title={style === 'cinematic' ? 'Place the situation name and capture time above the map' : 'Place the question and checks below the map'}>
            <span className="world-capture-box" aria-hidden="true">{titleStrip === style && <Check/>}</span>
            {style === 'standard' ? 'Situation title' : 'Cinematic'}
          </button>)}
        <button type="button" className="ge-btn ge-btn-primary ge-btn-small world-capture-take" disabled={!available || !canFit} onClick={capture}>
          <Camera aria-hidden="true"/>Capture
        </button>
      </div>
      {titleStrip === 'cinematic' && <p className="world-capture-cinema-note">
        <img src="/logo-128.png" alt=""/>God’s Eye<span>World Map</span><strong>{sceneName}</strong><span>Capture time in UTC</span>
      </p>}
      <p id={instructions} className="world-capture-instructions">
        {!available ? 'Pictures need the desktop app.' : !canFit ? 'Enlarge the map or select a wider frame.' :
          options.frame === 'map' ? 'Choose Selection for a movable, resizable frame. Map credits stay in the image.' :
          'Drag the frame or its handles. Arrow keys adjust the focused control. Map credits stay in the image.'}
        {available && canFit && ' Review the picture before saving.'}
      </p>
      {available && canFit && omitPanels &&
        <p className="world-capture-instructions">Widen the frame to {MIN_CAPTURE_WITH_PANELS} px to include panels.</p>}
    </section>
  </div>, main);
}
