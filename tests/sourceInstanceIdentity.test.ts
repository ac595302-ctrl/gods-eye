import assert from 'node:assert/strict';
import {instrumentFromQuote,instrumentKey} from '../src/features/stock-desk/shared/instrumentKey';
import {valuationInstrument,valuationRecordId} from '../src/features/stock-desk/shared/valuationModel';
import {computedLayerRecordId,layerContentHash,newLayerSource,reviseLayerSource} from '../src/features/world-map/runtime/layerSourceIdentity';
import {parseLayerTable} from '../src/features/world-map/runtime/computedLayer';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';

// Computed layers: identity is the loaded instance, never the filename.
const a=parseLayerTable('name,lat,lng,value\nx,1,2,3\n','permits.csv'),b=parseLayerTable('name,lat,lng,value\ny,4,5,6\n','permits.csv');
const first=newLayerSource(a),second=newLayerSource(b),again=newLayerSource(a);
assert.notEqual(computedLayerRecordId(first),computedLayerRecordId(second),'two files with the same name stay two sources');
assert.notEqual(computedLayerRecordId(first),computedLayerRecordId(again),'loading the same file twice is two instances unless deliberately refreshed');
assert.equal(first.contentHash,again.contentHash,'identical content has the same revision hash');
assert.notEqual(first.contentHash,second.contentHash);
const refreshed=reviseLayerSource(first,b,new Date('2026-11-05T12:00:00Z'));
assert.equal(computedLayerRecordId(refreshed),computedLayerRecordId(first),'a deliberate refresh keeps the record');
assert.equal(refreshed.contentHash,second.contentHash,'and records the new revision');assert.equal(refreshed.revisedAt,'2026-11-05T12:00:00.000Z');
assert.notEqual(layerContentHash({headers:['a','b'],rows:[['1','2']]}),layerContentHash({headers:['a','b'],rows:[['12','']]}),'cell boundaries are part of the hash');
assert.match(computedLayerRecordId(first),/^computed-layer:[0-9a-f-]{20,}$/);

// Valuations: identity is the typed instrument, never the bare ticker.
const nasdaq=instrumentFromQuote({symbol:'abc',exchange:'NMS',quoteType:'EQUITY',currency:'usd',providerNamespace:'provider:yahoo-finance'});
assert.equal(nasdaq.key,'equity:XNAS:ABC:USD');
const london=instrumentFromQuote({symbol:'ABC',exchange:'LSE',quoteType:'EQUITY',currency:'GBP',providerNamespace:'provider:yahoo-finance'});
assert.notEqual(valuationRecordId(nasdaq),valuationRecordId(london),'the same ticker on two listings is two instruments');
const unresolvedA=instrumentFromQuote({symbol:'ABC',exchange:'Somewhere',quoteType:'EQUITY',currency:'USD',providerNamespace:'provider:a'});
const unresolvedB=instrumentFromQuote({symbol:'ABC',exchange:'Somewhere',quoteType:'EQUITY',currency:'USD',providerNamespace:'provider:b'});
assert.notEqual(unresolvedA.key,unresolvedB.key,'an ambiguous listing is never assumed to be one instrument across providers');
assert.match(unresolvedA.key,/^unresolved:provider:a:/);
const etf=instrumentFromQuote({symbol:'ABC',exchange:'NMS',quoteType:'ETF',currency:'USD',providerNamespace:'provider:yahoo-finance'});
assert.notEqual(etf.key,nasdaq.key,'asset classes stay distinct');
assert.equal(valuationRecordId(valuationInstrument({symbol:'ABC',exchange:'NMS',instrumentType:'EQUITY',currency:'USD'})),valuationRecordId(nasdaq),'keeping again is a deliberate revision of the same record, even from older cached inputs');
assert.equal(valuationRecordId(valuationInstrument({symbol:'XYZ',instrument:nasdaq})),valuationRecordId(nasdaq),'a supplied typed instrument wins over a display symbol');
assert.equal(instrumentKey({symbol:' abc ',mic:'XNAS',assetClass:'equity',currency:'usd'}),'equity:XNAS:ABC:USD','one normalisation, shared with the market store');
assert.throws(()=>instrumentKey({symbol:'ABC',mic:'XXXX',assetClass:'equity',currency:'USD',providerNamespace:'bad namespace!'}),/provider namespace/);
// Strategy experiments: identity is the run UUID; title paths resolve from the item root.
const run={id:'run-uuid-1',type:'strategy_experiment',scope:'strategy-run:run-uuid-1',timestamp:1,content:{title:'Strategy experiment: AAPL, MSFT',symbols:['AAPL','MSFT']}};
const titled=planAppMemoryWrite('strategy-experiments',run,{memory:{record:'calculation_receipt',titleFields:['content.title']}});
assert.equal(titled.mode==='retained'&&titled.packet.title,'Strategy experiment: AAPL, MSFT','the run keeps its readable title');
const bare=planAppMemoryWrite('strategy-experiments',run,{memory:{record:'calculation_receipt',titleFields:['title']}});
assert.equal(bare.mode==='retained'&&bare.packet.title,'strategy experiment','a root-relative "title" names no field (the defect this fixes)');
assert.equal(titled.mode==='retained'&&titled.packet.id,'wm_app_data_strategy-experiments_run-uuid-1','same run, same canonical source; equal symbol lists do not merge runs');
console.log('Layers are identified by source instance, valuations by typed instrument and strategy runs by run ID, never by name alone.');
