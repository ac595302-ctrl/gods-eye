import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {AlcoMarketStore} from '../src/features/stock-desk/server/market/store';
import {inferAlcoMic} from '../src/features/stock-desk/ui/lib/canonicalMarket';
import {entityIdentityConflict} from '../src/platform/memory/server/identity/entityIdentity';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ge-instrument-identity-')),store=new AlcoMarketStore(path.join(root,'market.sqlite'));
try{
 const base={symbol:'ABC',mic:'XXXX',assetClass:'equity' as const,currency:'USD',name:'Same Display Name'};
 const a=store.upsertInstrument({...base,identifiers:{providerNamespace:'provider-a'}}),b=store.upsertInstrument({...base,identifiers:{providerNamespace:'provider-b'}});
 assert.notEqual(a.id,b.id,'unresolved MIC is not identity across providers');assert.notEqual(a.canonicalKey,b.canonicalKey);
 assert.equal(store.upsertInstrument({...base,name:'Updated name',identifiers:{providerNamespace:'provider-a'}}).id,a.id,'names do not change typed provider identity');
 assert.notEqual(store.upsertInstrument({...base,assetClass:'etf',identifiers:{providerNamespace:'provider-a'}}).id,a.id,'asset classes remain distinct');
 const listing=store.upsertInstrument({...base,mic:'XNYS',identifiers:{providerNamespace:'provider-a'}});
 assert.equal(store.upsertInstrument({...base,mic:'XNYS',identifiers:{providerNamespace:'provider-b'}}).id,listing.id,'explicit listing identity can span providers');
 assert.equal(inferAlcoMic('FAKE','ABC'),'XXXX');assert.equal(inferAlcoMic('NYSE','ABC'),'XNYS');
 assert.match(entityIdentityConflict({kind:'entity',subtype:'market_instrument',displayLabel:'Northwind',identifiers:{symbol:'NWND'}},{kind:'entity',subtype:'organization',displayLabel:'Northwind',identifiers:{providerIssuerSymbol:'stock-desk:NWND'}})||'',/classifications differ/i,'issuer and instrument cannot merge by label or ticker');
 // Reviewed listing identity: two providers' unresolved symbols join only through a recorded, reversible review.
 const pa=store.upsertInstrument({symbol:'QRS',mic:'XXXX',assetClass:'equity',currency:'USD',name:'QRS Corp',identifiers:{providerNamespace:'provider-a'}});
 const pb=store.upsertInstrument({symbol:'QRS',mic:'XXXX',assetClass:'equity',currency:'USD',name:'QRS Corporation',identifiers:{providerNamespace:'provider-b'}});
 assert.notEqual(store.resolveInstrument(pa.id).instrument.id,store.resolveInstrument(pb.id).instrument.id,'unreviewed provider symbols stay apart');
 const ra=store.reviewInstrumentListing({instrumentId:pa.id,mic:'XNAS',reason:'Provider A documents QRS as the Nasdaq listing.'});
 const rb=store.reviewInstrumentListing({instrumentId:pb.id,mic:'XNAS',reason:'Provider B documents QRS as the Nasdaq listing.'});
 assert.equal(ra.listing.id,rb.listing.id,'both reviews name one listing');
 assert.equal(store.resolveInstrument(pa.id).instrument.id,store.resolveInstrument(pb.id).instrument.id,'reviewed symbols resolve to one listing');
 assert.equal(store.resolveInstrument(pa.id).instrument.mic,'XNAS');
 assert.throws(()=>store.reviewInstrumentListing({instrumentId:ra.listing.id,mic:'XNYS',reason:'x'}),/already names its listing/,'a resolved listing is not re-reviewed');
 assert.throws(()=>store.reviewInstrumentListing({instrumentId:pa.id,mic:'XXXX',reason:'x'}),/exact listing MIC/);
 // Correction: reversal restores the separate identity; the history is kept.
 const reversed=store.reverseInstrumentListingReview(rb.reviewId,'Provider B symbol is a different share class.');
 assert.equal(reversed.resolved,false);assert.equal(reversed.instrument.id,pb.id);
 assert.throws(()=>store.reverseInstrumentListingReview(rb.reviewId,'again'),/already reversed/);
 // A reject decision records that this symbol is not that listing and resolves nothing.
 const rejected=store.reviewInstrumentListing({instrumentId:pb.id,mic:'XNAS',decision:'reject',reason:'Different share class.'});
 assert.equal(store.resolveInstrument(pb.id).resolved,false);assert.equal(store.resolveInstrument(pb.id).decision,'reject');
 assert.deepEqual(store.listInstrumentListingReviews(pb.id).map(row=>[row.decision,row.reversedReason]),[['resolve','Provider B symbol is a different share class.'],['reject',null]]);
 assert.ok(rejected.reviewId);
 console.log('Instrument namespace/type/listing identity stays distinct from supported issuer context; reviewed listings join provider symbols reversibly.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
