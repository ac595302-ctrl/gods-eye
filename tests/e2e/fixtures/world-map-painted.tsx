import React, { useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GlobeView } from '../../../src/features/world-map/ui/components/GlobeView';
import LiveGeoFeed from '../../../src/features/world-map/ui/components/LiveGeoFeed';
import type { NewsGeoPoint } from '../../../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import './appStyles';

// The compiled globe uses the existing local SDK stand-in. A graticule in its canvas makes a
// camera change visible in compositor captures. No Google code, key, tiles or external assets.
const stories: NewsGeoPoint[] = Array.from({ length: 420 }, (_, index) => ({
  id: 'synthetic-' + index, title: 'Synthetic report ' + index, summary: 'Isolated map scrolling fixture',
  source: 'Fixture desk', sourceType: 'unified-news', priority: 'normal', region: 'global',
  lat: -60 + 6 * (index % 21), lng: -170 + Math.floor(index / 21) * 17,
  categoryLayerId: 'newsWorld', locationName: 'Location ' + index, timestamp: Date.now() - 60_000 * index,
}));
const active = { newsWorld: true, newsCards: false, performanceMode: true, cctv: true };
const nothing = () => {};
const starts: Record<string, number> = {};
const record = (kind: string, event: { timeStamp: number }) => {
  starts[kind] ??= performance.timeOrigin + event.timeStamp;
};
type Camera = HTMLDivElement & { center: { lat: number; lng: number; altitude: number }; range: number };
const host = window as unknown as { globeFixtureMap: Camera; globeFixtureSteady(): void; motionStart: typeof starts };
host.motionStart = starts;

function MovingGlobe() {
  useLayoutEffect(() => {
    const map = host.globeFixtureMap;
    const stage = document.querySelector('section[aria-label="Synthetic SDK globe"]')!;
    const list = document.querySelector<HTMLElement>('.map-geo-scroll')!;
    const canvas = document.createElement('canvas');
    map.dataset.motionMap = '';
    map.style.cssText = 'position:absolute;inset:0;touch-action:none;overflow:hidden';
    canvas.style.cssText = 'pointer-events:none;display:block;width:100%;height:100%';
    stage.prepend(map);
    map.append(canvas);
    const width = canvas.width = map.clientWidth, height = canvas.height = map.clientHeight;
    const pen = canvas.getContext('2d')!, initial = map.range;
    const paint = () => {
      const scale = Math.sqrt(initial / map.range), pitch = 58 * scale;
      pen.fillStyle = '#061121'; pen.fillRect(0, 0, width, height);
      pen.save();
      pen.beginPath(); pen.arc(width / 2, height / 2, 0.44 * height * scale, 0, Math.PI * 2); pen.clip();
      pen.fillStyle = '#145777'; pen.fillRect(0, 0, width, height);
      pen.strokeStyle = '#76b8c9'; pen.lineWidth = 2; pen.beginPath();
      for (let x = (-map.center.lng * 4) % pitch; x < width; x += pitch) { pen.moveTo(x, 0); pen.lineTo(x, height); }
      for (let y = (map.center.lat * 4) % pitch; y < height; y += pitch) { pen.moveTo(0, y); pen.lineTo(width, y); }
      pen.stroke(); pen.restore();
    };
    let x = 0, timer = 0;
    const press = (e: PointerEvent) => { x = e.clientX; map.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (!(e.buttons & 1) || e.clientX === x) return;
      record('drag', e);
      map.center = { ...map.center, lng: map.center.lng + (x - e.clientX) / 4 };
      x = e.clientX;
      map.dispatchEvent(new Event('gmp-centerchange'));
    };
    const settle = () => host.globeFixtureSteady();
    const zoom = (e: WheelEvent) => {
      e.preventDefault(); record('zoom', e);
      map.range *= Math.exp(e.deltaY / 1000);
      map.dispatchEvent(new Event('gmp-rangechange'));
      clearTimeout(timer); timer = window.setTimeout(settle, 150);
    };
    const scroll = (e: WheelEvent) => record('scroll', e);
    const events = new AbortController(), opts = { signal: events.signal };
    map.addEventListener('pointerdown', press, opts);
    map.addEventListener('pointermove', move, opts);
    map.addEventListener('pointerup', settle, opts);
    map.addEventListener('wheel', zoom, { ...opts, passive: false });
    list.addEventListener('wheel', scroll, { ...opts, passive: true });
    map.addEventListener('gmp-centerchange', paint, opts);
    map.addEventListener('gmp-rangechange', paint, opts);
    paint();
    return () => { events.abort(); clearTimeout(timer); canvas.remove(); map.remove(); };
  }, []);
  return <>
    <GlobeView activeLayers={active} newsGeoPoints={stories} searchedLocation={null} onMarkerClick={nothing}/>
    <aside style={{ position: 'absolute', right: 16, top: 16, bottom: 16, width: 308 }}>
      <LiveGeoFeed points={stories} refreshing={false} onRefresh={nothing} onSelect={nothing} onFly={nothing} onReader={nothing} readerBlocked/>
    </aside>
  </>;
}
function Fixture() {
  const [open, setOpen] = useState(false);
  return <main className="world-map-root" style={{ position: 'fixed', inset: 0, background: '#07111d' }}>
    <style>{'.map-geo-panel{height:100%}.world-globe-frame,.world-globe-host{position:absolute;inset:0}'}</style>
    <button style={{ position: 'absolute', top: 16, left: 16, zIndex: 100 }} onClick={event => {
      for (const key of Object.keys(starts)) delete starts[key];
      if (!open) record('open', event);
      setOpen(!open);
    }}>{open ? 'Close synthetic map' : 'Open synthetic map'}</button>
    {open && <MovingGlobe/>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
