import type { Page } from '@playwright/test';

/** Google's map library without Google: the same names, elements and events, no key, no network, no picture. Its map asks
 * for its first picture `frameMs` after it is put on the page and stands still `steadyMs` after that, as the real one does
 * while its tiles arrive. It says how often a map was made, so a test can tell a kept map from a new one. The real
 * SDK reports a steady scene (world-map-steady). Only this stand-in reports its first picture separately. */
export async function standInMaps(page: Page, { frameMs = 250, steadyMs = 900 } = {}) {
  await page.route('**/api/config/client-env.json', (route) => route.fulfill({ json: { GOOGLE_MAPS_API_KEY: 'stand-in-not-a-key' } }));
  await page.route(/^https:\/\/maps\.googleapis\.com\//, (route) => route.fulfill({ contentType: 'application/javascript', body: `(${library.toString()})(${frameMs},${steadyMs})` }));
  await page.addInitScript(() => {
    const meter = (window as any).mapMeter = { selector: '', seen: 0, made: 0, madeAt: 0, frameAt: 0, steadyAt: 0, markers: 0, least: 0, firstMark: 0, lastMark: 0, marksAt: 0, taken: 0, given: 0, overlay: 0, overlayDraws: 0, marks: [] as Array<[number, number]>, shown: 0, open: false, sum: 0, long: [] as Array<[number, number]>, files: [] as Array<{ google: boolean; from: number; to: number; bytes: number }>, asked: [] as Array<{ path: string; at: number; ms: number; bytes: number }> };
    // The first frame in which the drawing (`selector`) stands in sight with a picture on it: a new map after its first picture, a kept one at once.
    const look = () => { if (!meter.selector || meter.seen) return; for (const node of document.querySelectorAll<HTMLElement & { drawnOnce?: boolean }>(meter.selector)) if (node.drawnOnce && node.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }) && node.clientWidth > 300) { meter.seen = performance.now(); return; } requestAnimationFrame(look); };
    (window as any).startMeter = (selector = '') => { requestAnimationFrame(look); Object.assign(meter, { selector, seen: 0, made: 0, madeAt: 0, frameAt: 0, steadyAt: 0, firstMark: 0, lastMark: 0, taken: 0, given: 0, overlay: 0, overlayDraws: 0, marks: [], long: [], files: [], asked: [], least: meter.markers }); return meter.marksAt = performance.now(); };
    try { new PerformanceObserver((list) => { for (const entry of list.getEntries()) meter.long.push([Math.round(entry.startTime), Math.round(entry.duration)]); }).observe({ entryTypes: ['longtask'] }); } catch { /* counted as none */ }
    new PerformanceObserver((list) => { for (const entry of list.getEntries() as PerformanceResourceTiming[]) { const url = new URL(entry.name, location.href); if (/\.(js|css)$/.test(url.pathname) || url.hostname === 'maps.googleapis.com') meter.files.push({ google: url.hostname === 'maps.googleapis.com', from: entry.startTime, to: entry.responseEnd, bytes: entry.encodedBodySize || 0 }); if (url.pathname.startsWith('/api/')) meter.asked.push({ path: url.pathname + url.search.slice(0, 60), at: Math.round(entry.startTime), ms: Math.round(entry.duration), bytes: entry.decodedBodySize }); } }).observe({ type: 'resource' });
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype] as any[]) for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
      const own = prototype[name]; if (typeof own === 'function') prototype[name] = function (...input: unknown[]) { if (this.canvas?.dataset?.mapOverlay !== undefined) { meter.overlayDraws += 1; meter.overlay ||= performance.now();
        // What one frame shows: points and placed models, summed when the frame is done; a change of it is a mark that came or went.
        meter.sum += name.endsWith('Instanced') ? Number(input.at(-1)) : name === 'drawArrays' && input[0] === 0 ? Number(input[2]) : name === 'drawElements' ? 1 : 0;
        if (!meter.open) { meter.open = true; queueMicrotask(() => { meter.open = false; if (meter.sum !== meter.shown) { meter.shown = meter.sum; meter.marks.push([performance.now(), meter.sum]); } meter.sum = 0; }); } } return own.apply(this, input); };
    }
  });
}
function library(frameMs: number, steadyMs: number) {
  const google = ((window as any).google ??= {}), maps = (google.maps ??= {}), meter = (window as any).mapMeter;
  class Element3D extends HTMLElement { constructor(options?: object) { super(); if (options) queueMicrotask(() => Object.assign(this, options)); } }
  const camera = ['center', 'range', 'heading', 'tilt', 'roll'];
  class Map3DElement extends Element3D {
    held: Record<string, unknown> = { center: { lat: 0, lng: 0, altitude: 0 }, range: 2e7, heading: 0, tilt: 0, roll: 0 }; fov = 35; timers: number[] = []; picture?: HTMLCanvasElement;
    connectedCallback() {
      meter.made += 1; meter.madeAt ||= performance.now(); this.style.cssText = 'display:block;width:100%;height:100%;position:relative';
      if (!this.picture) { this.picture = document.createElement('canvas'); this.picture.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; this.prepend(this.picture); }
      this.timers.push(window.setTimeout(() => requestAnimationFrame(() => { this.paint(); (this as any).drawnOnce = true; meter.frameAt ||= performance.now(); }), frameMs), window.setTimeout(() => this.settle(), frameMs + steadyMs));
    }
    disconnectedCallback() { for (const timer of this.timers) clearTimeout(timer); this.timers = []; }
    paint() { const { picture } = this; if (!picture) return; picture.width = picture.clientWidth; picture.height = picture.clientHeight; const pen = picture.getContext('2d')!, size = Math.min(picture.width, picture.height) * .42; pen.fillStyle = '#0d2a3f'; pen.beginPath(); pen.arc(picture.width / 2, picture.height / 2, size, 0, 7); pen.fill(); }
    settle() { meter.steadyAt ||= performance.now(); this.dispatchEvent(Object.assign(new Event('gmp-steadychange'), { isSteady: true })); }
    flyCameraTo(options: any) { Object.assign(this, options.endCamera); this.settle(); this.dispatchEvent(new Event('gmp-animationend')); }
    flyCameraAround() {} stopCameraAnimation() {}
  }
  for (const name of camera) Object.defineProperty(Map3DElement.prototype, name, { get() { return this.held[name]; }, set(value) { this.held[name] = value; this.dispatchEvent(new Event(`gmp-${name}change`)); } });
  const mark = (step: 1 | -1) => { const now = performance.now(); meter.markers += step; if (step > 0) { meter.given += 1; meter.firstMark ||= now; } else { meter.taken += 1; meter.least = Math.min(meter.least, meter.markers); } meter.lastMark = now; };
  class Marker3DElement extends Element3D { connectedCallback() { mark(1); } disconnectedCallback() { mark(-1); } }
  class Marker3DInteractiveElement extends Marker3DElement {} class Polyline3DElement extends Element3D {} class Polygon3DElement extends Element3D {} class Polyline3DInteractiveElement extends Element3D {} class Polygon3DInteractiveElement extends Element3D {} class Model3DElement extends Element3D {} class PopoverElement extends Element3D {}
  const maps3d = { Map3DElement, Marker3DElement, Marker3DInteractiveElement, Polyline3DElement, Polygon3DElement, Polyline3DInteractiveElement, Polygon3DInteractiveElement, Model3DElement, PopoverElement };
  const tags = { 'gmp-map-3d': Map3DElement, 'gmp-marker-3d': Marker3DElement, 'gmp-marker-3d-interactive': Marker3DInteractiveElement, 'gmp-polyline-3d': Polyline3DElement, 'gmp-polygon-3d': Polygon3DElement, 'gmp-polyline-3d-interactive': Polyline3DInteractiveElement, 'gmp-polygon-3d-interactive': Polygon3DInteractiveElement, 'gmp-model-3d': Model3DElement, 'gmp-popover': PopoverElement };
  for (const [tag, make] of Object.entries(tags)) if (!customElements.get(tag)) customElements.define(tag, make);
  class LatLng { constructor(public place: any) {} lat() { return this.place.lat; } lng() { return this.place.lng; } }
  Object.assign(maps, { maps3d, LatLng, LatLngAltitude: LatLng, Settings: { getInstance: () => ({}) }, event: { addListener: () => ({ remove() {} }), removeListener() {} }, importLibrary: async (name: string) => name === 'maps3d' ? maps3d : {} });
  maps.__ib__?.();
}
/** What an opening cost, once nothing on the map changed and nothing was asked for `quietMs`. */
export async function readOpening(page: Page, started: number, quietMs = 700, longest = 15_000) {
  await page.waitForFunction(({ quietMs, started, longest }) => {
    const meter = (window as any).mapMeter, now = performance.now(), last = Math.max(started, meter.steadyAt, meter.lastMark, ...meter.marks.map(([at]: [number, number]) => at), ...meter.asked.map((item: any) => item.at + item.ms), ...meter.long.map(([at, ms]: [number, number]) => at + ms));
    return (now - Math.max(last, meter.seen) > quietMs && (!meter.selector || meter.seen > 0)) || now - started > longest;
  }, { quietMs, started, longest }, { polling: 100 });
  return page.evaluate((started) => {
    const meter = structuredClone((window as any).mapMeter), since = (at: number) => at ? Math.round(at - started) : null;
    const slow = meter.asked.sort((a: any, b: any) => b.ms - a.ms).slice(0, 6).map((item: any) => `${item.path} +${since(item.at)} ${item.ms} ms ${Math.round(item.bytes / 1024)} KB`);
    // The feature's code and Google's library (a stand-in here): when the last file of each had arrived.
    const files = meter.files.filter((item: any) => !item.google), google = meter.files.filter((item: any) => item.google).at(-1);
    const code = { files: files.length, kilobytes: Math.round(files.reduce((sum: number, item: any) => sum + item.bytes, 0) / 1024), first: files.length ? since(files[0].from) : null, last: files.length ? since(Math.max(...files.map((item: any) => item.to))) : null };
    return { code, library: google ? since(google.to) : null, mapAt: since(meter.madeAt), seen: since(meter.seen), mapsMade: meter.made, mapFrame: since(meter.frameAt), mapSteady: since(meter.steadyAt), firstMark: since(meter.marks[0]?.[0] ?? meter.firstMark), firstOverlayDraw: since(meter.overlay), marks: meter.marks.slice(0, 14).map(([at, shown]: [number, number]) => `${since(at)}:${shown}`).join(' '), lastMark: since(meter.marks.at(-1)?.[0] ?? meter.lastMark), markers: meter.markers, given: meter.given, taken: meter.taken,
      requests: meter.asked.length, kilobytes: Math.round(meter.asked.reduce((sum: number, item: any) => sum + item.bytes, 0) / 1024), longTasks: meter.long.length, longMs: meter.long.reduce((sum: number, [, ms]: [number, number]) => sum + ms, 0), longest: Math.max(0, ...meter.long.map(([, ms]: [number, number]) => ms)), slow };
  }, started);
}
