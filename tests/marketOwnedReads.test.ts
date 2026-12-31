import assert from "node:assert/strict";
import { createOwnedReadCache } from "../src/features/stock-desk/server/alternative-data/ownedReadCache";
const cache = createOwnedReadCache<number>({
  ttlMs: 60000,
  maxEntries: 2,
  maxInflight: 2,
});
let reads = 0,
  transport: AbortSignal | undefined,
  finish: ((v: number) => void) | undefined;
const load = (signal: AbortSignal) => {
  reads++;
  transport = signal;
  return new Promise<number>((resolve, reject) => {
    finish = resolve;
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });
};
const a = new AbortController(),
  b = new AbortController();
const first = cache.read("shared", a.signal, load),
  second = cache.read("shared", b.signal, load);
await Promise.resolve();
a.abort();
await assert.rejects(first);
assert.equal(
  transport?.aborted,
  false,
  "one departing owner cannot stop another",
);
finish!(17);
assert.equal(await second, 17);
assert.equal(reads, 1);
assert.equal(
  await cache.read("shared", new AbortController().signal, load),
  17,
);
assert.equal(reads, 1, "successful public read is reused");
cache.invalidate("shared");
const last = new AbortController(),
  pending = cache.read("shared", last.signal, load);
await Promise.resolve();
last.abort();
await assert.rejects(pending);
assert.equal(transport?.aborted, true, "last owner releases transport");
const retry = cache.read(
  "shared",
  new AbortController().signal,
  async () => 29,
);
assert.equal(
  await retry,
  29,
  "an aborted in-flight request cannot poison retry",
);
let failedReads = 0;
const unavailable = async () => {
  failedReads++;
  return 0;
};
assert.equal(
  await cache.read(
    "failed",
    new AbortController().signal,
    unavailable,
    (v) => v !== 0,
  ),
  0,
);
assert.equal(
  await cache.read(
    "failed",
    new AbortController().signal,
    unavailable,
    (v) => v !== 0,
  ),
  0,
);
assert.equal(
  failedReads,
  2,
  "failed-source values are never held for the successful-data TTL",
);
cache.clear();
console.log(
  "Owned public reads coalesce, preserve independent callers, cancel and recover without failed-cache poisoning.",
);
