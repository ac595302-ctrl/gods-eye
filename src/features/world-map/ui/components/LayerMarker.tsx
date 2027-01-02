import { memo, useCallback, useMemo, useRef, useLayoutEffect } from 'react';
import { Marker3D } from '@vis.gl/react-google-maps';
import MapLayerGlyph from './MapLayerGlyph';
import { groundUnder, needsMapMarker, sameGlyphRows, type GlyphView, type LayerGlyphRow } from '../../runtime/layerGlyphs';
import { mapProjector, type MapViewCamera } from '../../runtime/mapProjection';
import type { MapLayerSymbol } from '../mapLayerSymbol';

/** One layer record's marker. The map library writes a marker's position whenever the object it is given changes and
 * copies its drawing whenever the element does, so both stay the same object until the record's own values change: a
 * globe render no longer rewrites and redraws every marker on it (29 Nov 2026: up to 0.9 s of copying in the first
 * 25 s). The click goes through `pick`, so a new handler never re-renders a marker. */
type Glyph = { kind: MapLayerSymbol; symbol?: number; color: string; label: string; count?: number; heading?: number; quiet?: boolean; light?: boolean };
export type MarkerMode = 'RELATIVE_TO_GROUND' | 'ABSOLUTE';
type Props = Glyph & { id: string; lat: number; lng: number; altitude: number; mode?: MarkerMode; pick(id: string): void };

export const LayerMarker = memo(function LayerMarker({ id, lat, lng, altitude, mode, pick, kind, color, label, count, heading, quiet, light }: Props) {
  const position = useMemo(() => ({ lat, lng, altitude }), [lat, lng, altitude]);
  const glyph = useMemo(() => <MapLayerGlyph kind={kind} color={color} label={label} count={count} heading={heading} quiet={quiet} light={light}/>, [kind, color, label, count, heading, quiet, light]);
  const open = useCallback(() => pick(id), [pick, id]);
  return <Marker3D position={position} onClick={open} {...(mode ? { altitudeMode: mode } : null)}>{glyph}</Marker3D>;
});

/** How near a click or the pointer must be to a record the overlay draws, in CSS pixels. */
const PICK_RADIUS = 16;
/** `front`: drawn as a symbol, above the models, so it is the one meant where both stand at one place. */
type Target = { id: string; lat: number; lng: number; altitude: number; ground: boolean; label: string; front: boolean };
const FRONT_PX = 5;
type MapElement = HTMLElement & MapViewCamera;
/** Builds layer markers for one render of the map: `marker(...)` returns the element, when one is needed, and keeps its
 * newest handler. A `quiet` record is drawn by the overlay as a model, and every other record as a symbol
 * (LayerGlyphScene), except near the view's centre when the camera is close (needsMapMarker) or without WebGL. A marker
 * of the map library costs CPU on every frame the map moves, also behind the globe (631 of them took about 3 W, 29 Nov
 * 2026), so `pickAt` opens, and `labelAt` names, the record nearest to a point of the map instead. */
export function useLayerMarkers(view: GlyphView | null, overlayDraws: boolean, light = false) {
  const handlers = useRef(new Map<string, () => void>()), targets = useRef<Target[]>([]), held = useRef<readonly LayerGlyphRow[]>([]);
  const pick = useCallback((id: string) => handlers.current.get(id)?.(), []);
  const next = new Map<string, () => void>(), nextTargets: Target[] = [], drawn: LayerGlyphRow[] = [];
  useLayoutEffect(() => { handlers.current = next; targets.current = nextTargets; });
  const marker = (id: string, at: { lat: number; lng: number; altitude?: number }, glyph: Glyph, open: () => void, mode?: MarkerMode) => {
    next.set(id, open);
    // The glyph's numbers are passed as they draw: a heading changes a marker only when it turns by a whole degree.
    const heading = typeof glyph.heading === 'number' && Number.isFinite(glyph.heading) ? Math.round(glyph.heading) : undefined;
    const lat = Number(at.lat), lng = Number(at.lng), altitude = at.altitude ?? 0, ground = mode !== 'ABSOLUTE';
    const place = Number.isFinite(lat) && Number.isFinite(lng);
    if (place && (glyph.quiet || (overlayDraws && !needsMapMarker({ lat, lng }, view)))) {
      nextTargets.push({ id, lat, lng, altitude, ground, label: glyph.label, front: !glyph.quiet });
      if (!glyph.quiet) drawn.push({ id, lat, lng, altitude, ground, symbol: glyph.symbol, color: glyph.color, count: glyph.count, key: `${glyph.kind}|${glyph.color}|${glyph.count && glyph.count > 1 ? glyph.count : ''}`, ...(glyph.kind === 'aircraft' || glyph.kind === 'military' ? { heading } : null) });
      return null;
    }
    return <LayerMarker key={id} id={id} lat={at.lat} lng={at.lng} altitude={altitude} mode={mode} pick={pick} {...glyph} light={light} heading={heading}/>;
  };
  /** The symbols this render drew with the overlay. Read after every `marker` call; the same list while nothing changed. */
  const drawnRows = () => { if (!sameGlyphRows(held.current, drawn)) held.current = drawn; return held.current; };
  const nearest = useCallback((map: MapElement | null | undefined, x: number, y: number) => {
    if (!map || !targets.current.length) return null;
    const project = mapProjector({ center: map.center, range: map.range, tilt: map.tilt, heading: map.heading, fov: map.fov, cameraPosition: map.cameraPosition }, map.clientWidth, map.clientHeight, 40), ground = groundUnder(map);
    let best: Target | null = null, reach = PICK_RADIUS;
    for (const target of targets.current) { const at = project?.(target.lat, target.lng, target.altitude + (target.ground ? ground : 0)); if (!at) continue; const apart = Math.hypot(at.x - x, at.y - y), away = apart < PICK_RADIUS ? apart - (target.front ? FRONT_PX : 0) : Infinity; if (away < reach) { reach = away; best = target; } }
    return best;
  }, []);
  /** Opens the record nearest to this point of the map's box; false when none is within reach. */
  const pickAt = useCallback((map: MapElement | null | undefined, x: number, y: number) => { const best = nearest(map, x, y); if (best) pick(best.id); return Boolean(best); }, [nearest, pick]);
  const labelAt = useCallback((map: MapElement | null | undefined, x: number, y: number) => nearest(map, x, y)?.label ?? null, [nearest]);
  return { marker, drawnRows, pickAt, labelAt };
}
