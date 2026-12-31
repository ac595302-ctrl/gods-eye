import { useLayoutEffect, useState, type RefObject } from 'react';

/** transient: temporary media (a hover preview) that may cover captions but must never move the scene. */
export type OverlayBox = { x: number; y: number; width: number; height: number; transient?: true };
export const overlapsOverlay = (a: OverlayBox, b: OverlayBox, gap = 8) =>
  a.x < b.x + b.width + gap && a.x + a.width + gap > b.x &&
  a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;

/** Read geometry on layout changes, never in the graph's animation loop.
 * enabled: false attaches no observers and keeps no state (a caller that needs the boxes only sometimes).
 * lastingOnly: skip transient panels, so a hover preview never changes this state or re-renders the caller.
 * size: the size the caller draws at; a change measures again (19 Dec 2026: names once kept the stage's height from
 * before the Build bar appeared, and sat below their nodes). */
export function useNeuralOverlayBounds(ref: RefObject<HTMLElement | null>, excludeSelf = false, options: { enabled?: boolean; lastingOnly?: boolean; size?: string } = {}) {
  const enabled = options.enabled ?? true, lastingOnly = options.lastingOnly ?? false;
  const [bounds, setBounds] = useState<{ width: number; height: number; boxes: OverlayBox[] }>({ width: 0, height: 0, boxes: [] });
  useLayoutEffect(() => {
    const element = ref.current;
    const stage = element?.closest<HTMLElement>('[data-neural-stage]') || element?.parentElement;
    if (!enabled || !element || !stage) return;
    let frame = 0;
    // The record and connection panels float over the map from outside the workspace, so the search covers the map's
    // body (a name under such a panel was cut off, 12 Dec 2026).
    const workspace = stage.closest<HTMLElement>('[data-neural-workspace]'), scope = stage.closest<HTMLElement>('.neural-map-body') || workspace || stage;
    const measure = () => {
      frame = 0;
      const area = stage.getBoundingClientRect();
      const boxes = Array.from(scope.querySelectorAll<HTMLElement>('[data-neural-occlusion]')).flatMap(panel => {
        if (excludeSelf && panel === element) return [];
        if (lastingOnly && panel.hasAttribute('data-neural-transient')) return [];
        const rect = panel.getBoundingClientRect();
        if (!rect.width || !rect.height || getComputedStyle(panel).visibility === 'hidden') return [];
        return [{ x: Math.round(rect.x - area.x), y: Math.round(rect.y - area.y), width: Math.round(rect.width), height: Math.round(rect.height), ...(panel.hasAttribute('data-neural-transient') ? { transient: true as const } : {}) }];
      });
      const next = { width: Math.round(area.width), height: Math.round(area.height), boxes };
      setBounds(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(queue);
    const observe = () => {
      resize.disconnect(); resize.observe(stage);
      scope.querySelectorAll('[data-neural-occlusion]').forEach(panel => resize.observe(panel));
      queue();
    };
    const mutations = new MutationObserver(observe);
    // data-story moves the camera controls without a size change, which a ResizeObserver does not report.
    mutations.observe(scope, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-story'] });
    observe();
    return () => { mutations.disconnect(); resize.disconnect(); cancelAnimationFrame(frame); };
  }, [ref, excludeSelf, enabled, lastingOnly, options.size]);
  return bounds;
}
