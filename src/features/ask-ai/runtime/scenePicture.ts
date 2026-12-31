import type { ResearchCitation } from '../../../shared/externalResearch';
import { RESEARCH_DISPLAY_FRAME_URL } from '../../../shared/researchRuntimePaths';
import { fromOklch, toOklch, type Rgb } from '../../../platform/theme/themeColour';
import { paintMarkup } from '../../../platform/theme/lookMarkup';
import { executeSceneProgram, sceneProgramSource, type SceneAssets } from './sceneProgram';
import { sanitizeSceneMarkup } from './sceneMarkup';
import { sceneMedia } from './sceneMedia';

/** Colours that a drawing wrote itself, for white paper: light words become dark, dark grounds become light, and a mark
 * keeps its hue at a strength that reads on white. The kit's own variables have their paper values in the frame. */
export function paperColour(rgb: Rgb): Rgb {
  const [light, strength, hue] = toOklch(rgb);
  if (light < 0.42) return fromOklch(0.96 - light * 0.12, strength * 0.3, hue);
  if (strength < 0.05) return fromOklch(Math.max(0.24, 1.12 - light * 0.92), strength, hue);
  return fromOklch(Math.min(light, 0.6), strength, hue);
}

/** A PNG picture at twice its size on the page; width and height are the size on the page. */
export type ScenePicture = { bytes: Uint8Array; width: number; height: number };
const WAIT = 6000, SCALE = 2, TALLEST = 2000;

/** A drawing of an answer as a picture on white paper, for a PDF, Word or PowerPoint file (25 Dec 2026: the PDF printed the
 * drawing's code and Word left it out). It runs in the same two closed frames as on the page, off screen. */
export async function scenePicture(code: string, citations: ResearchCitation[], signal?: AbortSignal, width = 720): Promise<ScenePicture> {
  const control = new AbortController(), stop = () => control.abort(signal?.reason);
  if (signal?.aborted) stop(); signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => control.abort(new Error('The drawing took too long.')), WAIT * 2);
  try {
    let assets: SceneAssets | null = null;
    if (/data-scene-world-(?:land|relief)/.test(code)) assets = { worldLandPaths: (await import('../../world-map/widgets/worldLand')).WORLD_LAND_PATHS };
    const output = await executeSceneProgram(sceneProgramSource(code, citations, 'report', {}, null, assets, undefined, width), control.signal);
    const html = sanitizeSceneMarkup(output.html, citations);
    const media = await sceneMedia(html, citations, control.signal, {}).catch(() => ({}));
    const shown = await inFrame({ html: paintMarkup(html, paperColour), media, assets: assets || {} }, width, control.signal);
    const height = Math.min(TALLEST, Math.max(40, shown.height));
    const image = new Image();
    // A data address: the canvas can be read again only when the picture came from one.
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}">${shown.content}</foreignObject></svg>`);
    await image.decode(); control.signal.throwIfAborted();
    const canvas = document.createElement('canvas'); canvas.width = width * SCALE; canvas.height = height * SCALE;
    try {
      const ink = canvas.getContext('2d'); if (!ink) throw Error('The drawing could not be painted.');
      ink.fillStyle = '#ffffff'; ink.fillRect(0, 0, canvas.width, canvas.height); ink.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png')); if (!blob) throw Error('The drawing could not be painted.');
      return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
    } finally { canvas.width = 0; canvas.height = 0; image.src = ''; }
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

function inFrame(drawing: { html: string; media: Record<string, string>; assets: SceneAssets }, width: number, signal: AbortSignal): Promise<{ content: string; height: number }> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const frame = document.createElement('iframe'), channel = new MessageChannel(), port = channel.port1, token = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
    frame.title = 'Drawing for the exported file'; frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
    frame.sandbox.add('allow-scripts'); frame.referrerPolicy = 'no-referrer';
    // On screen for the browser, so that it is laid out and painted, but outside the window for the reader.
    frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${TALLEST}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
    const end = () => { signal.removeEventListener('abort', abort); port.onmessage = null; port.close(); frame.onload = null; frame.remove(); };
    const abort = () => { end(); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    port.onmessage = message => {
      const value = message.data; if (!value || value.token !== token) return;
      if (value.type === 'ready') port.postMessage({ type: 'render', token, generation: 1, nativeResetRevision: 1, embedded: true, look: 'paper', ...drawing });
      else if (value.type === 'dom-committed') port.postMessage({ type: 'snapshot', token, width });
      else if (value.type === 'snapshot' && typeof value.content === 'string') { end(); if (value.width === width) resolve({ content: value.content, height: Number(value.height) || 40 }); else reject(Error('The drawing was not laid out in time.')); }
    };
    frame.onload = () => frame.contentWindow?.postMessage({ type: 'connect', token }, '*', [channel.port2]);
    frame.src = RESEARCH_DISPLAY_FRAME_URL; document.body.append(frame);
  });
}
