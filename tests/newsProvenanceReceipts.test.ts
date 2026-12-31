import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'news-provenance-receipts-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');
const store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
try{
 for(let index=0;index<40;index++){
  const receipt=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-receipt-qualification',url:`https://example.com/receipt-fixture/${index}`,title:`Climate briefing fixture ${index}`,summary:'Climate developments in a synthetic publication.',content:'Synthetic evidence only.',publisher:'Fixture Receipt Publisher',topic:'WORLD'});
  store.reviewCanonicalNewsProjection(receipt.projection.id,{decision:'approve',actor:'fixture-operator'});
  store.promoteCanonicalNewsProjection(receipt.projection.id,{actor:'fixture-operator'});
 }
 const records=store.listWorldMemoryObjects({limit:200}).objects;
 const publishers=records.filter(record=>record.kind==='source');assert.equal(publishers.length,1);const publisher=publishers[0];
 assert.equal(store.getWorldMemoryObject(publisher.id)?.sourceCount,40,'A shared publisher keeps every distinct retained publication receipt, not only the latest metadata pointer');
 const first=store.listWorldMemoryObjects({objectIds:[publisher.id],provenance:{app:'global-feed',query:'Climate briefing fixture 0'}}).objects;
 assert.deepEqual(first.map(record=>record.id),[publisher.id],'A shared node is visible from an older receipt even after its latest metadata points to a newer source');
 assert.equal(store.listWorldMemoryObjects({objectIds:[publisher.id],provenance:{app:'global-feed',query:'Definitely not a retained fixture title'}}).objects.length,0);
 console.log('Forty distinct News receipts retain a shared publisher with exact source counts and old-receipt provenance; nonmatching scope stays empty. Synthetic fixture only, not a live-store benchmark.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
