import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-measured-strategy-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {evaluateMarketStrategy,strategyResearchRequest}=await import('../src/features/stock-desk/server/history/strategyResearch');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {AlcoMarketStore}=await import('../src/features/stock-desk/server/market/store');
const {readCanonicalMarketPacket}=await import('../src/features/stock-desk/server/market/workspaceMemory');
const {isTradingDay}=await import('../src/features/stock-desk/shared/marketCalendar');
const open=()=>new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
let memory=open();
const market=new AlcoMarketStore(path.join(root,'market.sqlite'));
const input=strategyResearchRequest.parse({symbols:['TEST','ACME'],rule:'trend',from:'2026-03-10',to:'2026-06-01'});
let omitted='',correction=0,calls=0;
const signals:AbortSignal[]=[];
async function read(symbol:string,window:{from:string;to:string},signal:AbortSignal){
  signals.push(signal);calls++;
  const quotes=[];
  for(let stamp=Date.parse(window.from);stamp<Date.parse(window.to);stamp+=86_400_000){
    const day=new Date(stamp).toISOString().slice(0,10);
    if(!isTradingDay(day)||day===omitted)continue;
    const amount=100+quotes.length/10+(symbol==='ACME'?22:0);
    quotes.push({date:new Date(day+'T14:30:00Z'),open:amount,low:amount-2,high:amount+5,
      close:amount+(symbol==='ACME'&&day==='2026-05-29'?correction:0),volume:3000});
  }
  return {meta:{symbol,exchangeName:'NMS',exchangeTimezoneName:'America/New_York',instrumentType:'EQUITY',currency:'USD',dataGranularity:'1d'},quotes};
}
const run=()=>evaluateMarketStrategy(input,new AbortController().signal,{read,market,memory});
try {
  omitted='2026-04-21';
  const revision=memory.getWorldMemoryGraphRevision();
  await assert.rejects(run(),/trading session/);
  assert(signals.every(signal=>signal.aborted));
  assert.equal(memory.getWorldMemoryGraphRevision(),revision);
  omitted='';
  const first=await run();
  assert.equal(calls,4);
  assert.equal(first.sourceHistoryPackets.length,2);
  assert.ok(first.memory.complete&&first.memory.current);
  for(const source of first.sourceHistoryPackets){
    assert.equal(source.providerSymbol,source.symbol);
    assert.equal(source.calendar,'us-equity');
    assert.ok(source.sourceVersion);
    const chart=readCanonicalMarketPacket(source.packetId,market,memory).payload as any;
    assert.equal(chart.symbol,source.symbol);
    assert.equal(chart.adjustment,source.adjustment);
    assert.equal(chart.retrievedAt,source.retrievedAt);
    assert.equal(chart.t.length,chart.c.length);
    assert.equal(new Date(chart.t.at(-1)*1000).toISOString().slice(0,10),'2026-05-29');
  }
  memory.close();memory=open();
  const replay=await run();
  assert.equal(replay.dataHash,first.dataHash);
  assert.deepEqual(replay.sourceHistoryPackets.map(item=>item.packetId),first.sourceHistoryPackets.map(item=>item.packetId));
  assert.equal(replay.memory.sourceId,first.memory.sourceId);
  correction=.00001;
  const corrected=await run();
  assert.notEqual(corrected.dataHash,first.dataHash);
  assert.equal(corrected.sourceHistoryPackets[0].sourceId,first.sourceHistoryPackets[0].sourceId);
  assert.notEqual(corrected.sourceHistoryPackets[1].sourceId,first.sourceHistoryPackets[1].sourceId);
  const old=readCanonicalMarketPacket(first.memory.sourceId.slice('market-source:'.length),market,memory).payload as any;
  assert.equal(old.dataHash,first.dataHash);
  assert.equal(old.sourceHistoryPackets[1].sourceId,first.sourceHistoryPackets[1].sourceId);
  console.log('Strategy session gaps, cancellation, complete canonical evidence, replay, single-asset correction and old measurement confirmed.');
} finally {
  memory.close();market.close();fs.rmSync(root,{recursive:true,force:true});
}
