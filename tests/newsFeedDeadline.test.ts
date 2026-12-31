import assert from "node:assert/strict";
import {
  fetchNewsFeed,
  clearNewsFeedClientForTests,
  getNewsFeedClientStatsForTests,
} from "../src/utils/newsFeedClient";
const originalFetch = globalThis.fetch,
  realTimeout = globalThis.setTimeout;
let fireDeadline!: () => void;
try {
  clearNewsFeedClientForTests();
  globalThis.setTimeout = ((callback: () => void, milliseconds: number) => {
    if (milliseconds === 25_000) {
      fireDeadline = callback;
      return 0 as any;
    }
    return realTimeout(callback, milliseconds);
  }) as typeof setTimeout;
  globalThis.fetch = (() => new Promise<Response>(() => {})) as typeof fetch;
  const hung = fetchNewsFeed("/api/news/feed?topic=HUNG-TRANSPORT");
  const follower = fetchNewsFeed("/api/news/feed?topic=HUNG-TRANSPORT");
  const results = [
    assert.rejects(hung, { name: "TimeoutError" }),
    assert.rejects(follower, { name: "TimeoutError" }),
  ];
  fireDeadline();
  await Promise.all(results);
  assert.equal(getNewsFeedClientStatsForTests().inFlight, 0);
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response(
        JSON.stringify({ articles: [{ id: "retry-after-timeout" }] }),
        { status: 200 },
      ),
    )) as typeof fetch;
  assert.equal(
    (await fetchNewsFeed("/api/news/feed?topic=HUNG-TRANSPORT")).articles?.[0]
      ?.id,
    "retry-after-timeout",
  );
  console.log(
    "Shared feed deadlines release all callers and allow retry even if transport ignores abort.",
  );
} finally {
  globalThis.setTimeout = realTimeout;
  globalThis.fetch = originalFetch;
  clearNewsFeedClientForTests();
}
