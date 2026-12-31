import { COMPONENT_BANDS, type CorpusStructure } from './neuralComponentLayout';
import { MEMORY_RECORD_TYPES, memoryGraphRecordType, type MemoryRecordType } from '../../../shared/memoryRecordPresentation';

export const SELECTED_DIAMETER = 30, NEIGHBOUR_DIAMETER = 12;

export type AreaNode = {
  id: string;
  name?: string;
  type?: string;
  entity?: { type?: string; name?: string; metadata?: Record<string, unknown> };
};

export function areaNodeType(node: AreaNode) {
  return memoryGraphRecordType(node.entity?.type || node.type || '', node.entity?.metadata?.worldMemoryRecordType);
}

export type MapArea = {
  column: number;
  row: number;
  members: number[];
  counts: Map<MemoryRecordType, number>;
  component?: {title:string; groups:number; drafts:boolean; band:number};
  x: number;
  y: number;
};

/** Use structural counts only when their full membership is visible and
 * the projected group labels can be placed without hiding one another.
 * A clipped, rotated or very small map falls back to screen-space browsing. */
function groupSummaries(structure:CorpusStructure, locations:Float32Array, types:readonly MemoryRecordType[],
  width:number,height:number):MapArea[]|undefined {
  if(width<420 || height<150 || structure.bands.length!==types.length)return;
  const areas:MapArea[]=COMPONENT_BANDS.map((title,band)=>({
    column:0,row:0,members:[],counts:new Map(),x:0,y:0,
    component:{title,band,groups:structure.groups[band],drafts:Boolean(structure.draftMask & (1 << band))},
  }));
  for(let i=0;i<types.length;i++){
    const area=areas[structure.bands[i]];
    area.members.push(i);
    area.counts.set(types[i], (area.counts.get(types[i]) ?? 0) + 1);
    area.x+=locations[3*i];
    area.y+=locations[3*i+1];
  }
  const visible=areas.filter(area=>area.members.length);
  for(const area of visible){
    area.x/=area.members.length;
    area.y/=area.members.length;
    if(height>=320 && (area.x<100||area.x>width-100||area.y<94||area.y>height-92))return;
  }
  if(height<320 && visible.length===2 && Math.abs(visible[0].x-visible[1].x)>20){
    const [left,right]=visible.sort((a,b)=>a.x-b.x);
    // The legend and Build bar leave only a narrow horizontal channel.
    // Flank the drawing with the two labels instead of covering its centre.
    left.x=Math.max(100,width*.2);
    right.x=width-left.x;
    return visible;
  }
  if(height<320)return;
  if(visible.some((area,i)=>visible.some((other,j)=>
    j<i && Math.abs(area.x-other.x)<204 && Math.abs(area.y-other.y)<102)))return;
  return visible.sort((a,b)=>b.members.length-a.members.length);
}

/** A partition of the current camera projection, never an inferred relationship.
 * Project once after motion, retaining original indices so duplicate names and overlapping points
 * are all individually reachable. The same screen coordinates drive pointer hits. */
export function projectMapAreas(positions: Float32Array, types: readonly MemoryRecordType[],
  matrix: ArrayLike<number>, width: number, height: number, structure?:CorpusStructure) {
  const columns = Math.max(1, Math.min(3, Math.floor(width / 280)));
  const rows = Math.max(1, Math.min(2, Math.floor(height / 250)));
  const cellWidth = width / columns, cellHeight = height / rows;
  const cells: MapArea[] = Array.from({length: rows * columns}, (_, i) => ({
    column: i % columns, row: Math.floor(i / columns), members: [], counts: new Map(), x: 0, y: 0,
  }));
  const projected = new Float32Array(positions.length);
  // Hover only visits the few bins under the pointer, not a whole map area.
  // One next index per record and at most 16,384 heads, 464 KiB at capacity.
  const across = Math.max(1, Math.min(128, Math.floor(width / 20)));
  const down = Math.max(1, Math.min(128, Math.floor(height / 20)));
  const heads = new Int32Array(across * down).fill(-1);
  const next = new Int32Array(types.length);
  const columnOf = (x:number) => Math.min(across - 1, Math.max(0, Math.floor(x * across / width)));
  const rowOf = (y:number) => Math.min(down - 1, Math.max(0, Math.floor(y * down / height)));
  let total = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
    if (!(w > 0)) continue;
    const depth = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
    if (Math.abs(depth) > w) continue;
    const px = width * .5 * (1 + (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / w);
    const py = height * .5 * (1 - (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / w);
    if (!(px >= 0 && py >= 0 && px < width && py < height)) continue;
    const index = i / 3, type = types[index];
    const cell = cells[Math.floor(py / cellHeight) * columns + Math.floor(px / cellWidth)];
    cell.members.push(index);
    cell.counts.set(type, (cell.counts.get(type) ?? 0) + 1);
    cell.x += px;
    cell.y += py;
    const bin = rowOf(py) * across + columnOf(px);
    next[index] = heads[bin];
    heads[bin] = index;
    projected[i] = px;
    projected[i + 1] = py;
    projected[i + 2] = w;
    total++;
  }
  const cellsInView = cells.filter(cell => cell.members.length);
  for (const cell of cellsInView) {
    cell.x /= cell.members.length;
    cell.y /= cell.members.length;
  }
  const areas=structure && total===types.length
    ? groupSummaries(structure,projected,types,width,height) ?? cellsInView : cellsInView;
  return {
    areas, columns, rows, cellWidth, cellHeight, total, width, height,
    pick(x: number, y: number, radius: number, selected?: number, visible?: Float32Array) {
      let best: number | undefined, distance = Infinity, depth = Infinity, direct = false;
      // Selected points are drawn in front. Their rim wins
      // over records behind the disc, including on an area boundary.
      if (selected !== undefined) {
        const i = selected * 3;
        if (projected[i + 2] > 0 && Math.hypot(x - projected[i], y - projected[i + 1]) <= SELECTED_DIAMETER / 2) return selected;
      }
      const reach = visible ? Math.max(radius, NEIGHBOUR_DIAMETER / 2) : radius;
      const left = columnOf(x - reach), right = columnOf(x + reach);
      const top = rowOf(y - reach), bottom = rowOf(y + reach);
      for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) {
        for (let index = heads[row * across + column]; index >= 0; index = next[index]) {
          const neighbour = visible?.[index] === 2;
          if (direct && !neighbour) continue;
          const i = index * 3, limit = neighbour ? NEIGHBOUR_DIAMETER / 2 : radius;
          const dx = x - projected[i], dy = y - projected[i + 1], d = dx * dx + dy * dy;
          if (d > limit * limit) continue;
          const ahead = projected[i + 2] < depth || (projected[i + 2] === depth && index < (best ?? Infinity));
          if ((neighbour && !direct) || d < distance || (d === distance && ahead)) {
            distance = d;
            depth = projected[i + 2];
            direct = neighbour;
            best = index;
          }
        }
      }
      return best;
    },
  };
}

export type AreaView = ReturnType<typeof projectMapAreas>;

export const typeName = (type: MemoryRecordType) => MEMORY_RECORD_TYPES[type].label.split(' / ')[0];

/** Protect the controls at either end of the stage and leave a gutter between all targets. */
export function areaAnchor(view: AreaView, area: MapArea, top: number, bottom: number) {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  if (area.component) return {left:area.x,top:bottom-top<96 ? (top+bottom)/2 : clamp(area.y,top+44,bottom-44)};
  const left = area.column * view.cellWidth;
  const available = (bottom - top) / view.rows, row = top + area.row * available;
  return {
    left: clamp(area.x, left + 92, left + view.cellWidth - 92),
    top: clamp(area.y, row + 38, row + available - 38),
  };
}


/** Refresh one shared set of endpoint alphas on selection or data changes.
 * Visibility 2 is an immediate neighbour. Visual proximity and inferred
 * connections never gain the emphasis of an actual recorded edge. */
export function emphasizeCorpusLinks(edges: Uint32Array, links: readonly {isInferred?:boolean;isVisualAffinity?:boolean;connection?:{id?:string}}[],
  rgba: Float32Array, visible: Float32Array, selected: number | undefined, ordinary: number, pair?:{id:string;source?:number;target?:number}) {
  const incident: number[] = [];
  // A selected endpoint may be outside the displayed line budget. Clear all
  // previous emphasis on selection changes, keeping filtered records hidden.
  for(let i=0;i<visible.length;i++)if(visible[i]>1)visible[i]=1;
  for (let i = 0; i < links.length; i++) {
    const a = edges[i * 2], b = edges[i * 2 + 1];
    rgba[i * 8 + 3] = rgba[i * 8 + 7] = ordinary;
    if (pair && links[i].connection?.id===pair.id && visible[a] && visible[b]) {
      rgba[i * 8 + 3] = rgba[i * 8 + 7] = .98;
    }
    if ((a === selected || b === selected) && visible[a] && visible[b] && !links[i].isVisualAffinity && !links[i].isInferred) incident.push(i);
  }
  if(pair)for(const index of [pair.source,pair.target])if(index!==undefined && visible[index])visible[index]=2;
  const opacity = Math.min(.94, 5 / Math.sqrt(Math.max(1, incident.length)));
  for (const i of incident) {
    rgba[i * 8 + 3] = rgba[i * 8 + 7] = Math.max(ordinary, opacity);
    if (incident.length <= 60) visible[edges[i * 2] === selected ? edges[i * 2 + 1] : edges[i * 2]] = 2;
  }
}
