import assert from "node:assert/strict";
import {
  strategyResearchRequest,
  qualifiedStrategyBars,
  evaluateMarketStrategy,
} from "../src/features/stock-desk/server/history/strategyResearch";
import { simulateStrategy } from "../src/features/stock-desk/shared/strategySimulation";
import { diagnoseStrategy } from "../src/features/stock-desk/shared/strategyDiagnostics";
import { ResearchService } from "../src/features/ask-ai/server/research/researchService";
import { FeedResearchSourceIndex } from "../src/features/ask-ai/server/research/feedSources";
import type {
  ResearchEngine,
  ResearchEvent,
} from "../src/shared/externalResearch";
const now = Date.parse("2026-10-20"),
  raw = {
    meta: { currency: "USD" },
    quotes: Array.from({ length: 150 }, (_, i) => ({
      date: new Date(Date.parse("2026-01-01") + i * 86400000),
      open: 100 + i * 0.1,
      high: 104 + i * 0.1,
      low: 98 + i * 0.1,
      close: 102 + i * 0.1,
      volume: 1000,
    })),
  };
// Contiguous all-day data is useful to exercise pure simulation below only.
const bars = raw.quotes.map(({date,...row})=>({...row,time:date.getTime()/1000}));
const sessionMeta={currency:'USD',symbol:'SPY',dataGranularity:'1d',
  exchangeTimezoneName:'America/New_York',instrumentType:'ETF'};
const session=(day:string)=>({...raw.quotes[0],date:new Date(day+'T14:30:00Z')});
const sessionNow=Date.parse('2026-12-29T14:00:00Z');
const christmas={meta:sessionMeta,quotes:['2026-12-23','2026-12-24','2026-12-28'].map(session)};
const exact=christmas.quotes[0];
const bounded={from:'2026-12-23',to:'2026-12-29'};
assert.equal(qualifiedStrategyBars(christmas,sessionNow,'SPY',bounded).length,3,'Christmas and the weekend are expected gaps');
assert.throws(()=>qualifiedStrategyBars({meta:sessionMeta,
  quotes:['2026-12-21','2026-12-22','2026-12-24','2026-12-28'].map(session)},sessionNow,'SPY'),
  /missing|incomplete|session/i,'an omitted live session cannot become a next-session fill');
for(const bounds of [{...bounded,from:'2026-12-22'},{...bounded,to:'2026-12-30'},{...bounded,to:'9999-01-01'},{...bounded,to:'2026-13-01'}])
 assert.throws(()=>qualifiedStrategyBars(christmas,sessionNow,'SPY',bounds),/session|date/i);
assert.throws(()=>qualifiedStrategyBars(raw,now,'SPY'),/match/);
assert.throws(()=>qualifiedStrategyBars({...christmas,quotes:Array(1502).fill(exact)},sessionNow),/limit/);
for(const meta of [{currency:'EUR'},{exchangeTimezoneName:undefined},{symbol:'AAPL'},{dataGranularity:'1wk'},{instrumentType:'CURRENCY'},{instrumentType:undefined},{exchangeTimezoneName:'Asia/Tokyo'}])
 assert.throws(()=>qualifiedStrategyBars({...christmas,meta:{...sessionMeta,...meta}},sessionNow,'SPY'),/match|USD/);
assert.equal(qualifiedStrategyBars({...christmas,quotes:[exact,exact]},sessionNow).length,1);
for(const quote of [{...exact,high:1},{...exact,close:102.000000001},{...exact,date:new Date(exact.date.getTime()+3600000)},{...exact,open:null},session('2026-12-25')])
 assert.throws(()=>qualifiedStrategyBars({...christmas,quotes:[...christmas.quotes,quote]},sessionNow),/consistent history|session/i);
const morning={...christmas,quotes:[...christmas.quotes,session('2026-12-29')]};
assert.equal(qualifiedStrategyBars(morning,Date.parse('2026-12-29T16:00:00Z')).length,3);
assert.equal(qualifiedStrategyBars(morning,Date.parse('2026-12-29T21:00:00Z')).length,4);
assert.throws(()=>qualifiedStrategyBars(morning,Date.parse('2026-12-29T16:00:00Z'),'SPY',{...bounded,to:'2026-12-30'}),/missing/i);
const input = strategyResearchRequest.parse({
    symbols: ["SPY"],
    from: "2026-03-10",
    to: "2026-06-01",
    rule: "trend",
  }),
  rules = { ...input, startTime: Date.parse(input.from) / 1000 };
const sourceHistoryPackets=[{symbol:'SPY',packetId:'fixture-source',sourceId:'market-source:fixture-source',sourceVersion:'fixture',retrievedAt:new Date(now).toISOString(),
  exchangeTimezone:'America/New_York',instrumentType:'ETF',adjustment:'Fixture only',calendar:'us-equity',
  providerSymbol:'SPY',providerInterval:'1d'}];
const result = simulateStrategy({ SPY: bars }, rules),
  report = {
    symbols: input.symbols,
    from: input.from,
    to: input.to,
    rules,
    currency: "USD",
    source: "Synthetic source qualification",
    capturedAt: now,
    dataHash: "fixture-data",
    result,
    diagnostics: diagnoseStrategy({ SPY: bars }, rules, result),
    note: "Synthetic historical experiment; no forecast.",
    sourceHistoryPackets,
    memory: {
      sourceId: "fixture",
      snapshotId: "fixture",
      instruments: [],
      replayed: false,
      graphRevision: 1, complete:true, current:true, sourceVersion:'fixture',snapshotRevision:1,deskDisplay:false,sourceGeneration:1,policyRevision:'fixture',
      coverage:{requested:input.symbols,returned:input.symbols,missing:[],omittedMembers:0},
    },
  };
assert.equal(
  strategyResearchRequest.safeParse({ ...input, to: "2028-01-01" }).success,
  false,
);
assert.equal(
  strategyResearchRequest.safeParse({ ...input, symbols: ["SPY", "SPY"] })
    .success,
  false,
);
assert.equal(
  strategyResearchRequest.safeParse({ ...input, slow: 10 }).success,
  false,
);
let problem: unknown,
  reads = 0;
const engine: ResearchEngine = {
  id: "codex",
  status: async () => ({
    id: "codex",
    installed: true,
    authenticated: true,
    models: [{ id: "fixture", name: "Fixture", efforts: [] }],
  }),
  login: async () => ({ status: "unsupported" }),
  dispose: async () => {},
  run: async (call) => {
    try {
      assert.ok(call.tools.some((tool) => tool.name === "market_strategy"));
      const value = (await call.callTool("market_strategy", input)) as any;
      assert.deepEqual(value.report.sourceHistoryPackets,sourceHistoryPackets);
      assert.equal(value.report.result.returnPct, result.returnPct);
      assert.equal(value.report.result.curve.length, result.curve.length);
      assert.ok(value.citationId);
      return `Measured historical experiment [${value.citationId}].`;
    } catch (error) {
      problem = error;
      throw error;
    }
  },
};
const index = new FeedResearchSourceIndex(":memory:"),
  service = new ResearchService({
    engines: [engine],
    feedSources: index,
    marketStrategy: async () => {
      reads++;
      return report;
    },
    scope: () => ({
      gmail: { granted: false, labelIds: [] },
      x: { granted: false },
    }),
    policyBinding: () => "fixture",
    invoke: async () => {
      throw Error("No private access");
    },
  });
try {
  const events: ResearchEvent[] = [];
  await service.runFeed(
    {
      engine: "codex",
      model: "fixture",
      surface: "feed",
      selectedIds: [],
      question: "Measure my explicit strategy",
      requestKey: crypto.randomUUID(),
      deskContext: { desk: "stock", symbol: "SPY", watchlist: [] },
    },
    (event) => events.push(event),
    new AbortController().signal,
  );
  assert.ifError(problem);
  assert.equal(reads, 1);
  assert.ok(
    events.some(
      (event) => event.type === "completed" && event.state === "completed",
    ),
  );
} finally {
  await service.dispose();
  index.close();
}
const aborted = new AbortController();
aborted.abort(Error("Stopped"));
await assert.rejects(
  () => evaluateMarketStrategy(input, aborted.signal),
  /Stopped/,
);
console.log(
  "Native strategy tool measures real host results, validates bounds, preserves complete curves, excludes unfinished bars and cancels before provider access",
);
