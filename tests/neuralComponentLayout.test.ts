import assert from 'node:assert/strict';
import { layoutNeuralOverview } from '../src/features/neural-map/ui/neuralOverviewLayout';
import { projectMapAreas } from '../src/features/neural-map/ui/neuralAreaProjection';
import { componentDraftMask, layoutComponents } from '../src/features/neural-map/ui/neuralComponentLayout';

// Reversed edges, duplicates and self-links have no effect on weak component size.
const chain = (from:number, count:number) =>
  Array.from({length:count - 1}, (_,i) => [from+i+1,from+i]).flat();
const edges = new Uint32Array([0,0, 1,2, 2,1, 1,2, ...chain(3,3), ...chain(6,12),
  ...chain(18,13), ...chain(31,100), ...chain(131,101)]);
const seed = new Float32Array(30000);
const graph = layoutNeuralOverview(seed, edges, false, true);
const meta = 'structure' in graph ? graph.structure : undefined;
assert.ok(meta);
assert.deepEqual([...meta.groups], [9769,1,2,2,1]);
assert.deepEqual([0,1,2,3,6,18,31,131,232].map(i=>meta.bands[i]),[0,1,1,2,2,3,3,4,0]);
assert.equal(componentDraftMask(meta.bands,edges,[{connection:{status:'draft'}},{connection:{status:'draft'}},{}]),2);
assert.equal(componentDraftMask(meta.bands,edges,[{},{},{},{},{connection:{status:'draft'}}]),4);
assert.ok(!graph.lines.length && graph.positions.every(Number.isFinite));
assert.equal(graph.positions.length,seed.length);
assert.ok(seed.every(n=>n===0));
assert.deepEqual(graph,layoutNeuralOverview(seed,edges,false,true));
assert.ok(!('structure' in layoutNeuralOverview(seed,edges,false)));
assert.equal(layoutComponents(5001,new Uint32Array(chain(0,5001))),undefined);
assert.equal(layoutComponents(5001,new Uint32Array()),undefined);
assert.equal(layoutComponents(5000,edges),undefined);
assert.throws(()=>layoutNeuralOverview(seed,new Uint32Array([0,10_000]),false,true),/endpoint/);

for(const count of [50_000,100_000]){
  const links=new Uint32Array(Array.from({length:Math.floor((count+1)/3)},(_,i)=>[i*3,i*3+1]).flat());
  const {positions,structure}=layoutComponents(count,links)!;
  assert.equal(structure.groups[1], links.length/2);
  assert.equal(structure.groups[0], count-links.length);
  const types=Array(count).fill('evidence');
  const size=(count/50000)**(1/3);
  const matrix=[1/(1450*size),0,0,0, 0,1/(750*size),0,0, 0,0,.002,0, 0,0,0,1];
  const full=projectMapAreas(positions,types,matrix,1400,800,structure);
  assert.equal(full.areas.length,2);
  assert.equal(full.areas[0].component?.groups,links.length/2);
  assert.equal(full.areas[0].members.length,links.length);
  assert.equal(full.areas[1].members.length,count-links.length);
  assert.equal(new Set(full.areas.flatMap(a=>a.members)).size,count);
  matrix[12]=.7;
  const cropped=projectMapAreas(positions,types,matrix,1400,800,structure);
  assert.ok(cropped.total<count && cropped.areas.every(a=>!a.component));
  matrix[12]=0;
  matrix[0]=0;
  assert.ok(projectMapAreas(positions,types,matrix,1400,800,structure).areas.every(a=>!a.component));
}
