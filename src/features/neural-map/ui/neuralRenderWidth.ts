// Canvas width is capacity, not scene layout. A small centered overscan avoids
// reallocating Retina/MSAA buffers on every sidebar toggle. Height/FOV and the
// camera stay unchanged; the host clips the extra columns without CSS scaling.
const SIDEBAR_HEADROOM = 160;
const MAX_UNUSED_WIDTH = 384;
const WIDTH_BUCKET = 64;

export function neuralRenderWidth(viewportWidth: number, previous = 0): number {
  const width = Math.max(1, Math.ceil(viewportWidth));
  if (previous >= width && previous - width <= MAX_UNUSED_WIDTH) return previous;
  return Math.ceil((width + SIDEBAR_HEADROOM) / WIDTH_BUCKET) * WIDTH_BUCKET;
}
