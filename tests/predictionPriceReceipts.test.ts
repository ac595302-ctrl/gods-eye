import {matchesPricePreview,priceHistory} from '../src/shared/priceHistory';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {isTradingDay,onOrBeforeTradingDay} from '../src/features/stock-desk/shared/marketCalendar';
import {sessionDay,sessionClose} from '../src/features/stock-desk/shared/chartIndicators';
import type {HistoryPacket} from '../src/features/stock-desk/shared/candleEvidence';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';
import type {ListingDecisions} from '../src/features/predictions/server/predictionEngine';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-price-receipts-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {PredictionPriceReceipts}=await import('../src/features/predictions/server/priceHistoryRecord');
const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const {runPrediction}=await import('../src/features/predictions/server/predictionEngine');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const symbol='FIX',currency='USD',level=.0000123456,signal=new AbortController().signal,DAY=86400000;
const listing:ListingDecisions=()=>({status:'reviewed',reviewId:'fixture-review',listingInstrumentId:'fixture-listing',mic:'XNAS',currency});
let now=Date.parse('2026-12-18T22:00:00Z'),calls=0;
let override:Partial<HistoryPacket>={};
const makeTimes=(end:string)=>{
 const times:number[]=[];
 for(let at=Date.parse(end+'T14:30:00Z')-365*DAY;at<=Date.parse(end+'T14:30:00Z');at+=DAY)
  if(isTradingDay(new Date(at).toISOString().slice(0,10)))times.push(at/1000);
 return times;
};
let times=makeTimes('2026-12-18');
let close=times.map((_,i)=>.0000111111+i/1e10);
const receipts=new PredictionPriceReceipts(async req=>{
 calls++;
 return {s:'ok',symbol:req.symbol,providerSymbol:req.symbol,providerInterval:'1d',currency,source:'Fixture daily',resolution:'D',exchange:'NMS',
  exchangeTimezone:'America/New_York',instrumentType:'EQUITY',requestedFrom:req.from,requestedTo:req.to,
  retrievedAt:new Date(now).toISOString(),t:times,o:close,h:times.map(()=>.0001),l:times.map(()=>.000001),c:close,...override};
},()=>now);
try{
 const first=await receipts.preview({symbol,currency},signal);
 assert.equal(first.closes.at(-1),close.at(-1));
 assert.equal(matchesPricePreview(first,symbol,currency,now),true);
 for(const change of [{currency:'AUD'}, {symbol:'CHANGED'}, {edition:'no'}, {zone:'UTC'}, {mic:'UNKNOWN'}, {to:first.times[0]}, {retrievedAt:''}, {expiresAt:now+300001}, {expiresAt:now}, {closes:close.slice(1)}, {times:[first.times[1],...first.times.slice(1)]}, {times:first.times.slice(0,-1),closes:first.closes.slice(0,-1)}])
  assert.equal(matchesPricePreview({...first,...change},symbol,currency,now),false);
 for(const change of [{times:times.slice(1)}, {times:[...times].reverse()}, {times:times.filter((_,i)=>i!==43),closes:close.slice(1)}, {times:[Infinity,...times.slice(1)]}, {closes:[...close,110]}, {level:Infinity}])
  assert.equal(priceHistory({...first,level,horizon:'2026-12-31',...change}),null);
 const selected={symbol,currency,level,horizon:'2026-12-31',edition:first.edition};
 for(const change of [{level:0},{currency:'CAD'},{symbol:'ELSE'},{horizon:'2026-02-29'},{edition:'0'.repeat(64)},{source:'forged'},{times,closes:close}])
  assert.throws(()=>receipts.keep(store,{...selected,...change},listing));
 assert.throws(()=>receipts.keep(store,selected,()=>({status:'unreviewed',reviewIds:[]})),/review/i);
 const accepted=receipts.keep(store,selected,listing);
 assert.equal(accepted.receipt.edition,selected.edition);
 assert.equal(accepted.receipt.recordId,accepted.recordId);
 assert.equal(accepted.receipt.mic,'XNAS');
 const forgedId='wm_app_data_predictions_price-history-'+'f'.repeat(64);
 const forged=createWorldMemoryIngressEnvelope({id:forgedId,sourceApp:'predictions',sourceKind:'app_data',
  scopeKey:'predictions:price-history-'+'f'.repeat(64),title:'Forged price calculation',text:'{}',
  sensitivity:'internal',metadata:{type:'price_history',recordType:'calculation_receipt',predictionPriceOwnerVersion:1}});
 assert.throws(()=>store.ingestWorldMemoryEnvelopeV2(forged),/price history owner/);
 assert.throws(()=>store.retainLibraryCapture(forged),/price history owner/);
 assert.equal(store.getWorldMemorySourceById(forgedId),null);
 assert.ok(accepted.text.includes(String(level)));
 assert.ok(accepted.text.includes(String(close.at(-1))));
 assert.equal(calls,1,'commit does not ask the provider again');
 const holiday=receipts.keep(store,{...selected,horizon:'2026-12-25'},listing);
 assert.equal(holiday.measured.tradingDays,4);
 assert.equal(holiday.measured.finalSession,'2026-12-24');
 assert.ok(!holiday.text.includes('holidays not removed'));
 const oldWeekday=Date.prototype.getUTCDay;
 let reads=0;
 try{
  Date.prototype.getUTCDay=function(){if(++reads>5000)throw Error('calendar-loop-budget-exceeded');return oldWeekday.call(this);};
  assert.throws(()=>receipts.keep(store,{...selected,horizon:'9999-12-31'},listing),/settle date|horizon|supported/i);
 }finally{Date.prototype.getUTCDay=oldWeekday;}
 override={c:close.map((n,i)=>i===5?n+1e-10:n)};
 assert.notEqual((await receipts.preview({symbol,currency},signal)).edition,first.edition);
 for(override of [{symbol:'ELSE'},{providerSymbol:'DIFFERENT'},{providerSymbol:undefined},{providerInterval:'1wk'},{providerInterval:undefined},{currency:undefined},{currency:'CAD'},{requestedFrom:0},{resolution:'W'},
  {exchangeTimezone:'Asia/Tokyo'},{exchange:undefined},{instrumentType:'CRYPTOCURRENCY'},{s:'fallback'},
  {retrievedAt:new Date(now-3_600_000).toISOString()},{omittedBySource:1},
  {t:times.map((value,i)=>i===10?times[9]:value)}]){
  await assert.rejects(receipts.preview({symbol,currency},signal));
 }
 now+=301000;
 assert.throws(()=>receipts.keep(store,selected,listing),/Refresh/);

 // A preview retrieved moments before the closing auction must expire
 // even if its nominal five-minute window would otherwise be open.
 override={};now=Date.parse('2026-12-18T20:59:30Z');
 times=makeTimes('2026-12-17');close=times.map((_,i)=>.0000111111+i/1e10);
 const auction=await receipts.preview({symbol,currency},signal);
 assert.equal(auction.expiresAt,Date.parse('2026-12-18T21:00:00Z'));
 assert.equal(matchesPricePreview(auction,symbol,currency,now),true);
 now=auction.expiresAt;
 assert.equal(matchesPricePreview(auction,symbol,currency,now),false);
 assert.throws(()=>receipts.keep(store,{...selected,edition:auction.edition},listing),/Refresh/);

 // Use the actual current test clock for pack membership, independent of the date
 // the holiday arithmetic above was tested against.
 override={};now=Date.now();
 const today=sessionDay(now/1000);
 const last=onOrBeforeTradingDay(sessionClose(now/1000,symbol)*1000<=now?today:
  new Date(Date.parse(today)-DAY).toISOString().slice(0,10));
 times=makeTimes(last);close=times.map((_,i)=>.0000111111+i/1e10);
 const preview=await receipts.preview({symbol,currency},signal);
 const horizon=new Date(now+20*DAY).toISOString().slice(0,10);
 const kept=receipts.keep(store,{symbol,currency,level,horizon,edition:preview.edition},listing);
 // Independent listing authority can identify a symbol, never its provider-only evidence.
 const deskReceipt=store.ingestWorldMemoryPacket({id:'private-stock-fixture',sourceApp:'stock-desk',sourceKind:'market_context',
  title:'DESK ONLY FIX',scopeKey:'stock-desk',text:'DESK ONLY FIX',sensitivity:'internal',
  policy:{retention:'indefinite',allowedApplications:['stock-desk'],exportPolicy:'restricted',modelProcessing:'allowed',piiClassification:'none'}} as any,
  {materializeCanonical:false}).source;
 const subject=store.upsertWorldMemoryObject({canonicalKey:'market-symbol:stock-desk:'+symbol,kind:'entity',subtype:'market_instrument',
  displayLabel:symbol,description:'DESK ONLY FIX',metadata:{symbol,sourceApp:'stock-desk',providerNamespace:'stock-desk'},
  sensitivity:'internal'} as any,{sourceId:deskReceipt.id});
 const privateReport=store.upsertWorldMemoryObject({canonicalKey:'fixture:restricted-report',kind:'evidence',subtype:'market_packet',
  displayLabel:'DESK ONLY FIX',metadata:{originSourceId:deskReceipt.id},sensitivity:'internal'} as any,{sourceId:deskReceipt.id});
 const {searchSubjects}=await import('../src/features/predictions/server/predictionReads');
 const choices=await searchSubjects(store,symbol,12,listing);
 assert.equal(choices.find(item=>item.id===subject.id)?.label,symbol);
 assert.ok(!JSON.stringify(choices).includes('DESK ONLY'));
 const question={subjectId:subject.id,text:'Will FIX close above $'+level+' on the settle date?',horizon:horizon+'T23:59:59.000Z',
  requiredPriceEvidence:kept.receipt,outcomes:[
   {id:'yes',label:'Yes',criterion:'The closing price of FIX on the settle date (or the last trading day before it) is above $'+level+'.',resolvingSourceKind:'reported closing price'},
   {id:'no',label:'No',criterion:'That closing price is $'+level+' or lower.',resolvingSourceKind:'reported closing price'}
  ]};
 await new Promise(resolve=>setTimeout(resolve,15));
 const modelCalls:string[]=[];
 let withdraw=false;
 const model:PredictionModel={id:'fixture',locality:'local',call:async(step,prompt)=>{
  modelCalls.push(step);
  assert.ok(!prompt.includes('DESK ONLY'));
  if(step==='predict'){
   assert.ok(prompt.includes(kept.text),'the complete exact calculation enters the model evidence');
   if(withdraw)store.deleteWorldMemorySource(kept.receipt.sourceId,{reason:'client_source_removed'});
   return JSON.stringify({outcome:'yes',argument:'The measured history provides context [P1].',citations:['P1']});
  }
  return JSON.stringify(step==='critic'?{objections:[]}:{recommendations:[],explanation:'No action.'});
 }};
 for(const altered of [
  {...question,requiredPriceEvidence:undefined},
  {...question,memoryReach:'all'},
  {...question,evidenceRecordIds:[privateReport.id]},
  {...question,evidenceRecordIds:[subject.id]},
 ]){
  await assert.rejects(runPrediction(store,model,altered,{dryRun:true,listings:listing}),/Predictions|linked evidence|price history/);
 }
 const plan=await runPrediction(store,model,question,{dryRun:true,listings:listing});
 const frozen=store.readEvidencePack(plan.packId);
 assert.ok(frozen?.status==='available');
 assert.deepEqual(frozen.members.map(member=>member.sourceId),[kept.receipt.sourceId]);
 assert.ok(!frozen.pack.subjects.some(item=>item.objectId===subject.id));
 assert.ok(!JSON.stringify(plan).includes('DESK ONLY'));
 assert.equal(plan.status,'dry_run');
 assert.equal(modelCalls.length,0);
 for(const requiredPriceEvidence of [
  {...kept.receipt,edition:'1'.repeat(64)}, {...kept.receipt,recordRevision:kept.receipt.recordRevision+1},
  {...kept.receipt,policyRevision:'wrong'}, {...kept.receipt,payloadSha256:'2'.repeat(64)},
  {...kept.receipt,reviewId:'wrong'}, {...kept.receipt,level:level*2}
 ]){
  await assert.rejects(runPrediction(store,model,{...question,requiredPriceEvidence},{dryRun:true,listings:listing}),/Required price history/);
 }
 const knownSince=new Date().toISOString();
 await new Promise(resolve=>setTimeout(resolve,15));
 await assert.rejects(runPrediction(store,model,{...question,knownSince},{dryRun:true,listings:listing}),/Required price history/);
 assert.equal(modelCalls.length,0);
 const valid=await runPrediction(store,model,question,{listings:listing});
 assert.equal(valid.status,'committed',valid.reason);
 const {predictionRecordId}=await import('../src/features/predictions/server/predictionEngine');
 const retained=store.getWorldMemorySourceById(predictionRecordId(valid.predictionId!));
 assert.ok(retained);
 assert.ok(JSON.stringify(retained.metadata.parentRecords).includes(kept.receipt.sourceId));
 assert.ok(!JSON.stringify(retained.metadata.parentRecords).includes(deskReceipt.id));
 modelCalls.length=0;
 withdraw=true;
 await assert.rejects(runPrediction(store,model,question,{listings:listing}),/Required price history/);
 assert.deepEqual(modelCalls,['predict'],'withdrawal during a sample forbids critic, revision and recommendation');
 modelCalls.length=0;
 await assert.rejects(runPrediction(store,model,question,{listings:listing}),/Required price history/);
 assert.equal(modelCalls.length,0,'withdrawal after plan must stop before any dispatch');
 console.log('Prediction price proof: source edition, exact pack, calendar, listing, and withdrawal checks.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
