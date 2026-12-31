import { useEffect, useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';
import { MAP_OBSTRUCTION_MOVED, obstructionBounds } from './components/mapObstructions';

/** The World Map's free lane (owner, 28 Nov 2026: cards "properly aligned ... no card should ideally block another").
 * The left rail (data layers and tool panels) and the right rail (Live Geo Feed, or the selected record's card) each
 * register their box; the lane is the map between them. The search, the bottom island and Ask Map centre on the lane,
 * so opening a rail moves them aside instead of under it. One owner measures; everything else reads it. Paint and
 * layout only. */

export type MapLane = { width: number; height: number; left: number; right: number; center: number };
type Side = 'left' | 'right';

const GUTTER = 16;
/** The narrowest middle that holds a panel. */
export const MIDDLE_MIN = 420;
let root: HTMLElement | null = null;
const blockers = new Map<HTMLElement, Side>();
let lane: MapLane = { width: 0, height: 0, left: 0, right: 0, center: 0 };
const listeners = new Set<() => void>();
let frame = 0;
const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => schedule());

function measure() {
  frame = 0;
  if (!root) return;
  const box = root.getBoundingClientRect();
  let left = 0, right = box.width;
  for (const [element, side] of blockers) {
    if (!root.contains(element) || element.dataset.visible === 'false' || !element.getClientRects().length) continue;
    const rect = obstructionBounds(element);
    if (rect.width < 2 || rect.height < 2) continue;
    if (side === 'left') left = Math.max(left, rect.right - box.left + GUTTER);
    else right = Math.min(right, rect.left - box.left - GUTTER);
  }
  // The store keeps the true lane (Ask Map turns into a bottom sheet when it is narrow); the CSS variables fall back to
  // the whole map when the lane is too narrow for a panel.
  const next = { width: Math.round(box.width), height: Math.round(box.height), left: Math.round(left), right: Math.round(right), center: Math.round((left + right) / 2) };
  // A replacement host can have the same geometry but no lane variables.
  if (root.style.getPropertyValue('--map-lane-center') && next.width === lane.width && next.height === lane.height && next.left === lane.left && next.right === lane.right) return;
  lane = next;
  const usable = lane.right - lane.left >= 280, cssLeft = usable ? lane.left : 0, cssRight = usable ? lane.right : lane.width;
  root.style.setProperty('--map-lane-left', `${cssLeft}px`);
  root.style.setProperty('--map-lane-right', `${cssRight}px`);
  root.style.setProperty('--map-lane-center', `${Math.round((cssLeft + cssRight) / 2)}px`);
  root.style.setProperty('--map-lane-width', `${Math.max(0, cssRight - cssLeft)}px`);
  // Panels over the globe stay in its middle: the room left when the wider rail's width is kept on both sides (owner,
  // 29 Nov 2026: with only the right rail open, they spread over the left and the view looked uneven). With both rails
  // closed the middle is the whole map; where it is too narrow, they use the free lane.
  const side = Math.max(lane.left, lane.width - lane.right), middle = lane.width - 2 * side, centred = middle >= MIDDLE_MIN;
  root.style.setProperty('--map-panel-center', `${centred ? Math.round(lane.width / 2) : Math.round((cssLeft + cssRight) / 2)}px`);
  root.style.setProperty('--map-panel-width', `${centred ? middle : Math.max(0, cssRight - cssLeft)}px`);
  // Room for panels that open above the bottom island, which sits on the map's centre line: twice the distance from
  // the centre to the nearer rail.
  const center = lane.width / 2;
  root.style.setProperty('--map-island-room', `${Math.max(260, Math.round(2 * Math.min(center - lane.left, lane.right - center) - 24))}px`);
  listeners.forEach(listener => listener());
}
function schedule() { if (!frame && typeof requestAnimationFrame !== 'undefined') frame = requestAnimationFrame(measure); }

/** The map root: the element the lane is measured in (and the one that carries the --map-lane-* variables). */
export function useMapLaneRoot(ref: RefObject<HTMLElement | null>, useParent = false) {
  useLayoutEffect(() => {
    const element = useParent ? ref.current?.parentElement ?? null : ref.current;
    if (!element) return;
    root = element; observer?.observe(element); measure();
    const resize = () => schedule();
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('resize', resize); observer?.unobserve(element); if (root === element) root = null; };
  }, [ref, useParent]);
}

/** A rail's surface: while `active`, its box narrows the lane from its side. Transitions are followed until they end. */
export function useMapObstruction(ref: RefObject<HTMLElement | null>, side: Side, active: boolean) {
  useEffect(() => {
    const element = ref.current;
    if (!element || !active) return;
    blockers.set(element, side); observer?.observe(element); schedule();
    const settle = () => schedule();
    element.addEventListener(MAP_OBSTRUCTION_MOVED, settle);
    element.addEventListener('transitionend', settle);
    element.addEventListener('animationend', settle);
    return () => {
      blockers.delete(element);
      observer?.unobserve(element);
      element.removeEventListener(MAP_OBSTRUCTION_MOVED, settle);
      element.removeEventListener('transitionend', settle);
      element.removeEventListener('animationend', settle);
      schedule();
    };
  }, [ref, side, active]);
}

export function readMapLane() { return lane; }
export function subscribeMapLane(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useMapLane() { return useSyncExternalStore(subscribeMapLane, readMapLane, readMapLane); }
