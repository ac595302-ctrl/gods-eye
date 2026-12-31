import {buildingLimits as limits} from './buildingView';

type XY = [number, number];
type Ring = XY[];
type Polygon = Ring[];
type Fields = Record<string, unknown>;
const metres = 111_195;
const narrow = 'Choose a smaller extract. Limits are 1 MiB, 128 buildings, 6,400 positions and 20 km across.';
const shape = 'Use WGS84 lon/lat polygons with closed, separate rings, up to 8 rings and 192 positions per building.';
function requireField(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function fields(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function label(value: unknown) {
  if (value == null) return undefined;
  requireField(typeof value === 'string' && value.trim() && value.length <= 240 &&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value), 'Use short, plain text for feature identifiers and source credits.');
  return value.trim();
}
function measured(p: Fields) {
  // No assumed storey height, roof form or inference from a bare number.
  if (p.height_basis !== 'measured' && p.height_basis !== 'surveyed') return;
  const m = p.height_m, ft = p.height_ft;
  if ((m == null) === (ft == null)) return;
  const raw = m ?? ft;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return;
  const value = m == null ? raw * 0.3048 : raw;
  if (value >= 0.1 && value <= 1_500) return {metres: value, original: raw + (m == null ? ' ft' : ' m'), basis: p.height_basis};
}
const equal = (a: XY, b: XY) => a[0] === b[0] && a[1] === b[1];
const side = (a: XY,b: XY,c: XY) => (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
function crossing(a: XY,b: XY,c: XY,d: XY) {
  for (const axis of [0,1]) {
    if (Math.max(a[axis],b[axis]) < Math.min(c[axis],d[axis]) || Math.max(c[axis],d[axis]) < Math.min(a[axis],b[axis])) return false;
  }
  return side(a,b,c)*side(a,b,d) <= 0 && side(c,d,a)*side(c,d,b) <= 0;
}
function contains(ring: Ring, [x,y]: XY) {
  let inside = false;
  for (let i=1;i<ring.length;i++) {
    const [ax,ay] = ring[i-1], [bx,by] = ring[i];
    if ((ay>y)!==(by>y) && x < ax + (y-ay)*(bx-ax)/(by-ay)) inside = !inside;
  }
  return inside;
}
function topology(polygons: Polygon[]) {
  const previous: Ring[] = [], shells: Ring[] = [];
  for (const [shell,...holes] of polygons) {
    for (const other of shells) requireField(!contains(other,shell[0]) && !contains(shell,other[0]),shape);
    shells.push(shell);
    for (const hole of holes) {
      requireField(contains(shell,hole[0]) && holes.every(other=>other===hole || !contains(other,hole[0])),shape);
    }
    for (const ring of [shell,...holes]) {
      for (let i=1;i<ring.length;i++) {
        const a=ring[i-1], b=ring[i], c=ring[i+1] ?? ring[1];
        requireField(!equal(a,b) && (side(a,b,c)!==0 || (b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1])>0),shape);
        for (let j=1;j<i-1;j++) {
          if (i===ring.length-1 && j===1) continue;
          requireField(!crossing(a,b,ring[j-1],ring[j]),shape);
        }
        for (const other of previous) for (let j=1;j<other.length;j++) requireField(!crossing(a,b,other[j-1],other[j]),shape);
      }
      previous.push(ring);
    }
  }
}
function bounds(points: Ring) {
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const x=Math.min(...xs), y=Math.min(...ys);
  return {x,y,w: Math.max(...xs)-x,h: Math.max(...ys)-y};
}
function frame(points: Ring) {
  const {x,y,w,h}=bounds(points);
  const pad=Math.max(w,h)*0.07;
  return [x-pad,y-pad,w+2*pad,h+2*pad].join(' ');
}
const path = (rings: Ring[]) => rings.map(ring=>'M'+ring.map(([x,y])=>x.toFixed(4)+','+y.toFixed(4)).join('L')+'Z').join('');
function schematic(rings: Ring[], height: number) {
  // Static orthographic illustration. A flat cap marks height, never roof geometry.
  const floor=rings.map(ring=>ring.map(([x,y]):XY=>[(x-y)*Math.SQRT1_2,(x+y)*Math.SQRT1_2*0.5]));
  const up=(p:XY):XY=>[p[0],p[1]-height*Math.sqrt(0.75)];
  const roof=floor.map(ring=>ring.map(up));
  const walls=floor.flatMap(ring=>ring.slice(1).map((b,i)=>{
    const a=ring[i];
    return {depth:a[1]+b[1],bright:b[0]>a[0],d:path([[a,b,up(b),up(a)]])};
  })).sort((a,b)=>a.depth-b.depth);
  return {frame:frame([...floor.flat(),...roof.flat()]),walls,roof:path(roof)};
}

export function readBuildingFootprints(bytes: Uint8Array) {
  requireField(bytes.length>0 && bytes.length<=limits.bytes,narrow);
  let file:unknown;
  try {file=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch {throw Error('Choose a UTF-8 GeoJSON FeatureCollection. Archives and tiles are unsupported.');}
  requireField(fields(file) && file.type==='FeatureCollection' && file.crs==null && Array.isArray(file.features) &&
    file.features.length,'Use a WGS84 GeoJSON FeatureCollection of building footprints.');
  requireField(file.features.length<=limits.features,narrow);
  const ids=new Set<string>(), all:Ring=[];
  const source=label(file.source), licence=label(file.license), date=label(file.observed_at);
  const raw=file.features.map((feature:unknown)=>{
    requireField(fields(feature) && feature.type==='Feature' && fields(feature.properties) && fields(feature.geometry) &&
      feature.crs==null && feature.geometry.crs==null,shape);
    const p=feature.properties, geo=feature.geometry;
    const id=typeof feature.id==='number' && Number.isSafeInteger(feature.id) ? String(feature.id) : label(feature.id);
    requireField(id && !ids.has(id),'Give every building a unique GeoJSON Feature id.');
    ids.add(id);
    requireField((p.building===true || typeof p.building==='string' && !!p.building.trim() && !/^(no|false|0)$/i.test(p.building.trim()) ||
      p.kind==='building') && !p['building:part'] && p.parent_id==null && p.geometry_type!=='roofprint',
      'Use whole footprints marked building or kind=building. Roofprints and building parts are unsupported.');
    const geometry=geo.type==='Polygon'?[geo.coordinates]:geo.type==='MultiPolygon'?geo.coordinates:null;
    requireField(Array.isArray(geometry) && geometry.length>0 && geometry.length<=limits.rings,shape);
    let count=0, rings=0;
    const polygons:Polygon[]=geometry.map((polygon:unknown)=>{
      requireField(Array.isArray(polygon) && polygon.length>0 && (rings+=polygon.length)<=limits.rings,shape);
      return polygon.map((ring:unknown)=>{
        requireField(Array.isArray(ring) && ring.length>=4 && (count+=ring.length)<=limits.perFeature,shape);
        requireField(all.length+ring.length<=limits.vertices,narrow);
        const result=ring.map((pair:unknown):XY=>{
          requireField(Array.isArray(pair) && pair.length===2 && pair.every(Number.isFinite) && Math.abs(pair[0])<=180 && Math.abs(pair[1])<=84,shape);
          return [pair[0],pair[1]];
        });
        requireField(equal(result[0],result[result.length-1]),shape);
        all.push(...result);
        return result;
      });
    });
    topology(polygons);
    return {id,polygons,name:label(p.name),height:measured(p),source:label(p.source) ?? source,
      license:label(p.license) ?? licence,observed:label(p.observed_at) ?? date};
  });
  const {x,y,w,h}=bounds(all);
  const scale=metres*Math.cos((y+h/2)*Math.PI/180);
  requireField(w*scale<=limits.extentM && h*metres<=limits.extentM,narrow);
  const project=([lng,lat]:XY):XY=>[(lng-x)*scale,(y-lat)*metres];
  const features=raw.map(({polygons,...feature})=>{
    const rings=polygons.flat(), local=rings.map(ring=>ring.map(project)), points=local.flat();
    const area=polygons.reduce((sum,poly)=>sum+poly.reduce((s,ring,i)=>{
      const v=ring.map(project);
      const a=Math.abs(v.slice(1).reduce((total,b,j)=>total+side(v[0],v[j],b),0))/2;
      return s+(i===0?a:-a);
    },0),0);
    requireField(area>=1 && area<=5_000_000,'A building is outside the supported footprint range of 1 to 5,000,000 m².');
    return {...feature,rings,area,plan:path(local),frame:frame(points),
      model:feature.height?schematic(local,feature.height.metres):undefined};
  });
  return {features,frame:frame(all.map(project))};
}
export type BuildingPlan=ReturnType<typeof readBuildingFootprints>;
