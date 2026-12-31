import type { CapturedMapFrame } from './panCapturedMap';

/** Shared by native and trusted authored geography. Pixel/line/page wheel
 * deltas use the same curve; one anomalous event cannot jump the whole range. */
export function mapWheelZoomFactor(delta: number, mode: number, pageHeight: number): number | null {
  if (!Number.isFinite(delta) || !delta || ![0, 1, 2].includes(mode) || !Number.isFinite(pageHeight) || pageHeight <= 0) return null;
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? pageHeight : 1);
  return Math.exp(-Math.max(-240, Math.min(240, pixels)) * .0025);
}

/** Keep the geographic point under the pointer fixed, except where a pole
 * boundary requires clamping. Longitude uses the captured map's existing wrap. */
export function zoomCapturedMap(frame: CapturedMapFrame, zoom: number, factor: number, anchor: { x: number; y: number }) {
  if (![frame.left, frame.top, frame.width, frame.height, zoom, factor, anchor.x, anchor.y].every(Number.isFinite) || frame.width <= 0 || frame.height <= 0 || zoom < 1 || zoom > 4 || factor <= 0) return null;
  const nextZoom = Math.max(1, Math.min(4, zoom * factor)), ratio = zoom / nextZoom;
  const width = frame.width * ratio, height = frame.height * ratio;
  const rawX = anchor.x + (frame.left + frame.width / 2 - anchor.x) * ratio;
  const rawY = anchor.y + (frame.top + frame.height / 2 - anchor.y) * ratio;
  const centre = { x: ((rawX % 720) + 720) % 720, y: Math.max(Math.min(180, height / 2), Math.min(Math.max(180, 360 - height / 2), rawY)) };
  return { zoom: nextZoom, centre, frame: { left: centre.x - width / 2, top: centre.y - height / 2, width, height } };
}
