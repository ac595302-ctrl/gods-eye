import assert from 'node:assert/strict';
import {coverageAffinity,coveragePairAffinity,refineCoverageGroups} from '../src/features/neural-map/ui/neuralCoverageGroups';
import {deriveNeuralClusters} from '../src/features/neural-map/ui/neuralCommunityDetection';
const doc=(id:string,name:string,extra:Record<string,unknown>={})=>({id,name,entity:{type:'document',metadata:{publishedAt:'2026-10-01T12:00:00Z',...extra}}});
const entities=['Trump','Russia','MLB','Soccer','Sports'].map(id=>({id,name:id,entity:{type:'concept'}}));
const nodes=[doc('actors-a','Trump visits Russia'),doc('actors-b','Russia criticizes Trump'),doc('one','FBI disrupts Flax Typhoon hacking tools in cyberattacks'),doc('two','FBI seizes domains and disrupts Flax Typhoon hacking tools'),doc('soccer','Santiago Castaneda shines in Bundesliga soccer'),doc('mlb','MLB proposes 154-game regular season and expanded playoffs'),doc('roundup','Sports roundup: MLB, soccer, NFL and NBA latest reports'),doc('old','FBI disrupts Flax Typhoon hacking tools in cyberattacks',{publishedAt:'2026-01-01T12:00:00Z'}),...entities];
const context=coverageAffinity(nodes);
assert.equal(coveragePairAffinity(nodes[0],nodes[1],context).score,0,'actors alone do not bind unrelated reporting');assert.ok(coveragePairAffinity(nodes[2],nodes[3],context).score>.4);assert.equal(coveragePairAffinity(nodes[2],nodes[7],context).score,0,'stale source wording cannot imply one current event');assert.equal(coveragePairAffinity(nodes[4],nodes[5],context).score,0);assert.equal(coveragePairAffinity(nodes[5],nodes[6],context).score,0);
assert.equal(coveragePairAffinity(doc('e1','Different title',{canonicalEventKey:'same'}),doc('e2','Another wording',{canonicalEventKey:'same'}),context).basis,'event');assert.equal(coveragePairAffinity(doc('e1','Same title',{canonicalEventKey:'one'}),doc('e2','Same title',{canonicalEventKey:'two'}),context,true).score,0,'explicit different event keys outrank a broad link');
assert.equal(coveragePairAffinity(doc('actor-x','Trump visits Russia'),doc('actor-y','Russia criticizes Trump'),coverageAffinity([])).score,0,'two repeated names alone also fail without entity annotations');
const focused=Array.from({length:8},(_,i)=>doc('focused-'+i,'Webb reveals infrared Carina nebula in telescope images'));assert.ok(coveragePairAffinity(focused[0],focused[1],coverageAffinity(focused)).score>.4,'term frequency must not suppress a focused collection’s own subject');
const multilingual=[doc('m1','Puerto Valencia cierra terminal tras incendio'),doc('m2','Incendio en terminal del puerto Valencia')];assert.ok(coveragePairAffinity(multilingual[0],multilingual[1],coverageAffinity(multilingual)).score>.4,'Unicode names and non-English retained wording stay usable');
const index=new Map(nodes.map(node=>[node.id,node])),ids=nodes.map(node=>node.id),links=nodes.filter(node=>node.entity.type==='document').map(node=>({source:node.id,target:'Sports',strength:.8,connection:{relationType:'tagged_with',confidence:.8,metadata:{canonicalTopicRelation:'about',canonicalTopicUri:'topic:sports',canonicalTopicEvidenceIds:['retained']}}}));
const group=refineCoverageGroups(ids,index,links,context);assert.ok(group.some(item=>item.relevance==='coverage'&&item.nodeIds.includes('one')&&item.nodeIds.includes('two')));assert.ok(!group.some(item=>item.relevance==='coverage'&&item.nodeIds.includes('actors-a')&&item.nodeIds.includes('actors-b')));assert.deepEqual(refineCoverageGroups(ids.slice().reverse(),index,links.slice().reverse(),context).sort((a,b)=>a.nodeIds.join().localeCompare(b.nodeIds.join())),group.sort((a,b)=>a.nodeIds.join().localeCompare(b.nodeIds.join())));
const original=JSON.stringify({nodes,links}),clusters=deriveNeuralClusters({nodes,links});assert.equal(JSON.stringify({nodes,links}),original);assert.ok(clusters.filter(cluster=>cluster.relevance==='coverage').every(cluster=>!cluster.nodeIds.includes('soccer')||!cluster.nodeIds.includes('mlb')));
for(const validationStatus of ['invalid','invalid_source_kind','invalid_target_kind'])assert.deepEqual(deriveNeuralClusters({nodes:[nodes[2],nodes[4]],links:[{source:nodes[2].id,target:nodes[4].id,connection:{relationType:'same_event_as',confidence:.95,status:'verified',metadata:{validationStatus}}}]}),[],`${validationStatus} cannot force a source group, even with a verified display status`);
console.log('Coverage ranks specific source detail, rejects category/actor bridges and stale wording, and keeps canonical topology unchanged.');

const wireStory='news_story_'+'a'.repeat(24);
const publication=(id:string,name:string,additional:Record<string,unknown>={})=>doc(id,name,{
 canonicalStoryId:wireStory,canonicalArticleId:'article:'+id,canonicalRevisionId:'revision:'+id,upstreamId:'canonical-news-article:article:'+id,...additional});
const sourceA=publication('news-a','Fire closes ferry terminal'),sourceB=publication('news-b','Officials halt vessel service');
const merelyMentions=publication('other','New waterfront housing',{upstreamId:'topic:other'});
const retained=newsGroup([sourceA,sourceB,merelyMentions]);
function newsGroup(records:ReturnType<typeof doc>[]){return deriveNeuralClusters({nodes:records,links:[]});}
assert.equal(retained.length,1);
assert.equal(retained[0].semanticDimension,'story');assert.equal(retained[0].relevance,'coverage');
assert.deepEqual(retained[0].nodeIds,['news-a','news-b']);assert.equal(retained[0].edgeCount,0,'retained coverage membership creates no graph relation');
assert.deepEqual(newsGroup([publication('news-a','Same group',{canonicalEventKey:'event:a'}),publication('news-b','Same group',{canonicalEventKey:'event:b'})]),[],'incompatible recorded events cannot share a story grouping');
const topic={id:'topic-transport',name:'Transport',entity:{type:'concept',metadata:{canonicalTopicSlug:'transport',canonicalTopicFacet:'subject'}}};
const unrelated=publication('news-c','Airline adds route',{canonicalStoryId:undefined});
const tagged=(id:string)=>({source:id,target:topic.id,strength:.9,connection:{relationType:'tagged_with',confidence:.9,metadata:{canonicalTopicRelation:'about',canonicalTopicUri:'topic:transport',canonicalTopicEvidenceIds:['retained']}}});
const explicitTopic=deriveNeuralClusters({nodes:[sourceA,sourceB,unrelated,topic],links:[tagged(sourceA.id),tagged(sourceB.id),tagged(unrelated.id)]});
assert.ok(explicitTopic.some(cluster=>cluster.relevance==='coverage'&&cluster.semanticDimension==='story'&&cluster.nodeIds.length===2));
assert.ok(explicitTopic.some(cluster=>cluster.relevance==='context'&&cluster.semanticDimension==='topic'&&cluster.nodeIds.includes(unrelated.id)&&cluster.nodeIds.includes(sourceA.id)),'the canonical topic stays available beside its retained coverage');
