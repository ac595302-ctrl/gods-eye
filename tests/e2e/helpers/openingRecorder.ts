import type { CDPSession, Page } from '@playwright/test';
import { createRequire } from 'node:module';

/** What a person sees while a feature opens, frame by frame (owner, 22 Dec 2026: "whenever I click into Notepad, it
 * flickers ... Intel Search, like it resizes").
 *
 * In the page: after every painted frame the boxes of everything that draws (text, pictures, fields, coloured surfaces) in
 * the main view. A part that appears and goes away again is a flash; a part whose box changes after it was drawn moved.
 * From the browser: the frames it really showed, small, to find a picture that changes and changes back (a repainted
 * background, artwork that arrives late), which no box can tell. */
export type OpeningResult = {
  feature: string; visit: string;
  /** Milliseconds from the press to the first frame with the new feature, and to the last change of a box or part. */
  shown: number; settled: number;
  shift: number; moved: Moved[]; flashes: Flash[]; roots: number; backgrounds: string[]; focus: string[]; scrolls: number; longest: number; fps: number;
  /** Parts of the picture (of 1,536) that had their final brightness, left it and came back. `blank` is the time
   * without any content after the picture before had gone. */
  flicker: number; blank: number; frames: Buffer[]; frameTimes: number[];
  /** The widths that the content was laid out in, one after the other: a new size is one step. */
  widths: number[];
  /** The first six pictures that the browser painted from the moment the view changed, and when. */
  early: Buffer[]; earlyTimes: number[];
};
export type Moved = { part: string; from: number[]; to: number[]; at: number };
/** `waits`: it says that an answer is awaited, so it has to go when the answer is there. */
export type Flash = { part: string; from: number; to: number; box: number[]; waits: boolean };
export const VIEW = 'main[data-dock-room]';
const COLUMNS = 48, ROWS = 32;

/** Runs in the page. `scope` is the element that is watched: the main view, or a window. */
export function installOpeningRecorder(scope: string) {
  type Part = { key: string; first: number; last: number; box: number[]; changes: { at: number; box: number[] }[]; before: boolean; waits: boolean };
  const parts = new Map<Element, Part>(), paints = new WeakMap<Element, boolean>();
  const state = { from: 0, times: [] as number[], samples: 0, focus: [] as string[], scrolls: 0, backgrounds: [] as string[], widths: [] as number[], shifts: [] as { at: number; value: number; parts: string[] }[], longest: 0, running: true, roots: [] as Element[], rootAt: [] as number[] };
  const name = (element: Element) => {
    const label = element.getAttribute('aria-label') || (element.childElementCount ? '' : (element.textContent || '').trim().slice(0, 34));
    const kind = typeof element.className === 'string' ? element.className.split(/\s+/).filter(word => /^[a-z][\w-]*$/.test(word) && !/^(?:flex|grid|items|justify|text|bg|p|m|min|max|w|h|gap|relative|absolute|shrink|sr)(?:-|$)/.test(word)).slice(0, 2).join('.') : '';
    return `${element.tagName.toLowerCase()}${kind ? `.${kind}` : ''}${label ? ` "${label}"` : ''}`;
  };
  const draws = (element: Element) => {
    if (/^(?:svg|img|canvas|video|input|textarea|select|iframe)$/i.test(element.tagName)) return true;
    for (const node of element.childNodes) if (node.nodeType === 3 && node.nodeValue!.trim()) return true;
    const style = getComputedStyle(element);
    return style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none' || parseFloat(style.borderTopWidth) + parseFloat(style.borderLeftWidth) > 0;
  };
  const sample = (at: number) => {
    const root = document.querySelector(scope); if (!root) return;
    const view = root.getBoundingClientRect(), ground = getComputedStyle(root).backgroundColor + '|' + getComputedStyle(document.body).backgroundColor;
    if (state.backgrounds[state.backgrounds.length - 1] !== ground) state.backgrounds.push(ground);
    if (state.widths[state.widths.length - 1] !== root.clientWidth) state.widths.push(root.clientWidth);
    const screen = root.classList.contains('window-body') ? root.firstElementChild?.firstElementChild : root.querySelector('[data-route-screen]:not([data-kept]) > *') || root.firstElementChild;
    if (screen && state.roots[state.roots.length - 1] !== screen) { state.roots.push(screen); state.rootAt.push(at); }
    let count = 0;
    const walk = (element: Element) => {
      for (const child of element.children) {
        if (count > 2_600) return;
        const box = child.getBoundingClientRect();
        const inside = box.width > 1 && box.height > 1 && box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom;
        if (inside && box.width * box.height > 60) {
          count++;
          let drawn = paints.get(child); if (drawn === undefined) paints.set(child, drawn = draws(child));
          if (drawn && child.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
            const now = [box.left - view.left, box.top - view.top, box.width, box.height].map(Math.round), part = parts.get(child);
            if (!part) parts.set(child, { key: name(child), first: at, last: at, box: now, changes: [], before: at < 0, waits: Boolean(child.closest('[role="status"], [aria-busy="true"], .ge-late, .ge-skeleton')) });
            else { part.last = at; if (now.some((value, index) => Math.abs(value - part.box[index]) > 1)) { part.changes.push({ at, box: part.box }); part.box = now; } }
          }
        }
        if (child.tagName !== 'svg' && child.childElementCount && (inside || !box.width || !box.height)) walk(child);
      }
    };
    walk(root); state.samples++; state.times.push(at);
  };
  const channel = new MessageChannel();
  // The message arrives after the frame was drawn: what it reads is what is on the screen.
  channel.port1.onmessage = () => { if (state.running) { sample(state.from ? performance.now() - state.from : -1); requestAnimationFrame(frame); } };
  const frame = () => channel.port2.postMessage(0);
  // What is on the screen before the press is not new, also when the computer is too slow to draw a frame before it.
  sample(-1); requestAnimationFrame(frame);
  const press = (event: Event) => { if (!state.from) state.from = event.timeStamp; };
  addEventListener('click', press, { capture: true });
  const focused = () => state.from && state.focus.push(`${Math.round(performance.now() - state.from)} ${document.activeElement ? name(document.activeElement) : 'nothing'}`);
  addEventListener('focusin', focused, true);
  const scrolled = (event: Event) => { if (state.from && event.target instanceof Element && event.target.closest(scope)) state.scrolls++; };
  addEventListener('scroll', scrolled, true);
  const shifts = new PerformanceObserver(list => { for (const entry of list.getEntries() as any[]) state.shifts.push({ at: entry.startTime, value: entry.value, parts: (entry.sources || []).slice(0, 3).map((source: any) => source.node instanceof Element ? name(source.node) : 'text') }); });
  shifts.observe({ type: 'layout-shift', buffered: false } as PerformanceObserverInit);
  const tasks = new PerformanceObserver(list => { for (const entry of list.getEntries()) if (state.from) state.longest = Math.max(state.longest, entry.duration); });
  tasks.observe({ type: 'longtask', buffered: false } as PerformanceObserverInit);
  (window as any).__opening = { begin() { if (!state.from) state.from = performance.now(); }, stop() {
    state.running = false; shifts.disconnect(); tasks.disconnect();
    removeEventListener('click', press, true); removeEventListener('focusin', focused, true); removeEventListener('scroll', scrolled, true);
    const end = state.times[state.times.length - 1] || 0, all = [...parts.values()], fresh = all.filter(part => !part.before);
    const shown = fresh.length ? Math.min(...fresh.map(part => part.first)) : end;
    // Gone for more than two frames before the end: it was only there for a moment. A part that a press removes is not new.
    const late = state.times[Math.max(0, state.times.length - 3)] || end;
    const flashes = fresh.filter(part => part.last < late).map(part => ({ part: part.key, from: Math.round(part.first), to: Math.round(part.last), box: part.box, waits: part.waits })).sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]);
    const moved = fresh.filter(part => part.last >= late && part.changes.length).map(part => ({ part: part.key, from: part.changes[0].box, to: part.box, at: Math.round(part.changes[part.changes.length - 1].at) })).sort((a, b) => b.to[2] * b.to[3] - a.to[2] * a.to[3]);
    const settled = Math.max(shown, ...fresh.map(part => part.first), ...flashes.map(part => part.to), ...moved.map(part => part.at));
    const after = state.from + shown;
    return { origin: performance.timeOrigin + state.from, shown: Math.round(shown), settled: Math.round(settled), flashes, moved, roots: state.rootAt.filter(at => at > shown).length,
      shift: state.shifts.filter(entry => entry.at > after + 1).reduce((sum, entry) => sum + entry.value, 0), shiftParts: state.shifts.filter(entry => entry.at > after + 1).map(entry => `${Math.round(entry.at - state.from)} ${entry.value.toFixed(3)} ${entry.parts.join(', ')}`),
      backgrounds: state.backgrounds, widths: state.widths, focus: state.focus, scrolls: state.scrolls, longest: Math.round(state.longest), fps: Math.round(state.times.filter(at => at > 0).length / Math.max(.001, end / 1000)) };
  } };
}

type Shown = { at: number; data: string };
/** The frames the browser showed, from now to `stop`. */
async function watchFrames(client: CDPSession) {
  const frames: Shown[] = [];
  const seen = (event: { data: string; metadata: { timestamp?: number }; sessionId: number }) => { frames.push({ at: (event.metadata.timestamp || 0) * 1000, data: event.data }); void client.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => undefined); };
  client.on('Page.screencastFrame', seen);
  await client.send('Page.startScreencast', { format: 'jpeg', quality: 62, maxWidth: 720, maxHeight: 720, everyNthFrame: 1 });
  return async () => { await client.send('Page.stopScreencast'); client.off('Page.screencastFrame', seen); return frames; };
}

/** The development server reloads the page when it finds a library that it had not prepared yet. The packaged app has no such
 * server. Ask for this before the page is opened; it counts only the reloads that the server itself announces. */
export function serverReloads(page: Page) {
  let count = 0;
  page.on('websocket', socket => socket.on('framereceived', frame => { if (String(frame.payload).includes('"full-reload"')) count += 1; }));
  return () => count;
}

/** Records one opening: `press` does what a person does, then the next `ms` are watched. */
export async function recordOpening(page: Page, client: CDPSession, feature: string, visit: string, press: () => Promise<void>, ms: number, scope = VIEW): Promise<OpeningResult> {
  await page.evaluate(installOpeningRecorder, scope);
  const stop = await watchFrames(client);
  await page.waitForTimeout(60);
  await press();
  await page.waitForTimeout(ms);
  const seen = await page.evaluate(() => (window as any).__opening.stop());
  const frames = await stop();
  const box = await page.evaluate(selector => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box ? [box.left / innerWidth, box.top / innerHeight, box.width / innerWidth, box.height / innerHeight] : [0, 0, 1, 1]; }, scope);
  const picture = await judgeFrames(frames.map(item => ({ at: item.at - seen.origin, data: item.data })), box, seen.shown);
  return { feature, visit, ...seen, ...picture };
}

async function judgeFrames(frames: Shown[], box: number[], shown: number) {
  const sharp = createRequire(import.meta.url)('sharp') as typeof import('sharp')['default'];
  const cells: { at: number; values: Uint8Array }[] = [];
  for (const frame of frames) {
    const image = sharp(Buffer.from(frame.data, 'base64')), { width = 1, height = 1 } = await image.metadata();
    const left = Math.max(0, Math.round(box[0] * width)), top = Math.max(0, Math.round(box[1] * height));
    const values = await image.extract({ left, top, width: Math.max(1, Math.min(width - left, Math.round(box[2] * width))), height: Math.max(1, Math.min(height - top, Math.round(box[3] * height))) }).resize(COLUMNS, ROWS, { fit: 'fill' }).grayscale().raw().toBuffer();
    cells.push({ at: frame.at, values });
  }
  const after = cells.filter(cell => cell.at >= shown - 12), final = after[after.length - 1]?.values;
  let flicker = 0;
  if (final) for (let index = 0; index < COLUMNS * ROWS; index++) {
    let there = false, left = false;
    for (const cell of after) { const far = Math.abs(cell.values[index] - final[index]); if (far <= 2) { if (left) { flicker++; break; } there = true; } else if (there && far > 5) left = true; }
  }
  const spread = (values: Uint8Array) => { const mean = values.reduce((sum, value) => sum + value, 0) / values.length; return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length); };
  let blank = 0;
  const full = final ? spread(final) : 0;
  // The picture before the press stays until the new one is drawn. That time is `shown`, not an empty screen, also when the
  // screen before had little on it.
  const old = cells.filter(cell => cell.at <= 0).pop() || cells[0];
  const stillOld = (values: Uint8Array) => values.filter((value, index) => Math.abs(value - old.values[index]) > 5).length < COLUMNS * ROWS * .01;
  cells.forEach((cell, index) => { if (cell.at > 0 && cell.at < 2_000 && full > 2 && !stillOld(cell.values) && spread(cell.values) < full * .25) blank += Math.max(0, (cells[index + 1]?.at ?? cell.at) - cell.at); });
  const wanted = [0, 50, 100, 200, 400, 1000].map(ms => { return [...frames].reverse().find(frame => frame.at <= ms) || frames[0]; }).filter(Boolean);
  const opened = Math.max(0, frames.findIndex(frame => frame.at >= shown - 4)), early = frames.slice(opened, opened + 6);
  return { flicker, blank: Math.round(blank), frames: wanted.map(frame => Buffer.from(frame.data, 'base64')), frameTimes: frames.map(frame => Math.round(frame.at)), early: early.map(frame => Buffer.from(frame.data, 'base64')), earlyTimes: early.map(frame => Math.round(frame.at)) };
}

/** The pictures of an opening. The first painted ones are a .png, which the GitHub run prints into its log, for an opening
 * that is not still and for the ones that are always looked at. */
export async function keepStrips(result: OpeningResult, file: string, always = false) {
  const still = result.shift < .001 && !result.flashes.length && !result.moved.length && result.flicker < 5 && !result.blank;
  await frameStrip(result.frames, `${file}.jpg`);
  await frameStrip(result.early, `${file}-painted.${always || !still ? 'png' : 'jpg'}`);
}
/** Six frames side by side: at the press, then 50, 100, 200, 400 and 1,000 ms after it. */
export async function frameStrip(frames: Buffer[], file: string) {
  if (!frames.length) return;
  const sharp = createRequire(import.meta.url)('sharp') as typeof import('sharp')['default'];
  const { width = 720, height = 450 } = await sharp(frames[0]).metadata(), across = 3, down = Math.ceil(frames.length / across);
  await sharp({ create: { width: width * across + 8 * (across - 1), height: height * down + 8 * (down - 1), channels: 3, background: '#888' } })
    .composite(await Promise.all(frames.map(async (input, index) => ({ input: await sharp(input).resize(width, height, { fit: 'fill' }).toBuffer(), left: (index % across) * (width + 8), top: Math.floor(index / across) * (height + 8) })))).toFormat(file.endsWith('.png') ? 'png' : 'jpeg', { quality: 78 }).toFile(file);
}

export const openingRow = (item: OpeningResult) => `| ${item.feature} | ${item.visit} | ${item.shown} | ${item.settled} | ${item.shift.toFixed(3)} | ${item.flashes.length} | ${item.moved.length} | ${item.flicker} | ${item.blank} | ${item.roots} | ${item.longest} |`;
export const openingHead = '| Feature | Visit | Shown ms | Final ms | Shift | Flashes | Moved | Flicker | Blank ms | Remounts | Longest task |\n|---|---|---|---|---|---|---|---|---|---|---|';
/** The parts behind the numbers, largest first. */
export const openingDetail = (item: OpeningResult & { shiftParts?: string[] }) => [
  ...item.flashes.slice(0, 6).map(flash => `  flash ${flash.from}-${flash.to} ms ${flash.part} [${flash.box}]`),
  ...item.moved.slice(0, 6).map(part => `  moved by ${part.at} ms ${part.part} [${part.from}] -> [${part.to}]`),
  ...(item.shiftParts || []).slice(0, 4).map(text => `  shift ${text}`),
  ...(item.backgrounds.length > 1 ? [`  background ${item.backgrounds.join(' -> ')}`] : []),
  ...(item.focus.length > 1 ? [`  focus ${item.focus.join(', ')}`] : []),
  ...(item.scrolls ? [`  scrolls ${item.scrolls}`] : []),
].join('\n');
