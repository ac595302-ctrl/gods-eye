import assert from 'node:assert/strict';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { areaAnchor, areaNodeType, emphasizeCorpusLinks, projectMapAreas } from '../src/features/neural-map/ui/neuralAreaProjection';

const camera = new PerspectiveCamera(50, 2, 1, 100);
camera.position.z = 10;
camera.updateMatrixWorld();
const matrix = () => new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
const positions = new Float32Array([
  -2, 0, 0,  -1, 0, 5,  // distinct records along exactly the same ray
  0, 0, 0,  0, 0, 11,  0, 0, -120,  0, 0, 9.5,  90, 0, 0,
]);
const view = projectMapAreas(positions, ['source','topic','topic','source','source','source','source'], matrix(), 800, 600);
assert.equal(view.total, 3, 'offscreen, behind and clipped points are excluded');
assert.deepEqual(view.areas.flatMap(area => area.members), [0, 1, 2]);
assert.deepEqual([...view.areas[0].counts], [['source', 1], ['topic', 1]]);
const same = new Vector3(-2, 0, 0).project(camera);
assert.equal(view.pick((same.x + 1) * 400, 300, 3), 1, 'nearer point wins a shared pixel');
assert.equal(view.pick(399.75, 300, 3), 2, 'hits cross adjacent area edges');
assert.equal(view.pick(396, 300, 3), undefined, 'no hit on empty pixels');
assert.equal(view.pick(386, 300, 3, 2), 2, 'the selected disc covers its rim');
assert.equal(view.pick(384, 300, 3, 2), undefined, 'the selected disc ends at 15 CSS pixels');
assert.equal(view.pick(1, 1, 3, 3), undefined, 'clipped selections are never pickable');
assert.equal(areaNodeType({id:'a',type:'entity',entity:{metadata:{worldMemoryRecordType:'topic'}}}), 'topic');
assert.equal(areaNodeType({id:'b',entity:{type:'document'}}), 'source');

camera.position.set(10, 2, 3);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
for (const count of [50_000, 100_000]) {
  const points = new Float32Array(count * 3);
  const types = Array.from({length:count}, (_, i) => i % 3 ? 'source' as const : 'topic' as const);
  const expected = new Set<number>();
  const vector = new Vector3();
  for (let i = 0; i < count; i++) {
    points[i*3] = i % 13 - 6;
    points[i*3+1] = Math.sin(i) * 8;
    points[i*3+2] = Math.cos(i) * 8;
    vector.fromArray(points, i * 3).project(camera);
    if (Math.abs(vector.x)<1 && Math.abs(vector.y)<1 && Math.abs(vector.z)<1) expected.add(i);
  }
  const start = performance.now();
  const data = projectMapAreas(points, types, matrix(), 1400, 700);
  console.log(count, 'projection ms', Math.round(performance.now() - start));
  assert.ok(data.areas.length > 1 && data.areas.length <= 6);
  assert.equal(data.total, expected.size);
  const locations: {left:number;top:number}[] = [];
  for (const area of data.areas) {
    assert.equal(area.counts.get('topic'), area.members.filter(i => i % 3 === 0).length);
    for (const i of area.members) assert.ok(expected.delete(i), 'each visible identity appears exactly once');
    const spot = areaAnchor(data, area, 72, 620);
    assert.ok(spot.top >= 110 && spot.top <= 582 && spot.left >= 92 && spot.left <= 1308);
    assert.ok(locations.every(other => Math.abs(spot.top - other.top) >= 76 || Math.abs(spot.left - other.left) >= 184));
    locations.push(spot);
  }
  assert.equal(expected.size, 0);
}

for (const [width,height,top,bottom] of [[320,240,60,155],[610,520,80,424],[1100,650,65,570],[1900,900,90,806]]) {
  const points = new Float32Array(180);
  for (let i = 0; i < 60; i++) {
    points[3*i] = (i % 10 - 4.5) / 5;
    points[3*i+1] = (Math.floor(i/10) - 2.5) / 3;
  }
  const data = projectMapAreas(points, Array(60).fill('source'), new Matrix4().elements, width, height);
  assert.equal(data.total, 60);
  const spots = data.areas.map(area => areaAnchor(data, area, top, bottom));
  assert.ok(spots.length >= 1 && spots.length <= 6);
  for (const spot of spots) {
    assert.ok(spot.top >= top + 38 && spot.top <= bottom - 38 && spot.left >= 92 && spot.left <= width - 92);
    assert.ok(spots.every(other => spot === other || Math.abs(spot.top - other.top) >= 76 || Math.abs(spot.left - other.left) >= 184));
  }
}

{
  const endpoints = new Uint32Array([0,1, 2,0, 0,3, 0,4, 0,5, 1,2]);
  const links = [{}, {}, {isInferred:true}, {isVisualAffinity:true}, {}, {}];
  const ink = new Float32Array(links.length * 8).fill(.5), visible = new Float32Array([1,1,1,1,1,0]);
  emphasizeCorpusLinks(endpoints, links, ink, visible, 0, .02);
  assert.deepEqual([...visible], [1,2,2,1,1,0], 'only visible recorded neighbours in either direction lead');
  assert.ok(ink[3] > .9 && ink[7] > .9 && ink[11] > .9 && ink[15] > .9, 'the entire recorded segment gains contrast');
  assert.ok(ink[19] < .03 && ink[27] < .03 && ink[35] < .03 && ink[43] < .03);
  emphasizeCorpusLinks(endpoints, links, ink, visible, undefined, .02);
  assert.deepEqual([...visible], [1,1,1,1,1,0], 'selection clears without restoring filtered-out nodes');
  assert.ok(ink.every((value, i) => i % 4 === 3 ? value < .03 : value === .5), 'only alpha changes');
}

{
  const data = projectMapAreas(new Float32Array([0,0,0, 0,0,0, .01,0,0]), ['source','source','topic'], new Matrix4().elements, 800, 600);
  assert.equal(data.pick(400, 300, 3), 0, 'coincident points preserve index order');
  assert.equal(data.pick(404, 300, 3), 2);
  assert.equal(data.pick(404, 300, 3, undefined, new Float32Array([1,2,1])), 1, 'the visible neighbour disc is in front');
  assert.equal(data.pick(394, 300, 3, undefined, new Float32Array([1,2,1])), 1, 'a neighbour is reachable across a hit bin');
}

{
  const endpoints = Uint32Array.from([0,1,1,0,0,1,0,2]);
  const links = ['exact','reverse','parallel','adjacent'].map(id=>({connection:{id}}));
  const ink = new Float32Array(links.length*8).fill(.5);
  const visible = Float32Array.from([1,1,1,1,0]);
  const pick = (id:string,source:number,target:number) =>
    emphasizeCorpusLinks(endpoints,links,ink,visible,undefined,.04,{id,source,target});
  pick('exact',0,1);
  assert.deepEqual([...visible],[2,2,1,1,0]);
  assert.ok(ink[3]>.9 && ink[7]>.9 && ink[11]<.05 && ink[19]<.05 && ink[27]<.05);
  pick('not drawn',3,4);
  assert.ok(ink[3]<.05);
  assert.deepEqual([...visible],[1,1,1,2,0],'undrawn connections highlight only their visible endpoints');
  emphasizeCorpusLinks(endpoints,links,ink,visible,undefined,.04);
  assert.deepEqual([...visible],[1,1,1,1,0]);
}
