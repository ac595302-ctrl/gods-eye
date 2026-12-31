'use strict';
/** World Map capture (news program pass 4): copies one rectangle of this window's own painted pixels, as the operator
 * sees them, so WebGL and provider map layers come out exactly as drawn, with the provider's attribution in them.
 * The rectangle comes from the page in CSS pixels; the page zoom turns it into window points. Only the app window is
 * reachable: not the screen, other windows or files. */
const MAX_SIDE = 8192;
const MAX_PNG_BYTES = 32 * 1024 * 1024;

/** The window-point rectangle to copy, clipped to the window; throws on a missing or tiny area. */
function captureArea(rect, zoom, bounds) {
  const values = ['x', 'y', 'width', 'height'].map(key => (rect && typeof rect[key] === 'number' ? rect[key] : NaN));
  if (values.some(value => !Number.isFinite(value))) throw Error('A capture needs a finite rectangle.');
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const [x, y, width, height] = values.map(value => value * scale);
  const left = Math.max(0, Math.floor(x)), top = Math.max(0, Math.floor(y));
  const right = Math.min(bounds.width, Math.ceil(x + width)), bottom = Math.min(bounds.height, Math.ceil(y + height));
  if (right - left < 16 || bottom - top < 16) throw Error('The capture area is too small.');
  return { x: left, y: top, width: Math.min(MAX_SIDE, right - left), height: Math.min(MAX_SIDE, bottom - top) };
}

async function captureWindowArea(window, rect) {
  const contents = window.webContents;
  const [width, height] = window.getContentSize();
  const image = await contents.capturePage(captureArea(rect, contents.getZoomFactor(), { width, height }));
  const png = image.toPNG(), size = image.getSize();
  if (!png.length || png.length > MAX_PNG_BYTES) throw Error('The capture could not be made.');
  return { png: new Uint8Array(png), width: size.width, height: size.height };
}

module.exports = { captureArea, captureWindowArea, MAX_PNG_BYTES };
