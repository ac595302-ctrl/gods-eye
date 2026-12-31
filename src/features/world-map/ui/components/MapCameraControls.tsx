import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Globe2, Maximize, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';

type CameraPose = { center: { lat: number; lng: number; altitude: number }; range: number; heading: number; tilt: number };
type CameraElement = HTMLElement & {
  center?: unknown; range?: number | null; heading?: number | null; tilt?: number | null;
  flyCameraTo?(options: { endCamera: CameraPose; durationMillis?: number }): void;
};

/** The map's nearest and farthest camera ranges, in metres: closer than a street, or farther than the whole Earth in view. */
const RANGE_MIN = 120, RANGE_MAX = 40_000_000;
const TILTED = 55;
const MOVE_MS = 420;

const plainCenter = (center: CameraElement['center']) => {
  if (!center) return null;
  const point = center as { lat: number | (() => number); lng: number | (() => number); altitude?: number | (() => number) };
  const read = (value: number | (() => number) | undefined) => typeof value === 'function' ? value.call(point) : value;
  const lat = read(point.lat), lng = read(point.lng);
  return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng, altitude: read(point.altitude) ?? 0 } : null;
};

/** World Map's own camera controls (owner, 17 Dec 2026: Google's grey controls clashed with the island pills; 18 Dec: fewer
 * controls at rest). Fit, zoom and tilt are always there; the compass and the turn buttons appear once the view is turned
 * or tilted, when they have something to do. They stand beside Ask Map (`slot`), or at the right where a host has no row.
 * They only move the camera: no layer, record or model run changes. */
export default function MapCameraControls({ map, slot, homeRange, onFit }: { onFit?: () => void; map: CameraElement | null; slot?: HTMLElement | null; homeRange: number }) {
  const [{ turned, tilted }, setButtons] = useState({ turned: false, tilted: false });
  const compass = useRef<HTMLButtonElement>(null);
  const needle = useRef<SVGSVGElement>(null);

  // A single camera frame can change both heading and tilt several times. Rotate the already
  // mounted compass once. React only needs to know when the controls change state.
  useLayoutEffect(() => {
    if (!map) return;
    const host = map.ownerDocument.defaultView;
    if (!host) return;
    let frame = 0, lastHeading: number | undefined, lastFacing: number | undefined;
    let wasTurned: boolean | undefined, wasTilted: boolean | undefined;
    const read = () => {
      frame = 0;
      const heading = Number(map.heading) || 0;
      const facing = ((Math.round(heading) % 360) + 360) % 360;
      const tilted = Number(map.tilt) > 5, turned = tilted || facing !== 0;
      if (tilted !== wasTilted || turned !== wasTurned) {
        wasTilted = tilted;
        wasTurned = turned;
        setButtons({ tilted, turned });
      }
      if (needle.current && lastHeading !== heading) {
        needle.current.style.transform = `rotate(${-heading}deg)`;
        lastHeading = heading;
      }
      if (compass.current && lastFacing !== facing) {
        compass.current.title = facing ? `Facing ${facing}°. Turn to face north` : 'Facing north';
        compass.current.setAttribute('aria-label', facing ? `Facing ${facing} degrees. Turn to face north` : 'Facing north');
        lastFacing = facing;
      }
    };
    const schedule = () => { if (!frame) frame = host.requestAnimationFrame(read); };
    read();
    map.addEventListener('gmp-headingchange', schedule);
    map.addEventListener('gmp-tiltchange', schedule);
    return () => {
      map.removeEventListener('gmp-headingchange', schedule);
      map.removeEventListener('gmp-tiltchange', schedule);
      host.cancelAnimationFrame(frame);
    };
  }, [map, slot]);

  const move = (change: { range?: number; heading?: number; tilt?: number }) => {
    if (!map) return;
    const center = plainCenter(map.center);
    const range = Math.min(RANGE_MAX, Math.max(RANGE_MIN, change.range ?? (Number(map.range) || RANGE_MAX)));
    const next = { range, heading: change.heading ?? (Number(map.heading) || 0), tilt: change.tilt ?? (Number(map.tilt) || 0) };
    if (map.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !center || typeof map.flyCameraTo !== 'function') {
      map.range = next.range; map.heading = next.heading; map.tilt = next.tilt;
      return;
    }
    map.flyCameraTo({ endCamera: { center, ...next }, durationMillis: MOVE_MS });
  };
  const range = () => Number(map?.range) || RANGE_MAX;
  const turnStyle = turned ? undefined : { display: 'none' };
  const controls = <div className="world-map-camera-controls" role="toolbar" data-turned={turned || undefined} aria-label="Map camera" data-ready={map ? true : undefined} data-place={slot ? 'row' : undefined}>
    <button type="button" className="world-map-fit" disabled={!map} onClick={onFit ?? (() => move({ range: homeRange, heading: 0, tilt: 0 }))} title={onFit ? 'Fit the selected area' : 'Show the whole globe'} aria-label={onFit ? 'Fit the selected area' : 'Fit: show the whole globe'}><Maximize size={14}/><span>Fit</span></button>
    {onFit && <button type="button" disabled={!map} onClick={() => move({ range: homeRange, heading: 0, tilt: 0 })} title="Show the whole globe" aria-label="Show the whole globe"><Globe2 size={15}/></button>}
    <button type="button" disabled={!map} onClick={() => move({ range: range() * 1.8 })} title="Zoom out" aria-label="Zoom out"><Minus size={15}/></button>
    <button type="button" disabled={!map} onClick={() => move({ range: range() / 1.8 })} title="Zoom in" aria-label="Zoom in"><Plus size={15}/></button>
    <button type="button" className="world-map-turn" style={turnStyle} disabled={!map} onClick={() => move({ heading: (Number(map?.heading) || 0) - 45 })} title="Turn left" aria-label="Turn the map left"><RotateCcw size={14}/></button>
    <button type="button" className="world-map-turn" style={turnStyle} disabled={!map} onClick={() => move({ heading: (Number(map?.heading) || 0) + 45 })} title="Turn right" aria-label="Turn the map right"><RotateCw size={14}/></button>
    <button type="button" className="world-map-compass" style={turnStyle} ref={compass} disabled={!map} title="Facing north" aria-label="Facing north" onClick={() => move({ heading: 0 })}>
      <svg ref={needle} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3.5 15 12h-6z" className="north"/><path d="M12 20.5 9 12h6z" className="south"/>
      </svg>
    </button>
    <button type="button" className="world-map-tilt" disabled={!map} aria-pressed={tilted} onClick={() => move({ tilt: tilted ? 0 : TILTED })}
      title={tilted ? 'Look straight down' : 'Tilt the view'} aria-label={tilted ? 'Look straight down' : 'Tilt the view'}>{tilted ? '2D' : '3D'}</button>
  </div>;
  return slot ? createPortal(controls, slot) : controls;
}
