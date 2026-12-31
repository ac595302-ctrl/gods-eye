/** Elevation contours for World Map (owner, 28 Nov 2026: "elevation ... if they aren't there"). Marching squares over a
 * terrain grid (north row first, metres, NaN or the missing value where a tile was not had), one set of segments per
 * level. Deterministic; no smoothing that would move a line off its measured height. Each level is drawn at its own
 * height, so the lines sit on the 3D relief. */

export type ContourGrid = { west: number; south: number; east: number; north: number; columns: number; rows: number; metres: ArrayLike<number>; missing?: number };
export type ContourLevel = { metres: number; major: boolean; segments: number[][] };

const NICE = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
/** About `target` levels between the lowest and highest land: a round interval, every fifth level major. */
export function contourInterval(min: number, max: number, target = 14) {
  const span = Math.max(1, max - Math.max(0, min));
  return NICE.find(step => span / step <= target) ?? 2000;
}

export function contourLevels(grid: ContourGrid, options: { maxLevels?: number; maxSegments?: number } = {}): ContourLevel[] {
  const { low, high } = range(grid);
  if (!Number.isFinite(low) || high - Math.max(0, low) < 10) return [];
  const step = contourInterval(low, high), first = Math.ceil(Math.max(step, low) / step) * step;
  const levels: ContourLevel[] = [], budget = { left: options.maxSegments ?? 60_000 };
  for (let level = first; level < high && levels.length < (options.maxLevels ?? 24) && budget.left > 0; level += step) {
    const segments = segmentsAt(grid, level, budget);
    if (segments.length) levels.push({ metres: level, major: Math.round(level / step) % 5 === 0, segments });
  }
  return levels;
}

/** Depth contours (bathymetry; 29 Nov 2026, from the owner's maritime reference): the same tiles below sea level, at
 * round depths from the shallowest step down to the deepest water in view. Levels are negative metres. */
export function depthLevels(grid: ContourGrid, options: { maxLevels?: number; maxSegments?: number } = {}): ContourLevel[] {
  const { low } = range(grid);
  if (!Number.isFinite(low) || low > -10) return [];
  const step = contourInterval(0, -low), levels: ContourLevel[] = [], budget = { left: options.maxSegments ?? 40_000 };
  for (let level = -step; level > low && levels.length < (options.maxLevels ?? 16) && budget.left > 0; level -= step) {
    const segments = segmentsAt(grid, level, budget);
    if (segments.length) levels.push({ metres: level, major: Math.round(-level / step) % 5 === 0, segments });
  }
  return levels;
}

function range(grid: ContourGrid) {
  const { columns, rows, metres } = grid, missing = grid.missing ?? -32768;
  let low = Infinity, high = -Infinity;
  for (let index = 0; index < columns * rows; index++) { const v = Number(metres[index]); if (Number.isFinite(v) && v !== missing) { if (v < low) low = v; if (v > high) high = v; } }
  return { low, high };
}

/** Marching squares for one level: segments where the height crosses it, interpolated between samples. */
function segmentsAt(grid: ContourGrid, level: number, budget: { left: number }) {
  const { columns, rows, metres } = grid, missing = grid.missing ?? -32768;
  const value = (column: number, row: number) => { const v = Number(metres[row * columns + column]); return Number.isFinite(v) && v !== missing ? v : NaN; };
  const lngAt = (column: number) => grid.west + (grid.east - grid.west) * (column / (columns - 1));
  const latAt = (row: number) => grid.north - (grid.north - grid.south) * (row / (rows - 1));
  const segments: number[][] = [];
  for (let row = 0; row + 1 < rows && budget.left > 0; row++) for (let column = 0; column + 1 < columns; column++) {
    const a = value(column, row), b = value(column + 1, row), c = value(column + 1, row + 1), d = value(column, row + 1);
    if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(d)) continue;
    const index = (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (c >= level ? 2 : 0) | (d >= level ? 1 : 0);
    if (index === 0 || index === 15) continue;
    // Crossing points on the four edges, interpolated in height.
    const at = (x1: number, y1: number, v1: number, x2: number, y2: number, v2: number) => { const t = (level - v1) / (v2 - v1 || 1e-9); return [lngAt(x1 + (x2 - x1) * t), latAt(y1 + (y2 - y1) * t)]; };
    const top = () => at(column, row, a, column + 1, row, b), right = () => at(column + 1, row, b, column + 1, row + 1, c);
    const bottom = () => at(column, row + 1, d, column + 1, row + 1, c), left = () => at(column, row, a, column, row + 1, d);
    const pairs: Array<[number[], number[]]> = [];
    switch (index) {
      case 1: case 14: pairs.push([left(), bottom()]); break;
      case 2: case 13: pairs.push([bottom(), right()]); break;
      case 3: case 12: pairs.push([left(), right()]); break;
      case 4: case 11: pairs.push([top(), right()]); break;
      case 6: case 9: pairs.push([top(), bottom()]); break;
      case 7: case 8: pairs.push([left(), top()]); break;
      case 5: pairs.push([left(), top()], [bottom(), right()]); break;
      case 10: pairs.push([left(), bottom()], [top(), right()]); break;
    }
    for (const [p, q] of pairs) { segments.push([p[0], p[1], q[0], q[1]]); budget.left--; }
  }
  return segments;
}
