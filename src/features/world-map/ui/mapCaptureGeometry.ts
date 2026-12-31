/** Logical CSS pixels in the map's own viewport. Electron handles the
 * window zoom and native pixel density when it reads the compositor. */
export type MapFrameRect = { left: number; top: number; width: number; height: number };
export type MapFrameSize = { width: number; height: number };
export type MapFrameSelection = { rect: MapFrameRect; bounds: MapFrameSize };
/** Below this width, map panels cannot be kept without obscuring the map. */
export const MIN_CAPTURE_WITH_PANELS = 680;
export type MapResizeHandle = 'move' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export type MapSnapFrame = 'selection' | 'map' | '16:9' | '1:1' | '4:5' | '9:16';
export const SNAP_FRAMES: Array<{ id: MapSnapFrame; label: string; note: string }> = [
  { id: 'selection', label: 'Selection', note: 'Move or resize freely' },
  { id: 'map', label: 'Whole map', note: 'Keep the map edges and credits' },
  { id: '16:9', label: '16:9', note: 'Landscape · X and wide posts' },
  { id: '1:1', label: '1:1', note: 'Square' },
  { id: '4:5', label: '4:5', note: 'Portrait · feed posts' },
  { id: '9:16', label: '9:16', note: 'Vertical · stories' },
];

const ratios = { '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16 };
export const frameRatio = (frame: MapSnapFrame) => frame === 'map' || frame === 'selection' ? undefined : ratios[frame];
export const MIN_MAP_FRAME = { width: 260, height: 200 };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function snapRect(box: MapFrameRect, frame: MapSnapFrame): MapFrameRect {
  if (frame === 'map') return { left: box.left, top: box.top, width: box.width, height: box.height };
  const ratio = frameRatio(frame);
  const width = ratio ? Math.min(box.width, Math.round(box.height * ratio)) : Math.min(box.width, Math.max(MIN_MAP_FRAME.width, Math.round(box.width * .76)));
  const height = ratio ? Math.min(box.height, Math.round(box.width / ratio)) : Math.min(box.height, Math.max(MIN_MAP_FRAME.height, Math.round(box.height * .76)));
  return { left: box.left + clamp(Math.round((box.width - width) / 2), 0, box.width - width),
    top: box.top + clamp(Math.round((box.height - height) / 2), 0, box.height - height), width, height };
}

export function initialMapSelection(bounds: MapFrameSize, frame: MapSnapFrame): MapFrameSelection {
  return { bounds, rect: snapRect({ left: 0, top: 0, ...bounds }, frame) };
}

/** Preserve the edited region's proportional centre and size as the host
 * resizes, fitting the selected aspect ratio inside the new viewport. */
export function reflowMapSelection(selection: MapFrameSelection, bounds: MapFrameSize, frame: MapSnapFrame): MapFrameSelection {
  const { rect, bounds: before } = selection;
  if (frame === 'map' || !before.width || !before.height) return initialMapSelection(bounds, frame);
  const sx = bounds.width / before.width, sy = bounds.height / before.height;
  const ratio = frameRatio(frame);
  let width = rect.width * sx, height = rect.height * sy;
  if (ratio) {
    width = Math.min(width, height * ratio);
    height = width / ratio;
  }
  const left = clamp((rect.left + rect.width / 2) * sx - width / 2, 0, bounds.width - width);
  const top = clamp((rect.top + rect.height / 2) * sy - height / 2, 0, bounds.height - height);
  return { bounds, rect: { left, top, width, height } };
}

/** Resize from an edge or corner, keeping the opposite edge anchored and
 * constraining fixed-ratio frames in both axes. A narrow host may be unable
 * to satisfy the render minimum; capture remains disabled in that case. */
export function adjustMapSelection(selection: MapFrameSelection, frame: MapSnapFrame,
  handle: MapResizeHandle, dx: number, dy: number): MapFrameSelection {
  const { rect, bounds } = selection;
  if (frame === 'map') return selection;
  const { left, top, width, height } = rect;
  const right = left + width, bottom = top + height;
  if (handle === 'move') {
    return { bounds, rect: {
      ...rect, left: clamp(left + dx, 0, bounds.width - width), top: clamp(top + dy, 0, bounds.height - height),
    } };
  }
  const h = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const v = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  // With one edge active, the opposite dimension grows symmetrically.
  const anchorX = h === 1 ? left : h === -1 ? right : left + width / 2;
  const anchorY = v === 1 ? top : v === -1 ? bottom : top + height / 2;
  const maxWidth = h === 1 ? bounds.width - anchorX : h === -1 ? anchorX : 2 * Math.min(anchorX, bounds.width - anchorX);
  const maxHeight = v === 1 ? bounds.height - anchorY : v === -1 ? anchorY : 2 * Math.min(anchorY, bounds.height - anchorY);
  const ratio = frameRatio(frame);
  let nextWidth = width, nextHeight = height;
  if (ratio) {
    const horizontalDelta = dx * h, verticalDelta = dy * v * ratio;
    const delta = !v || (h && Math.abs(horizontalDelta) >= Math.abs(verticalDelta)) ? horizontalDelta : verticalDelta;
    const limit = Math.min(maxWidth, maxHeight * ratio);
    nextWidth = clamp(width + delta, Math.min(limit, Math.max(MIN_MAP_FRAME.width, MIN_MAP_FRAME.height * ratio)), limit);
    nextHeight = nextWidth / ratio;
  } else {
    if (h) nextWidth = clamp(width + dx * h, Math.min(maxWidth, MIN_MAP_FRAME.width), maxWidth);
    if (v) nextHeight = clamp(height + dy * v, Math.min(maxHeight, MIN_MAP_FRAME.height), maxHeight);
  }
  return { bounds, rect: {
    left: anchorX - (h === 1 ? 0 : h === -1 ? nextWidth : nextWidth / 2),
    top: anchorY - (v === 1 ? 0 : v === -1 ? nextHeight : nextHeight / 2),
    width: nextWidth, height: nextHeight,
  } };
}

export function captureRect(bounds: MapFrameRect, frame: MapSnapFrame, selection?: MapFrameSelection): MapFrameRect {
  if (!selection) return snapRect(bounds, frame);
  const { rect, bounds: basis } = selection;
  if (Math.abs(bounds.width - basis.width) > .5 || Math.abs(bounds.height - basis.height) > .5)
    throw Error('The map changed size. Open Capture to check the frame again.');
  const box = { ...rect, left: bounds.left + rect.left, top: bounds.top + rect.top };
  if (!containsCaptureRect(bounds, box)) throw Error('The picture is outside the map. Check the frame again.');
  return box;
}

export function containsCaptureRect(bounds: MapFrameRect, box: MapFrameRect) {
  return [bounds.left, bounds.top, bounds.width, bounds.height, box.left, box.top, box.width, box.height].every(Number.isFinite) &&
    box.width > 0 && box.height > 0 && box.left >= bounds.left - .01 && box.top >= bounds.top - .01 &&
    box.left + box.width <= bounds.left + bounds.width + .01 && box.top + box.height <= bounds.top + bounds.height + .01;
}
