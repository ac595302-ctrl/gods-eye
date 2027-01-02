import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staticLineGeometry, ringSegments, polylineSegments, withShortSteps } from '../src/features/world-map/ui/components/categoryModelRenderer';
import { contourBatches } from '../src/features/world-map/ui/elevationLayer';

test('static lines preserve each segment, seam, vertex cap and path break while using less attribute storage', () => {
  const paths = [[], [1,2], [179,0,-179,-3], [8,12,15,22,6,8,3,31], [111,43,110,-45,9]];
  for (const open of [true,false]) for (const limit of [0,1,2,3,6,15,600000]) {
    const rings = withShortSteps(paths,!open,.25);
    const reference = open ? polylineSegments(rings,1820,limit).positions : ringSegments(rings,1820,limit);
    const geometry = staticLineGeometry(rings,open,1820,limit);
    const {position,along} = geometry.attributes;
    const indices = geometry.getIndex();
    const count = indices?.count ?? position.count;
    const bytes = position.array.byteLength + along.array.byteLength + (indices?.array.byteLength ?? 0);
    assert.ok(bytes <= count * 14);
    assert.equal(reference.length, count*3);
    for (let i=0;i<count;i++) {
      const j=indices?.getX(i) ?? i;
      assert.equal(position.getX(j),reference[i*3]);
      assert.equal(position.getY(j),reference[i*3+1]);
      assert.equal(position.getZ(j),reference[i*3+2]);
      assert.ok(along.getX(j)>=0 && along.getX(j)<=1);
    }
    geometry.dispose();
  }
});

test('index choice respects 16-bit primitive restart, trace endpoints and short contour segments',()=>{
  const vertices = new Float32Array(65535*2);
  const long = staticLineGeometry([vertices],true);
  assert.ok(long.index?.array instanceof Uint32Array);
  assert.equal(long.getAttribute('along').getX(65534),1);
  const ring = staticLineGeometry([[10,30,11,30,11,31,10,31]],false);
  assert.ok(ring.index?.array instanceof Uint16Array);
  assert.equal(ring.getAttribute('along').getX(ring.index!.getX(0)),0);
  assert.equal(ring.getAttribute('along').getX(ring.index!.getX(7)),1);
  const short = staticLineGeometry([[0,1,2,3],[4,5,6,7]],true);
  assert.equal(short.index,null);
  assert.deepEqual(Array.from(short.getAttribute('along').array),[0,65535,0,65535]);
  for(const geometry of [long,ring,short]) geometry.dispose();
});

test('depth levels batch at sea level by emphasis while land retains exact heights',()=>{
  const levels = [-20,-40,-100,50,100].map((metres,i)=>({metres,major:Math.abs(metres)===100,segments:[[i,0,i,.01]]}));
  const layers = contourBatches(levels,'orange','blue','test');
  assert.deepEqual(layers.map(l=>l.altitude),[58,108,6,6]);
  assert.deepEqual(layers.slice(2).flatMap(l=>l.rings),levels.slice(0,3).flatMap(l=>l.segments));
  assert.ok(layers[2].opacity<layers[3].opacity && layers.every(l=>l.open));
  assert.deepEqual(layers.map(l=>l.color),['orange','orange','blue','blue']);
});
