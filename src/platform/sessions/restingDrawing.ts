import { useLayoutEffect, useRef } from 'react';
import { useScreenShown } from './screenShown';

interface Sized { setSize(width: number, height: number, style?: boolean): void }
/** One drawing of a screen that can be kept out of sight: `size` is the size it should have now, `draw` one picture. */
export interface RestingDrawing { renderer: Sized; composer?: Sized | null; size(): { width: number; height: number }; draw(): void }

/**
 * A drawing out of sight keeps no picture. The buffers of one antialiased picture of a large window take 100 to 200 MB of
 * the graphics memory, for a screen nobody sees (owner, 22 Dec 2026: "be mindful of ram usage"). They go when the screen
 * rests, and come back with one picture drawn before the screen is painted, so no empty frame is seen. What was sent to the
 * graphics card to draw (shapes, letters, pictures) stays, because sending it again is what makes an opening slow.
 */
export function useRestingDrawing(current: () => RestingDrawing | null) {
  const shown = useScreenShown(), read = useRef(current), rested = useRef(false);
  read.current = current;
  useLayoutEffect(() => {
    if (shown && !rested.current) return;
    rested.current = !shown;
    const drawing = read.current();
    if (!drawing) return;
    // Two pixels, not one: a canvas of one pixel counts as broken for the map's own check (neuralRendererLifecycle.ts).
    const { width, height } = shown ? drawing.size() : { width: 2, height: 2 };
    if (!(width > 0 && height > 0)) return;
    drawing.renderer.setSize(width, height, false); drawing.composer?.setSize(width, height);
    if (shown) drawing.draw();
  }, [shown]);
}
