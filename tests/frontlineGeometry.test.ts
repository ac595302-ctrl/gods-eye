import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { territorialBatches } from '../src/features/world-map/ui/components/FrontlinePolygons';
import { controlInk, contestedInk } from '../src/features/world-map/runtime/frontlineReplay';

test('separate areas share a draw batch and preserve holes, outlines and class', () => {
  const outer = [30,45,32,45,32,47,30,47,30,45];
  const hole = [30.5,45.5,30.5,46.5,31.5,46.5,31.5,45.5,30.5,45.5];
  const triangle = [33,45,34,45,33,46,33,45];
  const shapes = territorialBatches({date:'2022-05-27',source:'test',url:'',license:'',areas:[
    {kind:'control',rings:[outer,hole]}, {kind:'control',rings:[triangle]}, {kind:'contested',rings:[triangle]},
  ]});
  assert.equal(shapes.size,2);
  const {vertices,faces,edges} = shapes.get(controlInk)!;
  assert.equal(vertices.length,11*3);
  assert.ok(vertices.every(Number.isFinite));
  assert.equal(edges.length,11*6);
  assert.equal(faces.length,9*3);
  assert.ok(faces.slice(0,-3).every(i=>i<8));
  assert.deepEqual(faces.slice(-3).sort((a,b)=>a-b),[8,9,10]);
  assert.equal(shapes.get(contestedInk)?.faces.length,3);
});
