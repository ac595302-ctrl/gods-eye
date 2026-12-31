/**
 * A temporary arrangement (By type, By connections) moves the map's own nodes so the records themselves regroup. It is
 * a view: the map's own placement stays the saved layout. While one is shown, every layout save writes the positions the
 * nodes had before it, and a permanent move (an edit, or the map's placement restored) ends it (13 Dec 2026: after a
 * reload the map opened in By type with "As connected" selected, and its own placement was lost).
 */
type Placed = { x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number };
type Place = [x: number | undefined, y: number | undefined, z: number | undefined, fx: number | undefined, fy: number | undefined, fz: number | undefined];

const placeOf = (node: Placed): Place => [node.x, node.y, node.z, node.fx, node.fy, node.fz];
const put = (node: Placed, [x, y, z, fx, fy, fz]: Place) => { node.x = x; node.y = y; node.z = z; node.fx = fx; node.fy = fy; node.fz = fz; };

export type NeuralArrangementHold = {
  /** Call before nodes move. A temporary move keeps the placement from before the first one; a permanent move ends the hold. */
  beforeMove(nodes: readonly Placed[], temporary: boolean): void;
  /** Whether a temporary arrangement is shown. */
  readonly active: boolean;
  /** Runs a layout save with the nodes at the map's own placement, then shows the arrangement again. */
  save(save: () => void): void;
};

export function neuralArrangementHold(): NeuralArrangementHold {
  let held: Map<Placed, Place> | null = null;
  return {
    beforeMove(nodes, temporary) {
      if (!temporary) { held = null; return; }
      if (!held) held = new Map(nodes.map(node => [node, placeOf(node)]));
    },
    get active() { return held !== null; },
    save(save) {
      if (!held) { save(); return; }
      const shown = [...held.keys()].map(node => [node, placeOf(node)] as const);
      for (const [node, place] of held) put(node, place);
      try { save(); } finally { for (const [node, place] of shown) put(node, place); }
    },
  };
}
