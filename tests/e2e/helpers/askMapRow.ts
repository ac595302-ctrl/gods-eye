import type { Page } from '@playwright/test';

/** How far Ask Map's row stands from its place: centred on the map, or against the edge of the free lane between the open
 * side panels where the centre would put it under one of them (18 Dec 2026). */
export const askRowError = (page: Page) => page.locator('.ask-map-row').evaluate(row => {
  const anchor = row.closest('.ask-map-anchor')!.getBoundingClientRect(), box = row.getBoundingClientRect();
  const edges = (side: string) => [...document.querySelectorAll<HTMLElement>(`[data-map-obstruction=${side}][data-visible=true]`)].map(node => node.getBoundingClientRect()).filter(rect => rect.width > 0);
  const left = Math.max(anchor.left + 20, ...edges('left').map(rect => rect.right)), right = Math.min(anchor.right - 20, ...edges('right').map(rect => rect.left));
  if (box.left < left - 1 || box.right > right + 1) return Infinity;
  const centred = anchor.left + anchor.width / 2 - box.width / 2;
  return Math.abs(box.left - Math.max(left, Math.min(centred, right - box.width)));
});
