import assert from 'node:assert/strict';
import {readDeskTraceLaunch} from '../src/shared/deskTraceLaunch';
import {retireDeskTraceDestination} from '../src/shared/deskTraceWindowKeys';
import {scopedTraceResponse,traceInvalidationRelevant} from '../src/features/neural-map/ui/scopedDeskTraceProjection';

const root='wmobj_'+'a'.repeat(24),instrument='wmobj_'+'b'.repeat(24),now=Date.now();
const workspace={sourceId:'market-context:synthetic',snapshotId:root,snapshotRevision:4,sourceVersion:'2'.repeat(16),
  sourceGeneration:1,policyRevision:'3'.repeat(16)};
const stock={kind:'stock-section',version:2,purpose:'display',origin:'stock-desk',destination:'neural-map',stage:'verify',
  focusSymbol:'QXY',workspace,proofDigest:'a'.repeat(64)};
const stockLaunch=readDeskTraceLaunch({stockGraphSelection:stock});
assert.equal(stockLaunch.kind,'stock');
if(stockLaunch.kind!=='stock')throw Error('Invalid stock fixture');
const rootNode={id:root,nodeKey:'object:'+root,sourceId:workspace.sourceId,label:'Saved view',kind:'evidence',weight:.5,
  metadata:{canonicalObjectId:root,objectType:'market_workspace_snapshot',graphRevision:4,reviewStatus:'unreviewed',
    epistemicClass:'application_snapshot',graphSeed:true,recordType:'evidence',sourceCount:1,deskTraceRestricted:true}};
const member={...rootNode,id:instrument,nodeKey:'object:'+instrument,label:'QXY',kind:'entity',
  metadata:{...rootNode.metadata,canonicalObjectId:instrument,objectType:'market_instrument',recordType:'entity',graphRevision:2}};
const edge={id:'recorded-edge',sourceId:workspace.sourceId,sourceNodeKey:rootNode.nodeKey,targetNodeKey:member.nodeKey,
  relation:'mentions',weight:.5,metadata:{canonicalRelationId:'recorded-edge',relationRevision:3,direction:'directed',status:'draft',
    epistemicStatus:'observed',validationStatus:'valid',basis:'explicit_snapshot_membership',label:'Included in retained view',deskTraceRestricted:true}};
const provenance={originLabel:'Stock Desk',title:'Saved view',observationTime:null,evidence:{state:'unsupported',label:'Workspace only'},
  scope:'QXY',exportPolicy:'restricted',sourceCount:1,recordCount:2,relationshipCount:1};
const projection={proofDigest:stock.proofDigest,expiresAt:now+60000,nodes:[rootNode,member],edges:[edge],provenance};
const receive=(value:unknown)=>scopedTraceResponse(stockLaunch,{ok:true,projection:value},now);
const good=receive(projection);assert.equal(good.state,'ready');
if(good.state==='ready'){
  assert.equal(good.graph.edges[0].sourceNodeKey,rootNode.nodeKey);
  assert.equal(good.graph.edges[0].targetNodeKey,member.nodeKey);
  assert.equal(good.graph.edges[0].metadata?.direction,'directed');
}
assert.equal(receive({...projection,expiresAt:now-1}).state,'unavailable');
{
  // The root and member graph is unchanged. Changing the epistemic status alone must fail closed.
  const disputed={...edge,metadata:{...edge.metadata,epistemicStatus:'disputed'}};
  assert.equal(receive({...projection,edges:[disputed]}).state,'unavailable');
  const duplicate={...edge,id:'second',metadata:{...edge.metadata,canonicalRelationId:'second'}};
  assert.equal(receive({...projection,edges:[edge,duplicate],provenance:{...provenance,relationshipCount:2}}).state,'unavailable');
  // Unsolicited series in the optional area cannot bypass the chart-selection contract.
  const series={state:'series',unit:'USD',label:'Injected',source:'Fixture',from:1,to:3,total:1,
    points:[{time:2,value:5}],sampling:'Complete'};
  assert.equal(receive({...projection,provenance:{...provenance,additionalEvidence:[series]}}).state,'unavailable');
}
assert.equal(receive({...projection,nodes:[{...rootNode,metadata:{...rootNode.metadata,graphRevision:5}},member]}).state,'unavailable');
assert.equal(receive({...projection,nodes:[rootNode,{...member,id:'wmobj_'+'c'.repeat(24)}]}).state,'unavailable');
assert.equal(receive({...projection,edges:[{...edge,sourceNodeKey:member.nodeKey,targetNodeKey:rootNode.nodeKey}]}).state,'unavailable');
assert.equal(receive({...projection,nodes:[rootNode,{...member,metadata:{...member.metadata,imageUrl:'https://example.invalid'}}]}).state,'unavailable');
assert.equal(scopedTraceResponse(stockLaunch,{ok:false,reason:'access'}).state,'access');
assert.ok(traceInvalidationRelevant(stockLaunch,{},['market-edition:new-head'],new Set()));
assert.ok(!traceInvalidationRelevant(stockLaunch,{},['unrelated-source'],new Set()));
assert.ok(traceInvalidationRelevant(stockLaunch,{kind:'entity-edit',recordIds:[instrument]},undefined,new Set([instrument])));
assert.ok(!traceInvalidationRelevant(stockLaunch,{kind:'entity-edit',recordIds:['unrelated']},undefined,new Set([instrument])));

const pin=(slot:string)=>({objectId:root,revision:4,slot,sourceId:'sports-desk:v2:'+root+':'+slot+':synthetic',
  generation:1,contentRevision:'aa',policyRevision:'bb',checkedAt:new Date(now-5000).toISOString(),hash:'c'.repeat(64)});
const listing=pin('listing'),event=pin('event');
const sports={version:2,kind:'sports-section',origin:'global-feed',destination:'neural-map',key:'sports-match:espn:football/nfl:123',
  objectId:root,revision:4,sections:[listing,event]};
const sportsLaunch=readDeskTraceLaunch({sportsGraphSelection:sports});
assert.equal(sportsLaunch.kind,'sports');
if(sportsLaunch.kind!=='sports')throw Error('Invalid sports fixture');
const panel={slot:'event',sourceId:event.sourceId,checkedAt:event.checkedAt,
  rows:[{label:'Home',value:'0',context:'Reported score'},{label:'Away',value:'2',context:'Reported score'}],omitted:0};
const sportsDisplay={objectId:root,name:'Selected game',kind:'match',revision:4,rootSourceId:listing.sourceId,
  rootCheckedAt:listing.checkedAt,rootReviewStatus:'unreviewed',exportPolicy:'allowed',expiresAt:now+60000,panels:[panel]};
const sportsReady=scopedTraceResponse(sportsLaunch,sportsDisplay,now);
assert.equal(sportsReady.state,'ready');
if(sportsReady.state==='ready'){
  assert.equal(sportsReady.graph.nodes.length,1);
  assert.equal(sportsReady.graph.edges.length,0);
  assert.equal(sportsReady.graph.provenance.evidence.state,'table');
  assert.equal(sportsReady.graph.provenance.additionalEvidence?.[0].state,'unretained');
}
assert.equal(scopedTraceResponse(sportsLaunch,{...sportsDisplay,panels:[{...panel,checkedAt:listing.checkedAt+'x'}]},now).state,'unavailable');
assert.equal(scopedTraceResponse(sportsLaunch,{...sportsDisplay,panels:[{...panel,sourceId:listing.sourceId}]},now).state,'unavailable');
assert.equal(scopedTraceResponse(sportsLaunch,{...sportsDisplay,expiresAt:now-1},now).state,'unavailable');
assert.equal(readDeskTraceLaunch({stockGraphSelection:stock,sportsGraphSelection:sports}).kind,'invalid');
assert.equal(readDeskTraceLaunch({stockGraphSelection:stock,graphTicket:'conflicting-host'}).kind,'invalid');
assert.equal(readDeskTraceLaunch({sportsGraphSelection:sports,initialObjectIds:[root]}).kind,'invalid');
assert.equal(readDeskTraceLaunch({sportsGraphSelection:sports,editorTicket:'conflicting-owner'}).kind,'invalid');
assert.equal(readDeskTraceLaunch({stockGraphSelection:undefined}).kind,'invalid');
assert.equal(readDeskTraceLaunch({stockGraphSelection:{...stock,stage:'prepare',proofDigest:undefined}}).kind,'invalid');
const old={stockGraphSelection:stock,returnTo:{windowId:'stock'}},next={...old,sportsGraphSelection:sports};
retireDeskTraceDestination(old,{sportsGraphSelection:sports},next,['initialEntityId']);
assert.equal(readDeskTraceLaunch(next).kind,'sports');
const normal={...old,initialEntityId:root};
retireDeskTraceDestination(old,{initialEntityId:root},normal,['initialEntityId']);
assert.equal(readDeskTraceLaunch(normal).kind,'none');
const focus={...old,returnTo:{windowId:'neural'}};
retireDeskTraceDestination(old,undefined,focus,['initialEntityId']);
assert.deepEqual(focus.returnTo,old.returnTo);
const stale={...old,sessionLaunch:{route:'alpha'},query:'New view'};
retireDeskTraceDestination(old,{sessionLaunch:stale.sessionLaunch,query:stale.query},stale,['initialEntityId']);
assert.equal(readDeskTraceLaunch(stale).kind,'none','an explicit launcher request never preserves a prior scoped selection');
