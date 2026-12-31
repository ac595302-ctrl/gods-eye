import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const root=mkdtempSync(path.join(os.tmpdir(),'quote-history-scale-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {AlcoMarketStore}=await import('../src/features/stock-desk/server/market/store');
const {retainMarketReadEvidence}=await import('../src/features/stock-desk/server/market/workspaceMemory');
const memory=new IntelRuntimeStore(path.join(root,'intel.sqlite')), market=new AlcoMarketStore(path.join(root,'quotes.sqlite'));
try {
  const db=(memory as any).db;
  const count=process.env.QUALIFY_LONG_MARKET==='yes'?2001:81;
  const start=performance.now();
  let id='',instrument='',live='',time=0;
  for (let n=0;n<count;n++) {
    const at=performance.now();
    const item=retainMarketReadEvidence({endpoint:'/alco/market/quote?symbol=GHOST',data:{symbol:'GHOST',c:n+10,marketTimestamp:1753000000000+n*60000}},market,memory);
    time+=performance.now()-at;
    if(n===0){id=item.snapshotId;instrument=item.instruments[0].objectId;}
    assert.equal(item.current,true);
    assert.equal(item.snapshotId,id);
    assert.equal(item.instruments[0].objectId,instrument);
    live=item.sourceId;
    if(n===0||n%20===0){
      if(n<100||n%200===0)console.log('editions',n+1,'mean of last',n?20:1,'writes ms',Number((time/(n?20:1)).toFixed(2)));
      time=0;
    }
  }
  const get=(sql:string,...args:string[])=>db.prepare(sql).get(...args).n;
  assert.equal(get('select count(*) n from intel_world_memory_relations where source_object_id=? and deleted_at is null',id),1);
  assert.equal(get('select count(*) n from intel_world_memory_object_sources where object_id=?',id),count);
  assert.equal(memory.getWorldMemoryObject(id)!.metadata.marketHeadSourceId,live);
  const link=db.prepare('select id from intel_world_memory_relations where source_object_id=? and deleted_at is null').get(id).id;
  for (const target of [id,instrument,link])
    assert.equal(get("select count(*) n from intel_world_memory_confidence_contributions where target_id=? and contribution_type='source_support' and is_active=1",target),1);
  const first=db.prepare('select source_id from intel_world_memory_object_sources where object_id=? order by rowid limit 1').get(id).source_id;
  const historical=memory.readMemoryRecord({id,sourceId:first});
  assert.equal(historical?.selectedSource,first);
  assert.equal(historical?.selectedSourceRecord?.id,first);
  const last=memory.readMemoryRecord({id});
  assert.equal(last?.selectedSource,live);
  console.log('first to last ms',Math.round(performance.now()-start));
} finally { memory.close();market.close();rmSync(root,{recursive:true,force:true}); }
