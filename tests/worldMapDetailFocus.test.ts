import assert from 'node:assert/strict';
import fs from 'node:fs';
import {detailDistanceKm,settledMapDetailFocus,selectMapDetails,selectDistrictBalancedCameras,viewCentreMoved} from '../src/features/world-map/ui/detailFocus';
assert.equal(settledMapDetailFocus({lat:null,lng:0},100),null);
assert.equal(settledMapDetailFocus({lat:30,lng:-97},20_000_000),null,'broad views preserve the existing selection');
assert.deepEqual(settledMapDetailFocus({lat:30,lng:-97},40_000),{lat:30,lng:-97,range:40_000});
assert.ok(detailDistanceKm({lat:0,lng:179.9},{lat:0,lng:-179.9})<23,'dateline distance wraps correctly');
const rows=Array.from({length:1000},(_,id)=>({id:String(id),lat:id<990?52:30,lng:id<990?0:-97}));
const baseline=(values:typeof rows,limit:number)=>values.slice(0,limit);
const broad=selectMapDetails(rows,20,null,baseline,row=>row,row=>row.id);
assert.deepEqual(broad,rows.slice(0,20));
const local=selectMapDetails(rows,20,{lat:30,lng:-97,range:30_000},baseline,row=>row,row=>row.id);
assert.equal(local.length,20);assert.equal(new Set(local.map(row=>row.id)).size,20);
assert.equal(local[0].id,'990');assert.ok(local.some(row=>row.id==='0'),'broad context remains in unused slots');
assert.equal(rows[0].id,'0');assert.equal(rows.length,1000,'complete source inventory remains untouched');
// Apply the same distance cut-off as the full scan. Very different longitudes at a pole and
// opposite sides of the date line must remain neighbours, including at the radius boundary.
const globalRows = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), lat: i % 131 - 65, lng: i % 360 - 180 }));
globalRows.push({ id: 'north', lat: 89.96, lng: -178 }, { id: 'across', lat: 0, lng: -179.99 },
  { id: 'edge', lat: 15 * 180 / (Math.PI * 6371), lng: 179.99 });
for (const focus of [{ lat: 89.96, lng: 2, range: 12_000 }, { lat: 0, lng: 179.99, range: 15_000 }, { lat: -20, lng: 154, range: 8_000_000 }]) {
  const nearby = globalRows.map(row => ({ row, km: detailDistanceKm(row, focus) }))
    .filter(item => item.km <= Math.max(15, focus.range / 1000)).sort((a, b) => a.km - b.km)
    .slice(0, 13).map(item => item.row);
  const expected = [...nearby, ...globalRows.filter(row => !nearby.includes(row)).slice(0, 20 - nearby.length)];
  assert.deepEqual(selectMapDetails(globalRows, 20, focus, baseline, row => row, row => row.id), expected);
}
console.log('Settled city detail prioritization, broad fallback, dateline and marker budget passed.');
const districts = ['z', 'a', 'm'].flatMap(districtCode => Array.from({length:200}, (_,index)=>({districtCode,id:`${districtCode}:${index}`,lat:districtCode==='z'?30:52,lng:districtCode==='z'?-97:0})));
const balanced = selectDistrictBalancedCameras(districts, 140);
assert.equal(balanced.length, 140);
for (const code of ['a','m','z']) assert.ok(balanced.filter(row=>row.districtCode===code).length>=46, 'districts are represented regardless of fetch completion order');
const focused = selectMapDetails(districts,140,{lat:30,lng:-97,range:30_000},selectDistrictBalancedCameras,row=>row,row=>row.id);
assert.equal(focused.length,140); assert.equal(new Set(focused.map(row=>row.id)).size,140);
assert.ok(focused.filter(row=>row.districtCode==='z').length>=91,'city detail keeps its 65% priority');
assert.ok(focused.some(row=>row.districtCode==='a') && focused.some(row=>row.districtCode==='m'));
assert.equal(districts[0].districtCode,'z');assert.equal(districts.length,600,'full inventory remains intact');
assert.deepEqual(selectDistrictBalancedCameras(districts,0),[]);
// The library exposes the native element under ref.map3d, not on the handle.
// Type the handle so camera/label reads cannot silently access missing fields.
const globeSource = fs.readFileSync('src/features/world-map/ui/components/GlobeView.tsx','utf8');
assert.match(globeSource,/useRef<ComponentRef<typeof Map3D>/);
assert.doesNotMatch(globeSource,/mapRef\.current\??\.(center|range|defaultLabelsDisabled)/);
assert.match(globeSource,/mapRef\.current\??\.map3d/);
// The view centre follows a regional pan: the step is a share of the range, capped at 0.5° for the globe (29 Nov 2026).
assert.equal(viewCentreMoved({lat:10.667,lng:122.95},{lat:10.412,lng:123.132},30_000),true,'a 30 km pan at a 30 km range moves the centre');
assert.equal(viewCentreMoved({lat:10.667,lng:122.95},{lat:10.668,lng:122.951},30_000),false,'a 150 m nudge does not');
assert.equal(viewCentreMoved({lat:30,lng:-97},{lat:30.3,lng:-97.3},20_000_000),false,'from orbit the 0.5 degree step still holds');
assert.equal(viewCentreMoved({lat:30,lng:-97},{lat:30.6,lng:-97},20_000_000),true);
assert.equal(viewCentreMoved({lat:0,lng:179.99},{lat:0,lng:-179.99},40_000),false,'the date line wraps');
assert.equal(viewCentreMoved({lat:0,lng:0},{lat:0,lng:.2},NaN),false,'an unknown range falls back to the globe step');
