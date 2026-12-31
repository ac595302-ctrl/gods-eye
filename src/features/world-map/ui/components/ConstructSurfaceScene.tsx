import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppLook } from '../../../../platform/theme/useAppLook';
import { SURFACE_FADE } from '../mapThemes';
import type { SurfaceLight, SurfacePoint } from './constructSurfaceRenderer';

type Surface = ReturnType<typeof import('./constructSurfaceRenderer').createConstructSurface>;
const documentIsHidden = (doc: Document) => doc.hidden || doc.visibilityState === 'hidden';

/** Draws the Construct surface in the map's overlay. Loaded only while the Construct look or Ask Map's full view is on.
 * Without WebGL the map's own look remains. */
export default function ConstructSurfaceScene({ map, points, highlight, strength, epoch, active, orbit }: { map: any; points: readonly SurfacePoint[]; highlight: ReadonlySet<string> | null; strength: number; epoch: number; active: boolean; orbit: boolean }) {
  const owner = useRef<Surface | null>(null), latest = useRef({ points, highlight, strength, active, orbit });
  latest.current = { points, highlight, strength, active, orbit };
  const lights = useCityLights(map, active && orbit), look = useAppLook();
  const latestLights = useRef(lights); latestLights.current = lights;
  const updateOrbit = useCallback(() => {
    const range = map?.range;
    const nearby = Number.isFinite(range) ? range >= SURFACE_FADE.prepare : latest.current.orbit;
    owner.current?.setOrbit(Boolean(map) && latest.current.active && nearby && !documentIsHidden(map.ownerDocument));
  }, [map]);
  useEffect(() => {
    if (!map) return;
    const controller = new AbortController();
    import('./constructSurfaceRenderer').then(module => {
      if (controller.signal.aborted) return;
      const surface = module.createConstructSurface(module.mapOverlay(map), controller.signal); owner.current = surface;
      surface.setStrength(latest.current.strength); surface.setLights(latestLights.current); surface.setPoints(latest.current.points, latest.current.highlight);
      updateOrbit();
    }).catch(() => undefined);
    return () => { controller.abort(); owner.current = null; };
  }, [map, updateOrbit]);
  // A change in the live camera range can cross the fade threshold before the SDK settles.
  // This only starts or cancels idle work and never changes React state during camera motion.
  useEffect(() => {
    updateOrbit();
    map?.addEventListener('gmp-rangechange', updateOrbit);
    const doc = map?.ownerDocument;
    doc?.addEventListener('visibilitychange', updateOrbit);
    return () => {
      map?.removeEventListener('gmp-rangechange', updateOrbit);
      doc?.removeEventListener('visibilitychange', updateOrbit);
    };
  }, [map, active, orbit, updateOrbit]);
  useEffect(() => owner.current?.setLook(), [look]);
  useEffect(() => owner.current?.setPoints(points, highlight), [points, highlight, look]);
  useEffect(() => owner.current?.setLights(lights), [lights, look]);
  useEffect(() => owner.current?.setStrength(strength), [strength]);
  useEffect(() => { if (epoch) owner.current?.replay(); }, [epoch]);
  return null;
}

const NO_LIGHTS: readonly SurfaceLight[] = [];
/** The largest towns by population (GeoNames) are an optional paint layer. Cache a successful
 * response including an empty one. An interrupted read can retry while the orbit is still visible. */
function useCityLights(map: HTMLElement | null, orbit: boolean) {
  const [lights, setLights] = useState<readonly SurfaceLight[] | null>(null);
  useEffect(() => {
    if (!map || !orbit || lights !== null) return;
    const doc = map.ownerDocument, host = doc.defaultView ?? window;
    let stop: (() => void) | null = null, completed = false;
    const begin = () => {
      if (stop || completed) return;
      let stopped = false, retryTimer = 0, timeoutTimer = 0, request: AbortController | null = null;
      const read = async (retry: boolean) => {
        if (stopped || documentIsHidden(doc)) return;
        const attempt = new AbortController();
        request = attempt;
        timeoutTimer = host.setTimeout(() => attempt.abort(), 15_000);
        try {
          const response = await fetch('/api/world-map/layers/points/towns?bbox=-180,-90,180,90&limit=2000', { credentials: 'same-origin', signal: attempt.signal });
          if (!response.ok) throw new Error('Town dataset unavailable.');
          const answer = await response.json();
          if (!Array.isArray(answer?.rows)) throw new Error('Invalid town dataset.');
          if (stopped || documentIsHidden(doc)) return;
          if (attempt.signal.aborted) throw new Error('Town dataset timed out.');
          const rows = answer.rows.slice(0, 2000) as Array<Partial<{ lat: number; lng: number; size: number }>>;
          completed = true;
          setLights(rows.flatMap(row =>
            Number.isFinite(row?.lat) && Math.abs(row.lat!) <= 90 && Number.isFinite(row?.lng) && Math.abs(row.lng!) <= 180 && Number.isFinite(row?.size) && row.size! >= 0
              ? [{ lat: row.lat!, lng: row.lng!, people: row.size! }] : []));
        } catch {
          if (!stopped && !documentIsHidden(doc) && !retry) retryTimer = host.setTimeout(() => void read(true), 2_000);
        } finally {
          host.clearTimeout(timeoutTimer);
          if (request === attempt) request = null;
        }
      };
      stop = () => { stopped = true; host.clearTimeout(retryTimer); host.clearTimeout(timeoutTimer); request?.abort(); };
      void read(false);
    };
    const syncVisibility = () => {
      if (documentIsHidden(doc)) { stop?.(); stop = null; }
      else begin();
    };
    doc.addEventListener('visibilitychange', syncVisibility);
    syncVisibility();
    return () => { doc.removeEventListener('visibilitychange', syncVisibility); stop?.(); };
  }, [map, orbit, lights]);
  return lights ?? NO_LIGHTS;
}
