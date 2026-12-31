import assert from "node:assert/strict";
import {
  ownStockDeskRetention,
  retainMarketReadNow, marketReadKey, retainedMarketReadReceipt,
  retainMarketRead,
} from "../src/features/stock-desk/ui/lib/retainMarketReads";
const original = globalThis.fetch;
let calls = 0,
  active = 0,
  max = 0;
const responses: Array<() => void> = [];
globalThis.fetch = (async (_url: any, init: any) => {
  calls++;
  active++;
  max = Math.max(max, active);
  return new Promise<Response>((resolve, reject) => {
    responses.push(() => {
      active--;
      resolve(Response.json({snapshotId:'fixture',sourceId:'market-source:fixture',current:true,complete:true,
        snapshotRevision:1,sourceGeneration:0,sourceVersion:'a'.repeat(16),policyRevision:'b'.repeat(16)}));
    });
    init.signal.addEventListener(
      "abort",
      () => {
        active--;
        reject(init.signal.reason);
      },
      { once: true },
    );
  });
}) as typeof fetch;
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
try {
  retainMarketRead("/alco/market/quote?symbol=SPY", { c: 100 });
  await settle();
  assert.equal(
    calls,
    0,
    "API reads outside a mounted Stock Desk retain their read-only contract",
  );
  const release = ownStockDeskRetention();
  retainMarketRead("/alco/market/quote?symbol=SPY", { c: 100 });
  retainMarketRead("/alco/market/quote?symbol=QQQ", { c: 200 });
  await settle();
  assert.equal(calls, 1);
  responses.shift()!();
  await settle();
  assert.equal(calls, 2);
  assert.equal(
    max,
    1,
    "retention is serial and never triggers another provider/model read",
  );
  responses.shift()!();
  await settle();
  retainMarketRead("/alco/market/quote?symbol=SPY", { c: 100 });
  retainMarketRead("/private/mailbox", { c: 100 });
  await settle();
  assert.equal(
    calls,
    2,
    "completed observations and unrelated endpoints cannot start new retention work",
  );
  // A read over 250 KB is sent whole (kept as a multipart original); one over 4 MiB is not sent, and says so (18 Dec 2026).
  const transport=globalThis.fetch,endpoint='/alco/market/quote?symbol=SPY',data={c:100},key=marketReadKey(endpoint,data);
  assert.equal(retainedMarketReadReceipt(key)?.snapshotRevision,1);
  try{
    for(const changed of [{current:false},{complete:false},{policyRevision:''},{sourceGeneration:undefined},{snapshotRevision:undefined},{sourceId:'wrong'}]){
      globalThis.fetch=async()=>Response.json({snapshotId:'fixture',sourceId:'market-source:fixture',current:true,complete:true,
        snapshotRevision:1,sourceGeneration:0,sourceVersion:'a'.repeat(16),policyRevision:'b'.repeat(16),...changed});
      await assert.rejects(()=>retainMarketReadNow(endpoint,data),/exact source receipt/);
      assert.equal(retainedMarketReadReceipt(key),undefined);
    }
  }finally{globalThis.fetch=transport;}
  const warnings: unknown[][] = [], warn = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args);
  try {
    const large = { s: "ok", c: Array.from({ length: 60_000 }, (_, index) => 100 + index / 1000) };
    retainMarketRead("/chart?symbol=SPY&range=10y", large);
    await settle();
    assert.equal(calls, 3, "a 1 MB read is sent");
    responses.shift()!();
    await settle();
    retainMarketRead("/news", { rows: Array.from({ length: 3000 }, (_, index) => ({ id: index, text: "x".repeat(1500) })) });
    await settle();
    assert.equal(calls, 3, "a read over 4 MiB is not sent");
    assert.match(String(warnings.at(-1)?.[0]), /not kept in Unified Memory: larger than its 4 MiB bound/);
    assert.equal((warnings.at(-1)?.[1] as { endpoint: string }).endpoint, "/news");
  } finally {
    console.warn = warn;
  }
  retainMarketRead("/calendar/earnings/watched?symbols=AAPL,MSFT", { rows: [], noDate: ["AAPL"], unavailable: [] });
  retainMarketRead("/stock-desk/peers/MSFT?with=ORCL", { symbol: "MSFT", rows: [{ symbol: "MSFT" }] });
  await settle();
  assert.equal(calls, 4, "watched earnings and peer tables are market reads");
  responses.shift()!();
  await settle();
  assert.equal(calls, 5);
  responses.shift()!();
  await settle();
  release();
  retainMarketRead("/alco/market/quote?symbol=QQQ", { c: 201 });
  await settle();
  assert.equal(calls, 5, "unmount releases the retention owner");
  console.log(
    "Stock Desk read retention is feature-owned, serial, deduplicated, endpoint-bounded and released on unmount",
  );
} finally {
  globalThis.fetch = original;
}
