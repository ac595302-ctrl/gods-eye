import os from 'node:os';
import {createHash} from 'node:crypto';
import {layoutNeuralOverview} from '../src/features/neural-map/ui/neuralOverviewLayout';

// Bounded algorithm-only diagnostic. Synthetic graph, one isolated process,
// three samples per size; no operator graph, browser, provider or model calls.
// The production caller runs this owner in a worker. These are CPU durations,
// not UI latency, frame rate, or a comparison against an unimplemented Rust port.
const rows=[];
for(const count of [250,1200,5000,10000]){
  const seed=new Float32Array(count*3),edges=new Uint32Array(count*4);
  let state=42;const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<seed.length;i++)seed[i]=(random()-.5)*1000;
  for(let i=0;i<count;i++){edges[i*4]=i;edges[i*4+1]=(i+1)%count;edges[i*4+2]=i;edges[i*4+3]=Math.floor(random()*count);}
  for(let sample=0;sample<3;sample++){
    const started=performance.now(),result=layoutNeuralOverview(seed,edges,false),ms=performance.now()-started;
    rows.push({nodes:count,edges:edges.length/2,sample,ms,positionBytes:result.positions.byteLength,
      resultHash:createHash('sha256').update(new Uint8Array(result.positions.buffer)).digest('hex')});
  }
}
console.log(JSON.stringify({schema:'godseye-layout-cpu-samples/1',at:new Date().toISOString(),
  host:{arch:os.arch(),cpu:os.cpus()[0]?.model,logicalCPUs:os.cpus().length,memoryBytes:os.totalmem()},
  scope:'Synthetic seed 42; CPU owner only; no paint/worker startup/IPC/labels; 110 force ticks at <=5000 nodes, six linear passes above that boundary. Not a Rust comparison or app latency guarantee.',rows},null,2));
