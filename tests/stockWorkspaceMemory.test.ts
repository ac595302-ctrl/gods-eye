import {screenRunSource} from '../src/features/stock-desk/shared/marketSnapshotIdentity';
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IntelRuntimeStore } from "../src/platform/memory/server/intelRuntimeStore";
import { createWorldMemoryGraphV2Page } from "../src/platform/memory/server/worldMemoryGraphV2";
import { AlcoMarketStore } from "../src/features/stock-desk/server/market/store";
import {
  retainMarketWorkspace,
  retainMarketReadEvidence,
  repairMarketRecordPresentation,
  readCanonicalMarketPacket,
} from "../src/features/stock-desk/server/market/workspaceMemory";
import {
  getWorldMemoryProducerPolicy,
  assertWorldMemoryProducerMaySubmitFromClient,
} from "../src/features/unified-memory/runtime/worldMemoryWritePolicy";
import {legacyPortfolioView} from '../src/platform/memory/server/sources/personalMarketSources';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gods-eye-stock-memory-"));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(tmp, "memory");
const store = new IntelRuntimeStore(path.join(tmp, "runtime.sqlite")),
  market = new AlcoMarketStore(path.join(tmp, "market.sqlite"));
try {
  const request = {
    title: "Screener review",
    view: "screener",
    symbols: ["NVDA", "SPY"],
    snapshot: {
      filters: { dividend: "over4" },
      completedAt: 1,
      results: [
        {
          symbol: "NVDA",
          yield: 0.47,
          price: 217.09,
          quality: "delayed",
          quoteTime: 1780000000000,
        },
      ],
    },
  };
  const first = retainMarketWorkspace(request, store),
    again = retainMarketWorkspace(
      { ...request, snapshot: { ...request.snapshot, completedAt: 2 } },
      store,
    );
  assert.equal(first.snapshotId, again.snapshotId);
  assert.equal(first.sourceId, again.sourceId);
  assert.equal(again.replayed, true);
  assert.deepEqual(first.instruments, again.instruments);
  assert.equal(first.instruments.length, 2);
  const second = retainMarketWorkspace(
    {
      ...request,
      view: "watchlist",
      title: "Watchlist research",
      snapshot: { quote: { symbol: "NVDA", c: 217.09 } },
    },
    store,
  );
  assert.equal(
    first.instruments.find((item) => item.symbol === "NVDA")!.objectId,
    second.instruments.find((item) => item.symbol === "NVDA")!.objectId,
    "views reuse exact provider-symbol identity",
  );
  // Older clients cannot attach a private balance to shared instrument evidence.
  assert.throws(()=>retainMarketWorkspace({title:'Portfolio',view:'portfolio',symbols:['NVDA'],
    snapshot:{holdings:[{symbol:'NVDA',quantity:10,price:165.05}]}},store));
  // Upgrade an older generic view at the historical portfolio key. The
  // holding's relationship is private even if the same symbol is public.
  const old=retainMarketWorkspace({title:'Saved portfolio',view:'dashboard',symbols:['NVDA','XOLD'],
    snapshot:{holdings:[{symbol:'NVDA',quantity:12}]}},store,
    {stableIdentity:'legacy-fixture'});
  const dbBefore=(store as any).db;
  const sourceRow=dbBefore.prepare('SELECT * FROM intel_world_memory_sources WHERE id=?').get(old.sourceId);
  // The current writer refuses the historical identity. Import the old
  // source and move only its own synthetic bindings into that fixture.
  assert.throws(()=>retainMarketWorkspace(request,store,{stableIdentity:legacyPortfolioView.split(':')[1]}));
  dbBefore.prepare('INSERT INTO intel_world_memory_sources ('+Object.keys(sourceRow).join(',')+') VALUES ('+Object.keys(sourceRow).map(()=>'?').join(',')+')')
    .run(...Object.values({...sourceRow,id:legacyPortfolioView}));
  for(const table of ['intel_world_memory_object_sources','intel_world_memory_relation_sources']){
    dbBefore.prepare('UPDATE '+table+' SET source_id=? WHERE source_id=?').run(legacyPortfolioView,old.sourceId);
  }
  dbBefore.prepare('UPDATE intel_world_memory_relations SET origin_source_id=? WHERE origin_source_id=?').run(legacyPortfolioView,old.sourceId);
  dbBefore.prepare('UPDATE intel_world_memory_objects SET canonical_key=? WHERE id=?').run(legacyPortfolioView.replace('market-context:','market-workspace:'),old.snapshotId);
  old.sourceId=legacyPortfolioView;
  const common=old.instruments.find(row=>row.symbol==='NVDA')!.objectId;
  const onlyHere=old.instruments.find(row=>row.symbol==='XOLD')!.objectId;
  const openAgain=()=>new IntelRuntimeStore(path.join(tmp,'runtime.sqlite'));
  for(let step=0;step<2;step++){
    const next=openAgain(),db=(next as any).db;
    try{
      assert.equal(next.getWorldMemorySourceById(old.sourceId)?.sensitivity,'sensitive');
      assert.equal(next.getWorldMemoryObject(old.snapshotId)?.sensitivity,'sensitive');
      assert.equal(next.getWorldMemoryObject(common)?.sensitivity,'internal');
      assert.equal(db.prepare('SELECT COUNT(*) n FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=?').get(common,old.sourceId).n,0);
      assert.ok(db.prepare('SELECT COUNT(*) n FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=?').get(common,first.sourceId).n);
      assert.ok(db.prepare('SELECT deleted_at FROM intel_world_memory_objects WHERE id=?').get(onlyHere).deleted_at);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM intel_world_memory_relations WHERE source_object_id=? AND deleted_at IS NULL').get(old.snapshotId).n,0);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM intel_world_memory_mutation_audit WHERE producer_id='private-membership-v1'").get().n,1);
    } finally { next.close(); }
  }
  const screenReadAt='2026-09-17T17:48:00.000Z';
  const ticket={endpoint:'/alco/screener',data:{mode:'normal',generatedAt:Date.parse(screenReadAt),screenReadAt,
    results:[{name:'Kestrel Systems',symbol:'KSTL',quote:{c:.00001804}}],filters:{limit:5}}};
  const retainedScreen=retainMarketReadEvidence(ticket,market,store);
  assert.equal(retainedScreen.sourceId,await screenRunSource(ticket.data));
  assert.equal(retainedScreen.current,true);
  assert.equal(retainedScreen.complete,true);
  assert.notEqual(retainedScreen.sourceId,await screenRunSource({...ticket.data,screenReadAt:'2026-09-17T17:48:01.000Z'}));
  const sameScreen=retainMarketReadEvidence(ticket,market,store);
  assert.equal(sameScreen.snapshotId,retainedScreen.snapshotId);
  assert.equal(sameScreen.sourceId,retainedScreen.sourceId);
  assert.equal(sameScreen.snapshotRevision,retainedScreen.snapshotRevision);
  const profile=retainMarketReadEvidence({endpoint:'/profile?symbol=KSTL',data:{name:'Kestrel Systems',ticker:'KSTL',instrumentType:'EQUITY',weburl:'https://kestrel.example',finnhubIndustry:'Software'}},market,store);
  assert.ok('issuer' in profile);const issuer=store.getWorldMemoryObject(profile.issuer!.objectId)!;
  assert.equal(issuer.subtype,'organization');assert.equal(issuer.displayLabel,'Kestrel Systems');assert.equal(issuer.metadata.identityReviewRequired,true);
  const repeatedProfile=retainMarketReadEvidence({endpoint:'/profile?symbol=KSTL',data:{name:'Kestrel Systems',ticker:'KSTL',instrumentType:'EQUITY',weburl:'https://kestrel.example',finnhubIndustry:'Software'}},market,store);
  assert.ok('issuer' in repeatedProfile);assert.equal(repeatedProfile.issuer!.objectId,profile.issuer!.objectId);
  const issuerDetail=store.readMemoryRecord({id:issuer.id})!;assert.ok(issuerDetail.relations.some(relation=>relation.relationType==='issued_by'&&relation.sourceObjectId===profile.issuer!.instrumentId));
  // A mid-size macro response beside its own readable view: together past the context bound, so the record keeps the view
  // and the source keeps everything. (It was refused outright, and the reading was lost.)
  const macro={provider:'FRED',rows:Array.from({length:9},(_,series)=>({id:'SERIES'+series,label:'Fixture series '+series,unit:'%',frequency:'Daily',why:'Fixture explanation of why this series matters to rates and valuation.',source:'Federal Reserve',licence:'public-domain',status:'available',latest:{date:'2026-11-25',value:4.85},previous:{date:'2026-11-24',value:4.8},observations:Array.from({length:32},(_,day)=>({date:`2026-10-${String(day%28+1).padStart(2,'0')}`,value:4+day/100}))}))};
  const macroRead=retainMarketReadEvidence({endpoint:'/alt/macro',data:macro},market,store);
  const macroSource=store.readStructuredMemoryPayload(macroRead.sourceId,'market-packet');
  assert.ok(JSON.stringify(macroSource).includes('SERIES8'),'the whole response is in its source');
  const detail = store.getWorldMemoryObject(first.snapshotId)!;
  assert.equal(detail.kind, "evidence");
  assert.equal(detail.reviewStatus, "unreviewed");
  assert.equal(detail.epistemicClass, "application_snapshot");
  assert.match(detail.description, /not independently verified/);
  assert.match(detail.description, /.47/);
  const graph = createWorldMemoryGraphV2Page(store, {
    objectIds: [first.snapshotId],
    limit: 50,
  });
  assert.ok(graph.seedNodes.some((item) => item.id === first.snapshotId));
  assert.equal(
    graph.seedNodes.find((item) => item.id === first.snapshotId)?.metadata
      ?.sourceApp,
    "stock-desk",
  );
  assert.ok(
    graph.edges.some((edge) => edge.relation === "mentions"),
    "actual instrument membership is navigable in Neural Map",
  );
  const read = retainMarketReadEvidence(
      {
        endpoint: "/alco/market/quote?symbol=NVDA",
        data: {
          symbol: "NVDA",
          c: 217.09,
          marketTimestamp: 1780000000000,
          receivedAt: 1,
          sourceQuality: "delayed",
        },
      },
      market,
      store,
    ),
    readReplay = retainMarketReadEvidence(
      {
        endpoint: "/alco/market/quote?symbol=NVDA",
        data: {
          symbol: "NVDA",
          c: 217.09,
          marketTimestamp: 1780000000000,
          receivedAt: 2,
          sourceQuality: "delayed",
        },
      },
      market,
      store,
    );
  assert.equal(
    read.snapshotId,
    readReplay.snapshotId,
    "receipt-only capture time cannot duplicate source observations",
  );
  const changedRead = retainMarketReadEvidence(
    {
      endpoint: "/alco/market/quote?symbol=NVDA",
      data: {
        symbol: "NVDA",
        c: 218,
        marketTimestamp: 1780000060000,
        receivedAt: 3,
        sourceQuality: "delayed",
      },
    },
    market,
    store,
  );
  assert.equal(
    changedRead.snapshotId,
    read.snapshotId,
    "polling updates one current-state node rather than flooding Neural Map",
  );
  assert.notEqual(changedRead.sourceId,read.sourceId,'current graph object is stable while complete source versions retain separate immutable receipts');
  assert.ok(store.readMemoryRecord({id:read.snapshotId})!.sources.some(row=>row.source.id===read.sourceId),'earlier source versions remain accessible after polling updates');

  const readObject = store.getWorldMemoryObject(read.snapshotId)!;
  const payload = readObject.metadata.marketSnapshot as any;
  assert.equal(
    (market.getPacket(payload.marketPacketId)?.payload as any)?.c,
    218,
  );
  assert.equal(readObject.metadata.sourceApp, "stock-desk");
  assert.equal(
    (market.getPacket(payload.marketPacketId)?.payload as any).receivedAt,
    3,
    "immutable packet preserves original capture metadata",
  );
  const canonicalPacket=readCanonicalMarketPacket(payload.marketPacketId,market,store);
  assert.equal((canonicalPacket.payload as any).c,218);assert.equal((canonicalPacket.payload as any).receivedAt,3);
  const oldGet=market.getPacket.bind(market);market.getPacket=()=>{throw Error('Legacy packet store must not be read');};
  assert.deepEqual(readCanonicalMarketPacket(payload.marketPacketId,market,store),canonicalPacket,'canonical bytes own the full response after migration');
  store.deleteWorldMemorySource(changedRead.sourceId,{reason:'Synthetic source withdrawal'});
  assert.throws(()=>readCanonicalMarketPacket(payload.marketPacketId,market,store),/withdrawn/,'legacy cache cannot resurrect a withdrawn canonical packet');market.getPacket=oldGet;
  assert.throws(() =>
    retainMarketReadEvidence(
      { endpoint: "/private/unrelated", data: {} },
      market,
      store,
    ),
  );
  assert.throws(() =>
    retainMarketWorkspace({ ...request, symbols: ["BAD SYMBOL"] }, store),
  );
  assert.throws(
    () =>
      retainMarketWorkspace({ ...request, snapshot: "x".repeat(25000) }, store),
    /24 KB/,
  );
  assert.throws(
    () =>
      assertWorldMemoryProducerMaySubmitFromClient("stock-workspace-project"),
    /server-only/,
  );
  assert.equal(
    getWorldMemoryProducerPolicy("stock-workspace-project")
      .maxCandidateObjectsPerRequest,
    9,
  );
  // Quote board (map keyed by symbol): readable lines, provider names on instruments,
  // no raw JSON in the description, and one record that revises as symbols change.
  const quote=(symbol:string,name:string,c:number,dp:number)=>({symbol,name,c,dp,delayed:true,attribution:'Yahoo Finance',marketTimestamp:1793826001000});
  const board1=retainMarketWorkspace({title:'Quote observations',view:'dashboard',symbols:['NVDA','QQQ'],snapshot:{basis:'retained_provider_response',data:{NVDA:quote('NVDA','NVIDIA Corporation',200.13,-3.17),QQQ:quote('QQQ','Invesco QQQ Trust',512.4,0.42)}}},store);
  const boardDetail=store.getWorldMemoryObject(board1.snapshotId)!;
  assert.match(boardDetail.description,/NVDA \(NVIDIA Corporation\) 200\.13 \(-3\.17%\) · delayed, Yahoo Finance, as of 2026-/);
  assert.doesNotMatch(boardDetail.description,/retained_provider_response|"data":/,'the description is readable, not the provider JSON');
  const qqq=store.getWorldMemoryObject(board1.instruments.find(item=>item.symbol==='QQQ')!.objectId)!;
  assert.equal(qqq.metadata.providerReportedName,'Invesco QQQ Trust');assert.equal(qqq.metadata.listing,'unresolved');
  const board2=retainMarketWorkspace({title:'Quote observations',view:'dashboard',symbols:['NVDA','QQQ','SPY'],snapshot:{basis:'retained_provider_response',data:{NVDA:quote('NVDA','NVIDIA Corporation',201,0.5),QQQ:quote('QQQ','Invesco QQQ Trust',513,0.1),SPY:quote('SPY','SPDR S&P 500 ETF Trust',601,0.2)}}},store);
  assert.equal(board2.snapshotId,board1.snapshotId,'the quote board revises one record as its symbols change');
  // Older records: the repair rewrites raw-JSON descriptions and boilerplate instruments from data they hold.
  const db=(store as any).db;
  db.prepare("UPDATE intel_world_memory_objects SET description=description||'\n{\"basis\": \"retained_provider_response\"}' WHERE id=?").run(board1.snapshotId);
  db.prepare("UPDATE intel_world_memory_objects SET metadata_json=json_remove(metadata_json,'$.listing','$.providerReportedName'),description='Market instrument QQQ.' WHERE id=?").run(qqq.id);
  const repaired=repairMarketRecordPresentation(store,60);
  assert.ok(repaired.snapshots>=1&&repaired.instruments>=1);
  assert.doesNotMatch(store.getWorldMemoryObject(board1.snapshotId)!.description,/retained_provider_response/);
  assert.match(store.getWorldMemoryObject(qqq.id)!.description,/QQQ — Invesco QQQ Trust \(name as reported by Yahoo Finance\)/);
  assert.equal(repairMarketRecordPresentation(store,60).snapshots,0,'the repair converges');
  console.log(
    "Stock Desk Memory replay, cross-view instrument identity, provenance, bounds and Neural Map relationships passed",
  );
} finally {
  store.close();
  market.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
