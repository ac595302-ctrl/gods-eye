import assert from 'node:assert/strict';
import {resolveUniversalHandoff} from '../src/platform/memory/server/universalHandoff';
import {resolveGraphHandoff} from '../src/platform/memory/server/graphHandoff';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stock-section-trace-'));
process.env.GODS_EYE_DATA_DIR=dir;
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(dir,'memory');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {AlcoMarketStore}=await import('../src/features/stock-desk/server/market/store');
const {retainMarketWorkspace,retainMarketReadEvidence}=await import('../src/features/stock-desk/server/market/workspaceMemory');
const {readStockEditionPin,stockTraceRequest}=await import('../src/shared/deskTrace');
const store=new IntelRuntimeStore(path.join(dir,'memory.sqlite')), market=new AlcoMarketStore(path.join(dir,'market.sqlite'));
try {
  const from=1690000000,to=1690200000,first=1690010000,last=1690096400,symbol='QXY';
  const window={symbol,resolution:'D' as const,from,to};
  const {drawnChartSource}=await import('../src/features/stock-desk/shared/marketSnapshotIdentity');
  const endpoint=`/chart?symbol=${symbol}&resolution=D&from=${from}&to=${to}`;
  const data={symbol,s:'ok',t:[first,last],o:[21,22],h:[21,22],l:[21,22],c:[21,22],currency:'USD',source:'Provider example',
    resolution:'D',requestedFrom:from,requestedTo:to};
  const receiptSource=await drawnChartSource(endpoint,data);
  const workspaceInput={title:'Market terminal · QXY',view:'terminal',symbols:['QXY','SPY'],snapshot:{
    focus:symbol,quote:{symbol,c:22,currency:'USD',source:'Provider example',sourceQuality:'delayed',marketTimestamp:last*1000},
    chart:{symbol,receiptSource,bars:'daily',requested:{from:new Date(from*1000).toISOString(),to:new Date(to*1000).toISOString()},
      observed:{from:new Date(first*1000).toISOString(),to:new Date(last*1000).toISOString(),count:2},
      last:{timestamp:new Date(last*1000).toISOString(),close:22}},
    headlines:[{title:'A retained headline',source:'Publisher',published:new Date(last*1000).toISOString()}],
  }};
  const workspace=retainMarketWorkspace(workspaceInput,store);
  const chart=retainMarketReadEvidence({endpoint,data},market,store);
  assert.equal(receiptSource,chart.sourceId);
  assert.notEqual(receiptSource,await drawnChartSource(endpoint,{...data,source:'Different provider'}));
  const pin=readStockEditionPin(workspace),chartPin=readStockEditionPin(chart);
  assert.ok(pin&&chartPin);
  const input=stockTraceRequest.parse({version:2,kind:'stock-section',purpose:'display',origin:'stock-desk',
    destination:'neural-map',stage:'prepare',focusSymbol:symbol,workspace:pin,chart:{edition:chartPin,window}});
  const prepared=store.inspectStockTrace(input);
  assert.ok(prepared.ok,JSON.stringify(prepared));
  if(!prepared.ok)throw Error('Fixture failed');
  const {projection}=prepared;
  const {memoryReadsFor}=await import('../src/platform/memory/server/sharedMemoryReads');
  const reads=memoryReadsFor(store);
  const worker=await reads.stockGraphSelection(input);
  assert.ok(worker.ok);
  assert.deepEqual({...projection,expiresAt:0},{...worker.projection,expiresAt:0});
  assert.equal(workspace.deskDisplay,true);
  const firstVerify={...input,stage:'verify',proofDigest:projection.proofDigest};
  assert.ok(store.inspectStockTrace(firstVerify).ok);
  const {scopedTraceResponse}=await import('../src/features/neural-map/ui/scopedDeskTraceProjection');
  assert.equal(scopedTraceResponse({kind:'stock',request:stockTraceRequest.parse(firstVerify)},worker).state,'ready');
  for(const view of ['strategies','screener','watchlist','dashboard']){
    const personal=retainMarketWorkspace({view,title:'My filter',symbols:['QXY'],snapshot:{watchlist:['QXY']}},store);
    assert.equal(personal.deskDisplay,false);
    const apps=(store.getWorldMemorySourceById(personal.sourceId)?.metadata.policyEnvelope as any).allowedApplications;
    assert.deepEqual(apps,['stock-desk']);
    assert.ok(!store.inspectStockTrace({...input,workspace:readStockEditionPin(personal),chart:undefined}).ok);
  }
  assert.equal(projection.nodes.length,4);
  assert.equal(projection.edges.length,3);
  // A checked Desk view is a local display. Reopening the same ID in Files
  // must not turn that display into a Report/Intel/Sheet grant.
  const assertDeskAudience=(objectId:string,expectedRevision:number)=>{
    const records=[{objectId,expectedRevision}];
    for(const [destination,consumer] of [['report-studio','report'],['report-studio','sheet'],['intel-search','intel-search']]){
      const selection=resolveGraphHandoff(store,{version:2,stage:'prepare',purpose:'display',scope:'investigative',
        origin:'neural-map',destination,consumer,records,relations:[]});
      assert.ok(!selection.ok && selection.status===403,'No generic graph grant for '+consumer);
    }
    for(const destination of ['report-studio','intel-search','world-map']){
      const result=resolveUniversalHandoff(store,{version:1,origin:'files',
        intent:destination==='world-map'?'open':'send',destination,records});
      assert.ok(result.ok===false && result.status===403,'Files must preserve the Desk audience for '+destination);
      assert.doesNotMatch(JSON.stringify(result),/Visitor at Host|Fixture park|First downs|Host scores|QXY|Provider example|A retained headline/);
    }
  };

  assertDeskAudience(pin.snapshotId,pin.snapshotRevision);
  assertDeskAudience(chartPin.snapshotId,chartPin.snapshotRevision);

  assert.ok(projection.edges.every(edge=>edge.metadata?.direction==='directed'&&edge.metadata?.basis==='explicit_snapshot_membership'));
  assert.equal(projection.provenance.exportPolicy,'restricted');
  assert.equal(projection.provenance.evidence.state,'series');
  if(projection.provenance.evidence.state==='series')assert.deepEqual(projection.provenance.evidence.points,[{time:first,value:21},{time:last,value:22}]);
  assert.equal(projection.provenance.additionalEvidence?.[0].state,'metrics');
  assert.equal(projection.provenance.additionalEvidence?.[1].state,'timeline');
  // The synthetic captures above affected this symbol's canonical revision.
  assert.ok(!store.inspectStockTrace(firstVerify).ok);
  const updated=store.inspectStockTrace(input);
  assert.ok(updated.ok);
  const verification={...input,stage:'verify',proofDigest:updated.projection.proofDigest};
  assert.ok(store.inspectStockTrace(verification).ok);
  assert.ok(!store.inspectStockTrace({...input,focusSymbol:'SPY'}).ok);
  assert.ok(!store.inspectStockTrace({...input,chart:{edition:chartPin,window:{...window,from:from-10}}}).ok);
  assert.ok(!store.inspectStockTrace({...verification,proofDigest:'0'.repeat(64)}).ok);
  assert.ok(!store.inspectStockTrace({...input,destination:'world-map'}).ok);
  const db=(store as any).db;
  const edge=projection.edges[0].id;
  db.prepare("UPDATE intel_world_memory_relations SET direction='symmetric',revision=revision+1 WHERE id=?").run(edge);
  assert.ok(!store.inspectStockTrace(verification).ok);
  db.prepare("UPDATE intel_world_memory_relations SET direction='directed',revision=revision+1 WHERE id=?").run(edge);
  const fresh=store.inspectStockTrace(input);assert.ok(fresh.ok);
  {
    // A disputed membership is not a live assertion for an exact transfer.
    db.prepare("UPDATE intel_world_memory_relations SET epistemic_status='disputed',revision=revision+1 WHERE id=?").run(edge);
    assert.equal(store.inspectStockTrace(input).ok,false);
    db.prepare("UPDATE intel_world_memory_relations SET epistemic_status=?,revision=revision+1 WHERE id=?")
      .run(projection.edges[0].metadata?.epistemicStatus,edge);
  }
  const oldSource=store.getWorldMemorySourceById(workspace.sourceId)!;
  const meta=oldSource.metadata as any;
  meta.policyEnvelope.allowedApplications=['stock-desk'];
  db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(JSON.stringify(meta),workspace.sourceId);
  const denied=store.inspectStockTrace(input);assert.deepEqual(denied,{ok:false,reason:'access'});
  meta.policyEnvelope.allowedApplications=['stock-desk','neural-map'];
  db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(JSON.stringify(meta),workspace.sourceId);
  store.deleteWorldMemorySource(chart.sourceId);
  assert.ok(!store.inspectStockTrace(input).ok);
  store.restoreWorldMemorySource(chart.sourceId);
  assert.ok(!store.inspectStockTrace(input).ok,'Restored source generation cannot replay old chart');
  {
    const name='ZZQ', end=to+100000, third=last+86400;
    const series=(middle:number)=>retainMarketReadEvidence({
      endpoint:'/chart?symbol='+name+'&resolution=D&from='+from+'&to='+end,
      data:{symbol:name,s:'ok',t:[first,last,third],o:[21,middle,22],h:[21,middle,22],l:[21,middle,22],
        c:[21,middle,22],currency:'USD',source:'Provider example',resolution:'D',requestedFrom:from,requestedTo:end}},
      market,store);
    const a=series(30),aPin=readStockEditionPin(a)!;
    const witness=retainMarketWorkspace({title:'Market terminal · '+name,view:'terminal',symbols:[name],snapshot:{
      focus:name,chart:{symbol:name,bars:'daily',source:'Provider example',edition:aPin,
        requested:{from:new Date(from*1000).toISOString(),to:new Date(end*1000).toISOString()},
        observed:{from:new Date(first*1000).toISOString(),to:new Date(third*1000).toISOString(),count:3},
        last:{timestamp:new Date(third*1000).toISOString(),close:22}}}},store);
    const w=readStockEditionPin(witness)!;
    const requestFor=(edition:typeof aPin)=>({...input,workspace:w,focusSymbol:name,
      chart:{edition,window:{symbol:name,resolution:'D',from,to:end}}});
    assert.ok(store.inspectStockTrace(requestFor(aPin)).ok,'the recorded edition is admitted');
    const b=series(99),bPin=readStockEditionPin(b)!;
    assert.notEqual(aPin.sourceId,bPin.sourceId);
    assert.ok(store.inspectStockTrace({...input,focusSymbol:name,workspace:bPin,chart:undefined}).ok,
      'ensure the correction is current, before testing association');
    assert.equal(store.inspectStockTrace(requestFor(bPin)).ok,false,
      'a correction to only the middle bar is not the retained workspace series');
  }
} finally {
  const {memoryReadsFor}=await import('../src/platform/memory/server/sharedMemoryReads');
  await memoryReadsFor(store).close();market.close();store.close();fs.rmSync(dir,{recursive:true,force:true});}
