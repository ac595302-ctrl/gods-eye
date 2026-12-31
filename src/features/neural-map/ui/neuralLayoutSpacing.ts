import { forceCollide, type SimulationNode } from 'd3-force-3d';
import { TOKEN_SIZE, tokenRadius } from './neuralNodeTokens';

/** Spacing for a legible small map (owner, 6 Dec 2026: "always better position the nodes to be legible").
 *
 * The library's default forces have no collision, and a 3D layout seen from one side puts records in front of each
 * other: on screen, tokens and names sat on top of each other. On a small map:
 * - each token keeps its radius plus room for its name clear of the others (collision);
 * - linked records sit a little further apart, and a record with many links holds them out on a ring wide enough for
 *   all their tokens; repulsion stops at a bounded distance so loose records stay near;
 * - the layout leans toward the plane the camera faces, so records spread across the screen, not in depth;
 * - a record with no links stays outside the linked records, so it does not read as part of a ring it is not in.
 * Owner, 11 Dec 2026: "spread out the nodes … a minimum distance, so we could have text always at the bottom of each
 * node". The room kept for a name is a centred name under the token, and a large map now keeps the same minimum
 * distance with cheaper settings: a collision pass every other step, a bounded repulsion reach, and one short link
 * length, so the minimum distance packs a busy record's links into an even disc around it (rings sized for hundreds of
 * links stretched records shared by two busy ones into long crossing lines). On a small map rings grow with the square
 * root of a busy record's links past RING_LINKS.
 * Owner, 12 Dec 2026, with a reference picture: names beside their nodes and readable connections. Records keep more
 * room (a longer link, a wider minimum distance, a stronger repulsion), and a wide view spreads them more toward its
 * horizontal line, so the fitted map uses the width of the stage rather than its height.
 * Owner, 12 Dec 2026, second pass ("Spread nodes out more in general"): names now sit under their tokens with a second
 * line, and sources show pictures, so every record keeps about a third more room and links are longer.
 * These forces move a running layout only: a restored layout runs no ticks, so its saved positions stay, and the
 * camera never moves. A layout saved before this spacing settles again from its saved positions (neuralLayoutState.ts LAYOUT_SPACING). */

type Vector = { x: number; y: number; z: number };
type LayoutNode = SimulationNode & { val?: unknown; entity?: { type?: unknown } };
/** Room a record keeps around its token. A subject's bold name sits beside it, so it keeps more; a source is a small
 * dot whose headline shows only where there is room, so it keeps less and does not crowd the subjects (12 Dec 2026:
 * on a 97-record news map the sources filled the middle and hid the subjects' names). */
export const nameRoom = (node: LayoutNode) => node.entity?.type === 'document' ? NAME_ROOM * .72 : NAME_ROOM * 1.3;
type ForceFn = ((alpha: number) => void) & { initialize?: (nodes: LayoutNode[], ...args: unknown[]) => void };
type LinkEnds = { source?: unknown; target?: unknown };
type ChainForce = { strength?: (value: number) => ChainForce; distanceMax?: (value: number) => ChainForce; distance?: (value: number | ((link: LinkEnds) => number)) => ChainForce } | undefined;
export type SpacingGraph = { d3Force(name: string): unknown; d3Force(name: string, force: unknown): unknown };

/** Scene units kept clear around a token for its name. */
export const NAME_ROOM = 44;
// 16 Dec 2026 (owner: "STILL NOT spaced out and STILL IN 2D"): more room between records (stronger repulsion, longer
// links), depth is kept (DEPTH_SHARE) and height is kept (HEIGHT_SHARE).
const SMALL = { charge: -280, chargeReach: 700, link: 110, flatten: 0.9, widen: 0.38, ringGap: 10, looseGap: 44, loosePush: 0.25 };
/** Depth a map keeps in front of and behind the camera target, as a share of its spread across the screen. Before
 * 16 Dec 2026 every record was pulled onto the plane the camera faced: the map was a flat disc, and seen from the side
 * (after an orbit, or with a camera kept from another visit) it read as one vertical line. Now only depth beyond this
 * share is pulled back, so the map is a deep 3D cloud that reads from any side, and records still do not pile up far
 * behind each other. */
export const DEPTH_SHARE = { small: 0.8, large: 0.7 };
/** Height a small map keeps on a wide stage, as a share of its width over the stage's aspect. Measured on a settled
 * 50-record map (16 Dec 2026, stage aspect 1.9; spread across, high, deep): before 16 Dec 363, 214, 0 (a flat disc);
 * depth alone 300, 76, 180 (a flat band); with this share and the spacing above 351, 181, 208. Repulsion -360 (386, 192, 215) broke the camera-keeping
 * check on a map with no links (neural-controls.spec: Zoom In left the saved pose unchanged), so -280. */
const HEIGHT_SHARE = 1.3;
/** The widest stage shape a map is laid out for. A panel over the stage (the Build island, the inspector) makes the
 * frame very wide for a while: 4:1 to 7:1. A 50-record map laid out for that frame was a thin band (height 0.19 and
 * 0.12 of its width; 0.43 at 1.9:1), and it kept that shape after the panel closed (installed-app check, 18 Dec 2026).
 * Past this shape the map keeps its readable height and leaves room at the sides. */
export const SHAPE_ASPECT_MAX = { small: 2, large: 4 };
const LARGE = { looseCharge: -14, charge: -110, chargeReach: 380, link: 70, collideIterations: 1, collideEvery: 1, hubCharge: 3, hubRoom: 12, hubRoomMax: 120, linkPerDegree: 25, linkMax: 300, reachPerRecord: 40 };
/** Past this many links a ring grows with the square root of the count (the records fill a disc, not one ring). */
const RING_LINKS = 40;
/** Ring length per neighbour: a token's width with its name room, a little gap, over 2π. */
const RING_PER_LINK = (2 * (TOKEN_SIZE.world + NAME_ROOM) + SMALL.ringGap) / (2 * Math.PI);
const endId = (end: unknown) => String(end && typeof end === 'object' ? (end as { id?: unknown }).id : end);

function degrees(links: readonly LinkEnds[]) {
  const degree = new Map<string, number>();
  for (const link of links) for (const end of [endId(link.source), endId(link.target)]) degree.set(end, (degree.get(end) || 0) + 1);
  return degree;
}

/** Link length for a small map: the base length, or longer when one end has more neighbours than fit around it. */
export function spacedLinkDistance(links: readonly LinkEnds[]) {
  const degree = degrees(links);
  const ring = (count: number) => RING_PER_LINK * (count <= RING_LINKS ? count : RING_LINKS * Math.sqrt(count / RING_LINKS));
  return (link: LinkEnds) => Math.max(SMALL.link, ring(Math.max(degree.get(endId(link.source)) || 0, degree.get(endId(link.target)) || 0)));
}

export type LayoutView = { direction: Vector; up?: Vector; aspect?: number };
/** Pulls each record toward the plane through the map's middle that faces the camera, so records spread across the
 * screen and not behind each other. When the view is wider than tall (`up` and `aspect`), records are also pulled a
 * little toward the horizontal line through that middle, so the map uses the width of the view. `view` gives the
 * camera's unit view direction and its up direction, or null to leave the records as they are. */
/** The middle of the records themselves. The shape a view asks for is measured from here, not from the camera's target
 * (19 Dec 2026). The target is seldom the map's middle: Fit aims above it, so the map clears the rows on top of the
 * stage, and a search or an inspector moves it too. Measured from a target above the map, every record was "too low",
 * all were pulled up to one height while the centre force put the map back, and the map became a flat line. */
function middleOf(nodes: readonly { x?: number; y?: number; z?: number }[]): Vector | null {
  let x = 0, y = 0, z = 0, count = 0;
  for (const node of nodes) if (Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.z)) { x += node.x!; y += node.y!; z += node.z!; count++; }
  return count ? { x: x / count, y: y / count, z: z / count } : null;
}
/** The smallest share of the plane pull, however cool the layout. */
const FLAT_FLOOR = 0.3;
export function viewPlaneForce(view: () => LayoutView | null, strength = SMALL.flatten, widen = true, depthShare = DEPTH_SHARE.small): ForceFn {
  let nodes: LayoutNode[] = [];
  const force: ForceFn = (alpha) => {
    const seen = view(), t = seen && middleOf(nodes);
    if (!seen || !t) return;
    const aspect = seen.aspect ? Math.min(SHAPE_ASPECT_MAX.small, seen.aspect) : 0;
    // The pull toward the plane does not fade out with the layout's heat: collision acts at full strength to the end, and
    // with a fading pull it pushed crowded records apart in depth, where they still cover each other on screen (12 Dec
    // 2026: a dense centre of stacked tokens). The widening below still fades.
    const { direction: n, up: u } = seen, k = strength * Math.max(alpha, FLAT_FLOOR);
    // A wide stage gets a wider map (12 Dec 2026, second pass: a round map used a third of a wide stage, and names had
    // no room). The pull fades as the layout cools, so collision keeps the records apart at the end (a pull that held
    // squeezed them into one band over each other).
    // Not on a large map: there the pull squeezed the records into two dense ovals (14 Dec 2026).
    // 16 Dec 2026: with depth free, a pull of every record toward the horizontal line pressed the map into a flat
    // horizontal sheet (measured: spread 618 across, 25 high, 300 deep; on screen one thin band). Now only height past
    // the width divided by the stage's aspect is pulled, so the map takes the stage's shape. Held like the depth pull.
    const w = widen && u && aspect > 1.1 ? SMALL.widen * Math.min(1, (aspect - 1) / 1.5) * Math.max(alpha, FLAT_FLOOR) : 0;
    const r = w && u ? { x: n.y * u.z - n.z * u.y, y: n.z * u.x - n.x * u.z, z: n.x * u.y - n.y * u.x } : null;
    // The map's spread across the screen (root mean square distance from its middle within the camera's plane) and
    // its spread along the screen's width.
    let across = 0, wide = 0, counted = 0;
    for (const node of nodes) {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.z)) continue;
      const dx = node.x! - t.x, dy = node.y! - t.y, dz = node.z! - t.z, depth = dx * n.x + dy * n.y + dz * n.z;
      across += dx * dx + dy * dy + dz * dz - depth * depth; counted++;
      if (r) { const side = dx * r.x + dy * r.y + dz * r.z; wide += side * side; }
    }
    const band = counted ? depthShare * Math.sqrt(across / counted) : 0;
    const high = r && counted && aspect ? Math.sqrt(wide / counted) * HEIGHT_SHARE / aspect : 0;
    for (const node of nodes) {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.z)) continue;
      const dx = node.x! - t.x, dy = node.y! - t.y, dz = node.z! - t.z, depth = dx * n.x + dy * n.y + dz * n.z;
      // Only the depth past the band is pulled back.
      const excess = depth > band ? depth - band : depth < -band ? depth + band : 0;
      node.vx = (node.vx || 0) - n.x * excess * k;
      node.vy = (node.vy || 0) - n.y * excess * k;
      node.vz = (node.vz || 0) - n.z * excess * k;
      if (!w || !u) continue;
      const rise = dx * u.x + dy * u.y + dz * u.z, over = rise > high ? rise - high : rise < -high ? rise + high : 0;
      node.vx -= u.x * over * w; node.vy -= u.y * over * w; node.vz -= u.z * over * w;
    }
  };
  force.initialize = (next) => { nodes = next; };
  return force;
}

/** Pushes records with no links out of the area the linked records cover (their centre and widest reach), so a loose
 * record never sits inside a ring of linked ones. */
export function looseOutsideForce(links: readonly LinkEnds[], orbit = false, view: () => LayoutView | null = () => null): ForceFn {
  const linked = new Set(degrees(links).keys());
  let nodes: (LayoutNode & { id?: unknown })[] = [];
  const force: ForceFn = (alpha) => {
    if (orbit) return looseOrbit(nodes, linked, alpha, view());
    let count = 0, cx = 0, cy = 0, cz = 0;
    for (const node of nodes) if (linked.has(String(node.id)) && Number.isFinite(node.x)) { cx += node.x!; cy += node.y!; cz += node.z || 0; count++; }
    if (!count || count === nodes.length) return;
    cx /= count; cy /= count; cz /= count;
    let reach = 0;
    for (const node of nodes) if (linked.has(String(node.id)) && Number.isFinite(node.x)) reach = Math.max(reach, Math.hypot(node.x! - cx, node.y! - cy, (node.z || 0) - cz));
    const edge = reach + SMALL.looseGap;
    for (const node of nodes) {
      if (linked.has(String(node.id)) || !Number.isFinite(node.x)) continue;
      const dx = node.x! - cx, dy = node.y! - cy, dz = (node.z || 0) - cz, distance = Math.hypot(dx, dy, dz) || 1;
      if (distance >= edge) continue;
      const push = (edge - distance) * SMALL.loosePush * alpha / distance;
      node.vx = (node.vx || 0) + dx * push; node.vy = (node.vy || 0) + dy * push; node.vz = (node.vz || 0) + dz * push;
    }
  };
  force.initialize = (next) => { nodes = next; };
  return force;
}

/** A large map's records with no links (18 Dec 2026). They spread into a sphere several times wider than the linked
 * records (measured on a synthetic 940-record map: 490 loose records, a sphere 3,000 wide around a network 900 wide), so
 * Fit showed the network as a speck inside a shell of loose dots. Now they fill the space between the network and an
 * outer edge shaped like the stage: wide on a wide stage, so loose records sit beside the network rather than above and
 * below it. The outer edge holds the network plus the room the loose records need at their minimum distance. A loose
 * record inside the network is pushed out; one past the outer edge is pulled back. Measured in the camera's plane, so
 * "wide" is the screen's width; depth is held to the network's own depth. */
const ORBIT = { gap: 40, room: 64, pull: 0.25, spare: 1.35 };
function looseOrbit(nodes: (LayoutNode & { id?: unknown })[], linked: Set<string>, alpha: number, seen: LayoutView | null) {
  let count = 0, cx = 0, cy = 0, cz = 0, loose = 0;
  for (const node of nodes) if (linked.has(String(node.id)) && Number.isFinite(node.x)) { cx += node.x!; cy += node.y!; cz += node.z || 0; count++; } else loose++;
  if (!count || !loose) return;
  cx /= count; cy /= count; cz /= count;
  // Screen axes: across (r), up (u) and depth (n). Without a camera, the scene's own axes.
  const n = seen?.direction || { x: 0, y: 0, z: -1 }, u = seen?.up || { x: 0, y: 1, z: 0 };
  const r = { x: n.y * u.z - n.z * u.y, y: n.z * u.x - n.x * u.z, z: n.x * u.y - n.y * u.x };
  const along = (node: LayoutNode) => { const dx = node.x! - cx, dy = node.y! - cy, dz = (node.z || 0) - cz; return [dx * r.x + dy * r.y + dz * r.z, dx * u.x + dy * u.y + dz * u.z, dx * n.x + dy * n.y + dz * n.z, dx, dy, dz]; };
  let ax = 1, ay = 1, az = 1;
  for (const node of nodes) if (linked.has(String(node.id)) && Number.isFinite(node.x)) { const [a, b, c] = along(node); ax = Math.max(ax, Math.abs(a)); ay = Math.max(ay, Math.abs(b)); az = Math.max(az, Math.abs(c)); }
  ax += ORBIT.gap; ay += ORBIT.gap; az += ORBIT.gap;
  // The outer edge: an ellipse of the stage's shape whose area holds the network and the loose records' room.
  const aspect = Math.max(1, Math.min(SHAPE_ASPECT_MAX.large, seen?.aspect || 1));
  const area = Math.PI * ax * ay + ORBIT.spare * loose * ORBIT.room * ORBIT.room;
  let oy = Math.sqrt(area / (Math.PI * aspect)), ox = oy * aspect;
  if (ox < ax * 1.1) { ox = ax * 1.1; oy = Math.max(ay * 1.1, (area / Math.PI) / ox); }
  if (oy < ay * 1.1) { oy = ay * 1.1; ox = Math.max(ax * 1.1, (area / Math.PI) / oy); }
  // Even slots in the ring between the two edges (a sunflower spread), handed out in angle order so each record takes
  // the slot nearest its own direction and none crosses the network to reach one.
  const loosers: { node: LayoutNode; angle: number; c: number }[] = [];
  for (const node of nodes) {
    if (linked.has(String(node.id)) || !Number.isFinite(node.x)) continue;
    const [a, b, c] = along(node);
    loosers.push({ node, angle: Math.atan2(b / oy, a / ox), c });
  }
  loosers.sort((p, q) => p.angle - q.angle);
  const slots: { a: number; b: number; angle: number }[] = [];
  for (let i = 0; i < loosers.length; i++) {
    const theta = ((i * GOLDEN) % (2 * Math.PI)) - Math.PI, cos = Math.cos(theta), sin = Math.sin(theta);
    const least = Math.min(0.98, 1 / Math.sqrt((ox * cos / ax) ** 2 + (oy * sin / ay) ** 2));
    const rho = Math.sqrt(least * least + ((i * 0.7548776662 + 0.5) % 1) * (1 - least * least));
    slots.push({ a: ox * rho * cos, b: oy * rho * sin, angle: theta });
  }
  slots.sort((p, q) => p.angle - q.angle);
  const k = ORBIT.pull * alpha;
  loosers.forEach(({ node, c }, i) => {
    const [a, b] = along(node), slot = slots[i], ga = slot.a - a, gb = slot.b - b;
    // Depth past the network's own depth is pulled back; within it, depth stays free.
    const gc = Math.abs(c) > az ? (az * Math.sign(c) - c) : 0;
    node.vx = (node.vx || 0) + (ga * r.x + gb * u.x + gc * n.x) * k;
    node.vy = (node.vy || 0) + (ga * r.y + gb * u.y + gc * n.y) * k;
    node.vz = (node.vz || 0) + (ga * r.z + gb * u.z + gc * n.z) * k;
  });
}
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Neuron groups for a large map (owner, 17 Dec 2026: "NOT SPREAD OUT LIKE A SECOND BRAIN/NEURONS NOR READABLE").
 * Before, 940 records settled into one dense ball a quarter of the stage wide: every source sat on top of the others,
 * the fitted map was limited by the stage's height, and names covered each other. Now each linked record belongs to
 * the group of its busiest neighbour (the hub it hangs from, followed up to the busiest record of the chain), so a
 * topic or place and its articles form one cell. Each cell keeps a round body about the size its records need, cells
 * push each other apart until a gap separates their bodies, and on a wide stage the cells spread along its width. The
 * links between cells stay as long lines between them, like the fibres between neurons. A record with no links has no
 * group (looseOutsideForce keeps it outside). Only groups, never records, are compared pairwise, and at most
 * NEURON.maxGroups of the largest ones; the rest only keep their body. */
const NEURON = { gap: 95, pull: 0.08, push: 0.55, perRecord: 44, minBody: 72, maxGroups: 240, widen: 0.12 };
export function neuronGroups(links: readonly LinkEnds[]) {
  const degree = degrees(links), best = new Map<string, string>();
  const busier = (a: string, b: string) => (degree.get(a) || 0) > (degree.get(b) || 0) || ((degree.get(a) || 0) === (degree.get(b) || 0) && a < b);
  for (const link of links) {
    const a = endId(link.source), b = endId(link.target);
    if (a === b) continue;
    if (!best.has(a) || busier(b, best.get(a)!)) best.set(a, b);
    if (!best.has(b) || busier(a, best.get(b)!)) best.set(b, a);
  }
  // A record follows its busiest neighbour only when that neighbour has at least twice its links, so two linked topics
  // of similar size stay two cells (a chain of slightly busier hubs made one giant cell); others follow the chain up.
  const leads = (next: string, current: string) => (degree.get(next) || 0) >= 2 * (degree.get(current) || 0);
  const root = (id: string) => {
    let current = id;
    for (let step = 0; step < 64; step++) { const next = best.get(current); if (!next || !leads(next, current)) return current; current = next; }
    return current;
  };
  const group = new Map<string, string>();
  for (const id of degree.keys()) group.set(id, root(id));
  return group;
}
export function neuronForce(links: readonly LinkEnds[], view: () => LayoutView | null): ForceFn {
  const group = neuronGroups(links);
  let nodes: (LayoutNode & { id?: unknown })[] = [], members = new Map<string, number[]>();
  const force: ForceFn = (alpha) => {
    if (members.size < 2) return;
    type Cell = { id: string; list: number[]; x: number; y: number; z: number; body: number; vx: number; vy: number; vz: number };
    const cells: Cell[] = [];
    for (const [id, list] of members) {
      let x = 0, y = 0, z = 0, n = 0;
      for (const index of list) { const node = nodes[index]; if (!Number.isFinite(node.x)) continue; x += node.x!; y += node.y!; z += node.z || 0; n++; }
      if (n) cells.push({ id, list, x: x / n, y: y / n, z: z / n, body: Math.max(NEURON.minBody, NEURON.perRecord * Math.sqrt(list.length)), vx: 0, vy: 0, vz: 0 });
    }
    // Each record is pulled back toward its cell once it is outside the cell's body.
    for (const cell of cells) for (const index of cell.list) {
      const node = nodes[index]; if (!Number.isFinite(node.x)) continue;
      const dx = cell.x - node.x!, dy = cell.y - node.y!, dz = cell.z - (node.z || 0), distance = Math.hypot(dx, dy, dz);
      if (distance <= cell.body) continue;
      const k = NEURON.pull * alpha * (distance - cell.body) / distance;
      node.vx = (node.vx || 0) + dx * k; node.vy = (node.vy || 0) + dy * k; node.vz = (node.vz || 0) + dz * k;
    }
    // Cells push apart until their bodies have a gap between them; a larger cell moves less.
    const compared = cells.length > NEURON.maxGroups ? [...cells].sort((a, b) => b.list.length - a.list.length).slice(0, NEURON.maxGroups) : cells;
    for (let i = 0; i < compared.length; i++) for (let j = i + 1; j < compared.length; j++) {
      const a = compared[i], b = compared[j];
      let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, distance = Math.hypot(dx, dy, dz);
      const wanted = a.body + b.body + NEURON.gap;
      if (distance >= wanted) continue;
      if (distance < 1e-3) { dx = (a.id < b.id ? 1 : -1); dy = 0.3; dz = 0; distance = Math.hypot(dx, dy); }
      const move = (wanted - distance) * NEURON.push * alpha / distance, share = b.list.length / (a.list.length + b.list.length);
      a.vx -= dx * move * share; a.vy -= dy * move * share; a.vz -= dz * move * share;
      b.vx += dx * move * (1 - share); b.vy += dy * move * (1 - share); b.vz += dz * move * (1 - share);
    }
    // On a wide stage, cells spread along its width: a cell's height above the middle is eased toward the middle and the
    // same share is added to its distance across, so the cells take the stage's shape rather than a ball.
    const seen = view(), t = middleOf(compared);
    const shape = Math.min(SHAPE_ASPECT_MAX.large, seen?.aspect || 0);
    if (seen?.up && t && shape > 1.15 && compared.length > 2) {
      const { direction: n, up: u } = seen, r = { x: n.y * u.z - n.z * u.y, y: n.z * u.x - n.x * u.z, z: n.x * u.y - n.y * u.x };
      let across = 0, high = 0;
      for (const cell of compared) { const dx = cell.x - t.x, dy = cell.y - t.y, dz = cell.z - t.z; across += (dx * r.x + dy * r.y + dz * r.z) ** 2; high += (dx * u.x + dy * u.y + dz * u.z) ** 2; }
      if (high * shape * shape > across) {
        const k = NEURON.widen * alpha * Math.min(1, (shape - 1) / 1.2);
        for (const cell of compared) {
          const dx = cell.x - t.x, dy = cell.y - t.y, dz = cell.z - t.z, side = dx * r.x + dy * r.y + dz * r.z, rise = dx * u.x + dy * u.y + dz * u.z;
          const out = side * k, down = rise * k;
          cell.vx += r.x * out - u.x * down; cell.vy += r.y * out - u.y * down; cell.vz += r.z * out - u.z * down;
        }
      }
    }
    for (const cell of compared) for (const index of cell.list) { const node = nodes[index]; node.vx = (node.vx || 0) + cell.vx; node.vy = (node.vy || 0) + cell.vy; node.vz = (node.vz || 0) + cell.vz; }
  };
  force.initialize = (next) => {
    nodes = next; members = new Map();
    next.forEach((node, index) => { const id = group.get(String((node as { id?: unknown }).id)); if (!id) return; const list = members.get(id); if (list) list.push(index); else members.set(id, [index]); });
  };
  return force;
}

/** A pair can be far apart in depth yet hide each other on the stage. While
 * the existing layout settles, add a soft, screen-plane clearance with a
 * bounded neighbour grid. This preserves depth, does not move the camera,
 * and never runs on a restored, settled scene or because the operator orbits. */
export function projectedNameClearance(view: () => LayoutView | null, large: boolean): ForceFn {
  let nodes: LayoutNode[] = [];
  type Point = {node: LayoutNode; x: number; y: number; room: number};
  // Across and down distances in scene units. The existing 3D collision
  // retains the larger physical name room; this pass addresses overlap in projection.
  const cellSize=large?104:120, maxPerCell=16;
  const force: ForceFn = (alpha) => {
    const seen=view(); if(!seen?.up)return;
    const {direction:n,up:u}=seen, r={x:n.y*u.z-n.z*u.y,y:n.z*u.x-n.x*u.z,z:n.x*u.y-n.y*u.x};
    const grid=new Map<number,Map<number,Point[]>>();
    for(const node of nodes){
      if(!Number.isFinite(node.x)||!Number.isFinite(node.y)||!Number.isFinite(node.z))continue;
      const x=node.x!*r.x+node.y!*r.y+node.z!*r.z, y=node.x!*u.x+node.y!*u.y+node.z!*u.z;
      const room=Math.min(cellSize/2,tokenRadius(node.val)+nameRoom(node)*.62);
      const ix=Math.floor(x/cellSize),iy=Math.floor(y/cellSize);
      const own={node,x,y,room};
      for(let dx=-1;dx<=1;dx++){
        const column=grid.get(ix+dx);if(!column)continue;
        for(let dy=-1;dy<=1;dy++){
          const nearby=column.get(iy+dy);if(!nearby)continue;
          for(const peer of nearby){
            let sx=x-peer.x,sy=y-peer.y,distance=Math.hypot(sx,sy);
            const desired=room+peer.room;
            if(distance>=desired)continue;
            if(distance<1e-5){sx=.6;sy=.8;distance=1;}
            const strength=(desired-distance)*.13*Math.max(.2,alpha)/distance;
            const vx=(r.x*sx+u.x*sy)*strength,vy=(r.y*sx+u.y*sy)*strength,vz=(r.z*sx+u.z*sy)*strength;
            node.vx=(node.vx||0)+vx;node.vy=(node.vy||0)+vy;node.vz=(node.vz||0)+vz;
            const other=peer.node;other.vx=(other.vx||0)-vx;other.vy=(other.vy||0)-vy;other.vz=(other.vz||0)-vz;
          }
        }
      }
      const column=grid.get(ix)||new Map<number,Point[]>(),bucket=column.get(iy)||[];
      if(bucket.length<maxPerCell){bucket.push(own);column.set(iy,bucket);grid.set(ix,column);}
    }
  };
  force.initialize = next => { nodes=next; };
  return force;
}

/** Runs a force on every `every`-th layout step only (a large map's collision pass is the costliest force). */
export function everyOtherStep(force: ForceFn, every: number): ForceFn {
  let step = 0;
  const thinned: ForceFn = (alpha) => { if (step++ % every === 0) force(alpha); };
  thinned.initialize = (...args) => { step = 0; force.initialize?.(...args); };
  return thinned;
}

/** Sets the spacing forces: every map keeps the minimum distance; a large map uses the cheaper settings. */
export function applyLayoutSpacing(graph: SpacingGraph, large: boolean, links: readonly LinkEnds[], view: () => LayoutView | null) {
  const charge = graph.d3Force('charge') as ChainForce, link = graph.d3Force('link') as ChainForce;
  const degree = degrees(links), degreeOf = (node: LayoutNode & { id?: unknown }) => degree.get(String(node.id)) || 0;
  // A large map (owner, 14 Dec 2026: "really clustered together… Looks like a fly's brain, but flat"): a busy record
  // pushes harder and keeps more room, so its records spread around it instead of piling into one dense mass; a link
  // between two busy records is longer, so their groups sit apart; and the push reaches further as the map grows.
  const room = (node: LayoutNode & { id?: unknown }) => tokenRadius(node.val) + nameRoom(node) + (large ? Math.min(LARGE.hubRoomMax, LARGE.hubRoom * Math.sqrt(degreeOf(node))) : 0);
  const collide = forceCollide(room).strength(0.9).iterations(large ? LARGE.collideIterations : 3) as unknown as ForceFn;
  graph.d3Force('collide', large && LARGE.collideEvery > 1 ? everyOtherStep(collide, LARGE.collideEvery) : collide);
  graph.d3Force('name-clearance', everyOtherStep(projectedNameClearance(view,large),large?3:2));
  graph.d3Force('face-camera', viewPlaneForce(view, SMALL.flatten, !large, large ? DEPTH_SHARE.large : DEPTH_SHARE.small));
  graph.d3Force('loose-outside', looseOutsideForce(links, large, view));
  graph.d3Force('neurons', large ? neuronForce(links, view) : null);
  if (large) {
    const records = new Set<string>(); for (const id of degree.keys()) records.add(id);
    charge?.strength?.(((node: LayoutNode & { id?: unknown }) => degreeOf(node) ? LARGE.charge * (1 + Math.sqrt(degreeOf(node)) / LARGE.hubCharge) : LARGE.looseCharge) as never)?.distanceMax?.(Math.max(LARGE.chargeReach, LARGE.reachPerRecord * Math.sqrt(records.size)));
    link?.distance?.((value: LinkEnds) => Math.min(LARGE.linkMax, LARGE.link + LARGE.linkPerDegree * Math.sqrt(Math.min(degree.get(endId(value.source)) || 0, degree.get(endId(value.target)) || 0))));
  } else {
    charge?.strength?.(SMALL.charge)?.distanceMax?.(SMALL.chargeReach);
    link?.distance?.(spacedLinkDistance(links));
  }
}
