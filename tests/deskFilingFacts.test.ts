import assert from 'node:assert/strict';
import {retainIssuerFinancials} from '../src/features/stock-desk/server/market/financials';
import type {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import type {WorldMemoryObject} from '../src/types/worldMemory';
import {deskDisplayAudience} from '../src/shared/deskDocument';
import {filedFacts,deskDigest} from '../src/platform/memory/server/sources/deskFilingFacts';
import {deskSelectionSchema} from '../src/shared/deskDocument';
const cik='0000000001',acc='0000000001-26-000001';
const cell={value:-1532.781,accession:acc,form:'10-K',filed:'2026-03-02',revised:{first:-1570,firstFiled:'2026-02-02'}};
const blank={lines:[],periods:[]};
const period={key:'year',start:'2025-01-01',end:'2025-12-31',label:'2025',basis:'year' as const};
const line={id:'sales',label:'Revenue',statement:'income' as const,unit:'USD' as const,cells:[cell]};
const annual={periods:[period],lines:[line,{...line,id:'fcf',derived:'computed'}]};
const receipt=filedFacts(cik,acc,{annual,quarterly:blank})!;
assert.equal(receipt.deskFacts.facts.length,1);
assert.equal(receipt.deskFacts.facts[0].value,cell.value);
assert.equal(receipt.deskFactsHash,deskDigest(receipt.deskFacts));
assert.equal(filedFacts(cik,acc,{annual:{...annual,lines:[line,line]},quarterly:blank}),undefined);
assert.equal(filedFacts(cik,acc,{annual:{...annual,lines:[{...line,cells:[{...cell,derived:'annual less 3 quarters'}]}]},quarterly:blank}),undefined);
assert.equal(filedFacts(cik,acc,{annual:blank,quarterly:{...annual,lines:[{...line,statement:'cash'}]}}),undefined);
assert.equal(deskSelectionSchema.safeParse({kind:'stock-section',focusSymbol:'TEST'}).success,false);
{
  const id='sec-xbrl:'+cik+':'+acc;
  const facts={entityName:'Synthetic',cik,concepts:{Revenues:{USD:[{
    start:period.start,end:period.end,val:1.01,accn:acc,form:'10-K',filed:cell.filed,
  }]}}};
  const issuer={id:'issuer',displayLabel:'Synthetic'} as WorldMemoryObject;
  let attempts=0;
  const store=(prior:unknown,receipt:unknown)=>({
    getWorldMemorySourceById:()=>prior,
    ingestWorldMemoryEnvelopeV2:()=>{attempts++;return receipt;},
    commitWorldMemoryPromotionBatch:()=>assert.fail('A non-current receipt cannot own a projection'),
  } as unknown as IntelRuntimeStore);
  for(const outcome of ['superseded','revoked','stale',undefined]){
    const receipt={sourceId:id,status:outcome?'completed':'processing'};
    assert.equal(retainIssuerFinancials(store(null,{outcome,receipt}),issuer,cik,facts),null);
  }
  assert.equal(attempts,4);
  for(const prior of [{deletedAt:'2026-03-01'}, {quarantineStatus:'blocked'},
    {quarantineStatus:'clear',metadata:{deskFactsHash:'different',policyEnvelope:{allowedApplications:['stock-desk',deskDisplayAudience]}}}]){
    assert.equal(retainIssuerFinancials(store(prior,null),issuer,cik,facts),null);
  }
  assert.equal(attempts,4,'No rewrite to a protected or corrected receipt');
}
console.log('SEC filed-only display facts passed');
