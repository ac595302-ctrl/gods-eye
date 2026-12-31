import assert from 'node:assert/strict';
import fs from 'node:fs';
import {deriveNeuralClusters} from '../src/features/neural-map/ui/neuralCommunityDetection';
import type {NeuralGraphModeData, NeuralGraphModeLink, NeuralGraphModeNode} from '../src/features/neural-map/ui/neuralGraphTypes';

type Case = {id:string; cohort:string; related:boolean; titles:string[]; actors?:string[]; metadata?:Record<string,unknown>[]; topology?:'none'; relation?:NonNullable<NeuralGraphModeLink['connection']>; reason:string};
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/neural-stories/coverage-v1.json',import.meta.url),'utf8')) as {version:number; kind:string; cases:Case[]};
assert.equal(fixture.version,1);
assert.equal(new Set(fixture.cases.map(item=>item.id)).size,fixture.cases.length);
const counts:Record<string,{pairs:number; falseMerges:number; falseSplits:number}> = {};
const failures:string[]=[];
for (const item of fixture.cases) {
  assert.ok(item.reason && item.titles.length===2,`${item.id}: fixture requires an independent expectation and rationale`);
  const nodes:NeuralGraphModeNode[] = item.titles.map((name,index)=>({id:`source-${index}`,name,entity:{type:'document',metadata:item.metadata?.[index]??{publishedAt:'2026-10-16T12:00:00Z'}}}));
  nodes.push(...(item.actors||[]).map((name,index)=>({id:`actor-${index}`,name,entity:{type:'organization'}})));
  const links:NeuralGraphModeLink[]=[];
  if (item.topology!=='none') {
    nodes.push({id:'shared-topic',name:'Shared classification',entity:{type:'concept'}});
    for (let index=0;index<2;index++) links.push({source:`source-${index}`,target:'shared-topic',connection:{relationType:'mentions',confidence:.9}});
  }
  if (item.relation) links.push({source:'source-0',target:'source-1',connection:item.relation});
  const graph:NeuralGraphModeData={nodes,links};
  const clusters=deriveNeuralClusters(graph,100);
  const together=clusters.some(cluster=>cluster.relevance!=='context'&&cluster.nodeIds.includes('source-0')&&cluster.nodeIds.includes('source-1'));
  const count=counts[item.cohort]??={pairs:0,falseMerges:0,falseSplits:0};count.pairs++;
  if(together&&!item.related)count.falseMerges++;
  if(!together&&item.related)count.falseSplits++;
  if(together!==item.related)failures.push(`${item.id}: ${together?'false merge':'false split'} — ${item.reason}`);
  assert.deepEqual(deriveNeuralClusters({nodes:[...nodes].reverse(),links:[...links].reverse()},100).map(cluster=>cluster.id),clusters.map(cluster=>cluster.id),`${item.id}: fetch order must not change grouping`);
  if(item.id==='opaque-same-id')assert.ok(clusters.every(cluster=>!cluster.label.includes('4b1931a75d')),'opaque identity must not become a human title');
}
console.log(JSON.stringify({benchmark:'neural-coverage-v1',kind:fixture.kind,counts,failures},null,2));
assert.deepEqual(failures,[],'Versioned Story benchmark must not merge unrelated reporting or split labelled related coverage');
