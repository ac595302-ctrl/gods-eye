// Synthetic CPU/heap qualification only. Never opens the live database or GPU.
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { deriveNeuralClusters } from '../src/features/neural-map/ui/neuralCommunityDetection.ts';

const before = execFileSync('git', ['show', '039335c:src/features/neural-map/ui/neuralCommunityDetection.ts'], { encoding: 'utf8' });
const bundled = await build({ stdin: { contents: before, loader: 'ts', resolveDir: fileURLToPath(new URL('../src/features/neural-map/ui', import.meta.url)) }, bundle: true, platform: 'node', format: 'esm', write: false });
const baseline = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
function fixture(count) {
  const nodes=Array.from({length:count},(_,index)=>({ id:`n${index}`,name:`Recovery ${index}`,entity:{type:'event',metadata:{canonicalEventKey:`storm-${Math.floor(index/5)}`}} }));
  const links=[];
  for(let i=0;i<count;i+=5) for(let j=i;j<Math.min(i+4,count-1);j++) links.push({source:`n${j}`,target:`n${j+1}`,strength:.9,connection:{relationType:'causes',confidence:.9}});
  return {nodes,links};
}
function measure(label, fn, graph) {
  globalThis.gc?.();
  const heapBefore=process.memoryUsage().heapUsed, start=performance.now();
  const clusters=fn(graph), elapsed=performance.now()-start;
  console.log(JSON.stringify({label,nodes:graph.nodes.length,edges:graph.links.length,clusters:clusters.length,ms:Math.round(elapsed),heapGrowthMiB:Math.round((process.memoryUsage().heapUsed-heapBefore)/1048576)}));
  return clusters;
}
for(const count of [1000,3000]) {
  const graph=fixture(count);
  const original=measure('before',baseline.deriveNeuralClusters,graph);
  const current=measure('indexed',deriveNeuralClusters,graph);
  assert.deepEqual(current,original,'Optimization must preserve cluster membership, evidence counts, names and scores');
}
const large=fixture(100000);
const result=measure('indexed CPU-only 100k',deriveNeuralClusters,large);
assert.equal(result.length,16);
assert.ok(result.every(cluster=>cluster.nodeIds.length===5&&cluster.edgeCount===4));
console.log('Not a 100k WebGL/FPS qualification; renderer remains bounded.');
