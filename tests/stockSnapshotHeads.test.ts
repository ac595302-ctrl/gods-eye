import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'market-heads-'));
process.env.GODS_EYE_DATA_DIR=dir;
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(dir,'memory');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {AlcoMarketStore}=await import('../src/features/stock-desk/server/market/store');
const {retainMarketReadEvidence:save,retainMarketWorkspace:workspace,readCanonicalMarketPacket:read}=await import('../src/features/stock-desk/server/market/workspaceMemory');
const open=()=>new IntelRuntimeStore(path.join(dir,'db.sqlite'));
let store=open();
const market=new AlcoMarketStore(path.join(dir,'market.sqlite'));
const q=(c:number,minute:number)=>({symbol:'FQX',c,sourceQuality:'delayed',marketTimestamp:1760000000000+minute*60000});
const price=(c:number,minute:number)=>save({endpoint:'/alco/market/quote?symbol=FQX',data:q(c,minute)},market,store);
try {
  const a=price(100,1),b=price(105,2),late=price(99,0);
  const head=()=>store.getWorldMemoryObject(a.snapshotId)!;
  assert.equal(a.snapshotId,b.snapshotId);
  assert.equal(late.current,false);
  assert.match(head().description,/FQX 105\.00 · delayed/);
  assert.equal(head().metadata.marketHeadSourceId,b.sourceId);
  assert.equal((head().metadata.marketSnapshot as any).data.c,105);
  assert.equal(price(100,1).current,false);
  assert.equal(store.readMemoryRecord({id:a.snapshotId})?.selectedSource,b.sourceId);
  store.deleteWorldMemorySource(b.sourceId);
  assert.equal(head().metadata.marketHeadSourceId,a.sourceId);
  assert.match(head().description,/FQX 100\.00/);
  assert.throws(()=>price(105,2),/withdrawn/);
  store.close();store=open();
  assert.equal((head().metadata.marketSnapshot as any).data.c,100);
  store.restoreWorldMemorySource(b.sourceId);
  assert.equal(head().metadata.marketHeadSourceId,b.sourceId);
  assert.match(head().description,/FQX 105\.00/);
  store.deleteWorldMemorySource(b.sourceId,{hard:true});
  assert.equal(head().metadata.marketHeadSourceId,a.sourceId);
  const legacy=store.readMemoryRecord({id:a.snapshotId,sourceId:a.sourceId});
  assert.equal(legacy?.selectedSource,a.sourceId);
  assert.equal(store.readMemoryRecord({id:a.snapshotId,sourceId:b.sourceId}),null);
  assert.throws(()=>read(b.sourceId.slice('market-source:'.length),market,store),/withdrawn/);
  const symbols=Array.from({length:32},(_,i)=>'QQ'+(10+i));
  const board=Object.fromEntries(symbols.map((symbol,i)=>[symbol,{...q(100+i,i),symbol}]));
  const packet={endpoint:'/alco/market/quotes?symbols='+symbols.join(','),data:board};
  const start=performance.now(),all=save(packet,market,store),first=performance.now()-start;
  assert.equal(all.instruments.length,32);
  assert.equal((store.getWorldMemoryObject(all.snapshotId)!.metadata.marketView as any).observationCount,32);
  const t=performance.now(),repeat=save(packet,market,store),next=performance.now()-t;
  assert.equal(repeat.snapshotId,all.snapshotId);
  assert.equal(repeat.snapshotRevision,all.snapshotRevision);
  assert.deepEqual(repeat.instruments,all.instruments);
  const db=(store as any).db;
  const confidencePair=(ed:number)=>save({endpoint:'/alco/market/quote?symbol=PYR',data:{...q(ed,ed),symbol:'PYR'}},market,store);
  const kept=confidencePair(2),gone=confidencePair(3);
  const membership=db.prepare('SELECT id FROM intel_world_memory_relations WHERE source_object_id=?').get(kept.snapshotId).id;
  store.deleteWorldMemorySource(gone.sourceId,{hard:true});
  const proof=(db:any)=>{
    for(const id of [kept.snapshotId,kept.instruments[0].objectId,membership]){
      const rows=db.prepare("select source_id from intel_world_memory_confidence_contributions where target_id=? and contribution_type='source_support' and is_active=1").all(id);
      assert.deepEqual(rows,[{source_id:kept.sourceId}]);
    }
  };
  proof(db);
  const restarted=open();
  try {proof((restarted as any).db);} finally {restarted.close();}
  const newer=confidencePair(4);
  store.deleteWorldMemoryRelation(membership);
  assert.throws(()=>confidencePair(2),/membership/);
  store.deleteWorldMemorySource(newer.sourceId);
  store.restoreWorldMemorySource(newer.sourceId);
  assert.equal(db.prepare("select count(*) as n from intel_world_memory_confidence_contributions where target_type='relation' and target_id=? and is_active=1").get(membership).n,0);
  assert.equal(db.prepare('select deleted_reason from intel_world_memory_relations where id=?').get(membership).deleted_reason,'operator_archived');
  assert.equal(db.prepare('select count(*) as n from intel_world_memory_relations where source_object_id=? and deleted_at is null').get(all.snapshotId).n,32);
  delete board.QQ23;
  const partial=save(packet,market,store);
  assert.equal(partial.snapshotId,all.snapshotId);
  assert.equal(partial.instruments.length,31);
  assert.deepEqual(partial.coverage.missing,['QQ23']);
  assert.throws(()=>save({...packet,data:{}},market,store),/No reported/);
  console.log({members:32,firstMs:first,replayMs:next});
  const view={view:'watchlist',title:'Saved selection',symbols:['FQX'],snapshot:{sample:1}};
  const visit=(n:number)=>({requestToken:(base+n)+'-example'});
  const base=Date.now()-10000;
  for(const snapshot of [{operatorDrawings:[]},{chart:{operatorDrawings:['notes']}},{items:[{privatePositions:true}]}])
    assert.throws(()=>workspace({...view,snapshot},store,visit(1)),/kept separately/);
  const one=workspace(view,store,visit(1)), again=workspace(view,store,visit(2));
  assert.equal(one.sourceId,again.sourceId);
  const two=workspace({...view,symbols:[],snapshot:{sample:2}},store,visit(3));
  assert.equal(one.snapshotId,two.snapshotId);
  assert.deepEqual(store.getWorldMemoryObject(two.snapshotId)?.metadata.symbols,[]);
  assert.throws(()=>workspace(view,store,visit(2)),/stale/);
  const three=workspace(view,store,visit(4));
  assert.equal(three.snapshotId,one.snapshotId);
  assert.equal(store.getWorldMemoryObject(one.snapshotId)?.metadata.marketHeadSourceId,three.sourceId);
  assert.notEqual(three.sourceId,one.sourceId);
  const bars={o:[21,22],l:[20,21],h:[23,24],c:[21,22],t:[1690000000,1690086400],s:'ok'};
  for(const invalid of [{s:'no_data'}, {symbol:'OTHER'}, {t:[1,1]}, {requestedFrom:1}, {l:[30,21]}, {omittedBySource:1}, {operatorDrawings:[]}, {results:[{symbol:'FAKE'}]}]) {
    assert.throws(()=>save({endpoint:'/chart?symbol=QXY&range=1Y',data:{...bars,...invalid}},market,store),/complete price history/);
  }
  assert.throws(()=>save({endpoint:'/chart?symbol=QXY&from=100&to=200',data:bars},market,store),/complete price history/);
  const chart=(range:string)=>save({endpoint:'/chart?symbol=QXY&range='+range,data:bars},market,store);
  const x=chart('1Y'),y=chart('5Y');
  assert.notEqual(x.sourceId,y.sourceId);
  assert.notEqual(x.snapshotId,y.snapshotId);
  assert.equal((read(y.sourceId.slice(14),market,store).provenance as any).endpoint,'/chart?symbol=QXY&range=5Y');
  const shifted = (from: number) => save({ endpoint: '/chart?symbol=QXY&resolution=D&from=' + from + '&to=' + (from + 110000), data: bars }, market, store);
  const earlier = shifted(1689999990), later = shifted(1689999980);
  assert.notEqual(earlier.sourceId, later.sourceId, 'equal-duration historical windows retain their exact request dates');
  assert.notEqual(earlier.snapshotId, later.snapshotId);
  const id = earlier.sourceId.slice('market-source:'.length);
  const original = market.getPacket(id);
  const message = { id, payload: original.payload, provenance: original.provenance };
  const conflict = (error: any) => error.statusCode === 409;
  assert.equal(market.createProviderPacket(message).created, false);
  assert.throws(() => market.createProviderPacket({ ...message, payload: { ...bars, c: [21, 23] } }), conflict);
  assert.throws(() => market.createProviderPacket({ ...message, provenance: { ...original.provenance,
    endpoint: '/chart?symbol=DEF&resolution=D&from=1689999990&to=1690109990' } }), conflict);
  assert.throws(() => market.createPacket({ ...message, kind: original.kind }), (error: any) => error.statusCode === 400);
  const marketDb = (market as any).db;
  const update = marketDb.prepare('UPDATE alco_market_packets SET payload_json=?, provenance_json=? WHERE id=?');
  const substitute = (payload: unknown, provenance: unknown) => update.run(JSON.stringify(payload), JSON.stringify(provenance), id);
  const fresh = new IntelRuntimeStore(path.join(dir, 'fresh.sqlite'));
  try {
    for (const [payload, provenance] of [
      [{ ...bars, c: [21, 23] }, original.provenance],
      [bars, { ...original.provenance, endpoint: '/chart?symbol=DEF&resolution=D&from=1689999990&to=1690109990' }],
      [bars, { ...original.provenance, headScope: '/chart?symbol=DEF' }],
      [bars, market.getPacket(later.sourceId.slice('market-source:'.length)).provenance],
    ]) {
      substitute(payload, provenance);
      assert.throws(() => shifted(1689999990), conflict, 'reuse validates the stored response, including its scope');
      assert.throws(() => read(id, market, fresh), conflict, 'conflicting bytes never migrate');
      assert.equal(fresh.marketSource(earlier.sourceId), null);
      assert.deepEqual(read(id, market, store), original, 'an existing canonical copy is independent of the compatibility row');
    }
    substitute(original.payload, original.provenance);
    assert.equal(shifted(1689999990).sourceId, earlier.sourceId);

    // An original, pre-scoped receipt has neither a headScope nor the ID
    // in its content hash. Recreate those bytes independently of the writer.
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const payload = { c: 13, symbol: 'LEG' };
    const kind = 'stock-desk-source-response', schemaVersion = 'alco-market/v1';
    const oldId = 'alco_source_' + digest({ endpoint: '/alco/market/quote', symbols: ['LEG'], payload });
    const hash = digest({ instrumentId: null, kind, payload, schemaVersion, sourceObservationIds: [] });
    const provenance = { basis: 'application_provider_response', endpoint: '/alco/market/quote?symbol=LEG' };
    marketDb.prepare(`INSERT INTO alco_market_packets(id,kind,revision,schema_version,content_hash,
      source_observation_ids_json,source_quality_breakdown_json,provenance_json,payload_json,created_at)
      VALUES(?,?,1,?,?,'[]','{}',?,?,?)`).run(oldId,kind,schemaVersion,hash,JSON.stringify(provenance),JSON.stringify(payload),original.createdAt);
    const unavailable = Object.assign(Object.create(fresh), { retainStructuredMemoryPayload() { throw Error('Storage refused'); } });
    assert.throws(() => read(oldId, market, unavailable), /Storage refused/);
    assert.equal(fresh.marketSource('market-source:' + oldId), null, 'a failed migration leaves no provider admission');
    const legacyPacket = read(oldId, market, fresh);
    assert.deepEqual(legacyPacket.payload, payload);
    assert.equal(fresh.marketSource('market-source:' + oldId)?.metadata.compatibilityMigration, true);
    assert.deepEqual(read(oldId, market, fresh), legacyPacket);
    assert.notEqual(save({ endpoint: provenance.endpoint, data: payload }, market, fresh).sourceId, 'market-source:' + oldId);
  } finally { fresh.close(); }
  const daily=(retrievedAt:string)=>save({endpoint:'/chart?symbol=QXY&resolution=D&from=1689920000&to=1690010000',
    data:{...bars,t:[1689946200],o:[21],l:[20],h:[23],c:[21],retrievedAt}},market,store);
  const beforeClose=daily('2023-07-21T19:59:00Z'), settled=daily('2023-07-21T20:01:00Z');
  assert.notEqual(beforeClose.sourceId,settled.sourceId,'unchanged last sale must not masquerade as final');
  assert.equal(daily('2023-07-21T20:05:00Z').sourceId,settled.sourceId);
  assert.equal((read(settled.sourceId.slice(14),market,store).payload as any).retrievedAt,'2023-07-21T20:01:00Z');
  const many=(receivedAt:number)=>save({endpoint:'/news',data:[{big:'a'.repeat(300000),receivedAt}]},market,store);
  const big=many(4);
  assert.equal(many(5).sourceId,big.sourceId);
  assert.equal((read(big.sourceId.slice(14),market,store).payload as any)[0].receivedAt,4);
  const firstSymbol=store.getWorldMemoryObject(one.snapshotId)!;
  const edge=db.prepare('SELECT id FROM intel_world_memory_relations WHERE source_object_id=? LIMIT 1').get(firstSymbol.id);
  db.prepare("UPDATE intel_world_memory_relations SET status='rejected' WHERE id=?").run(edge.id);
  assert.throws(()=>workspace({...view,snapshot:{sample:3}},store,visit(5)),/removed or rejected/);
  assert.equal(db.prepare('SELECT status FROM intel_world_memory_relations WHERE id=?').get(edge.id).status,'rejected');
  const failed=Object.assign(Object.create(store),{retainStructuredMemoryPayload(){throw Error('Storage refused');}});
  const before=store.getWorldMemoryGraphRevision();
  assert.throws(()=>save({endpoint:'/alco/market/quote?symbol=XYZ',data:{symbol:'XYZ',c:90}},market,failed),/Storage refused/);
  assert.equal(store.getWorldMemoryGraphRevision(),before);
  assert.throws(()=>save({endpoint:'/chart?symbol=XYZ',data:{s:'fallback',...{c:[50]}}},market,store),/No provider/);
  console.log('Synthetic market scope, rollback, replay, version selection, deletion, restoration and large data passed');
} finally {store.close();market.close();fs.rmSync(dir,{recursive:true,force:true});}
