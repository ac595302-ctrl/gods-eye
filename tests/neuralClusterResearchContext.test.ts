import assert from 'node:assert/strict';
import {clusterResearchContext} from '../src/features/neural-map/runtime/clusterResearchContext';
import {neuralResearchScopeSchema} from '../src/shared/neuralResearch';
import type {NeuralCluster} from '../src/features/neural-map/ui/neuralGraphTypes';
const clusters:NeuralCluster[]=Array.from({length:12},(_,i)=>({id:'cluster-'+i,label:'Label must stay local '+i,nodeIds:Array.from({length:80},(_,j)=>'record-'+i+'-'+j),basis:'structural',method:'weighted-community',edgeCount:90,density:.03}));
const context=clusterResearchContext(clusters,'cluster-11');
assert.equal(context.focusedClusterId,'cluster-11');
assert.equal(context.viewClusters?.[0].id,'cluster-11');
assert.ok(new Set(context.viewClusters?.flatMap(cluster=>cluster.nodeIds)).size<=200);
assert.ok(!JSON.stringify(context).includes('Label must stay local'));
assert.ok(neuralResearchScopeSchema.safeParse(context).success);
assert.ok(!neuralResearchScopeSchema.safeParse({viewClusters:clusters.map(({label,...cluster})=>cluster)}).success);
assert.ok(!neuralResearchScopeSchema.safeParse({focusedClusterId:'not-in-view'}).success);
assert.ok(!neuralResearchScopeSchema.safeParse({viewClusters:[{...context.viewClusters![0],label:'untrusted text'}]}).success);
console.log('Cluster context stays bounded, preserves focused membership/method, and sends no record labels or access grants.');

const large=clusterResearchContext([{...clusters[0],nodeIds:Array.from({length:5000},(_,i)=>'large-'+i)}],clusters[0].id);
assert.equal(large.focusedClusterId,clusters[0].id);assert.equal(large.viewClusters?.[0].totalNodeCount,5000);assert.equal(large.viewClusters?.[0].membershipTruncated,true);assert.equal(large.viewClusters?.[0].nodeIds.length,80);assert.ok(neuralResearchScopeSchema.safeParse(large).success);

assert.deepEqual(clusterResearchContext([]),{},'Unfocused research without clusters keeps its original scope shape.');

assert.ok(neuralResearchScopeSchema.safeParse({...context,storyFocus:{clusterId:'cluster-11',leadObjectId:'record-11-0',isolated:true}}).success);assert.ok(!neuralResearchScopeSchema.safeParse({...context,storyFocus:{clusterId:'other',leadObjectId:'record-11-0',isolated:true}}).success);
