import Parser from "rss-parser";
import { REGIONAL_NORTH_AMERICA_NEWS_SOURCES } from "../src/features/global-feed/server/ingestion/sources/regionalNorthAmericaNewsSources";

const parser = new Parser();
const concurrency = 8;
let cursor = 0;
const results: Array<{ id: string; ok: boolean; count: number; error?: string }> = [];

const workers = Array.from({ length: concurrency }, async () => {
  while (cursor < REGIONAL_NORTH_AMERICA_NEWS_SOURCES.length) {
    const index = cursor++;
    const source = REGIONAL_NORTH_AMERICA_NEWS_SOURCES[index];
    try {
      const response = await fetch(source.url, {
        signal: AbortSignal.timeout(12_000),
        headers: { "User-Agent": "GodsEyeNewsHealth/1.0" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const feed = await parser.parseString(await response.text());
      const count = feed.items?.length || 0;
      results[index] = { id: source.id, ok: count > 0, count, error: count > 0 ? undefined : "empty feed" };
    } catch (error) {
      results[index] = {
        id: source.id,
        ok: false,
        count: 0,
        error: error instanceof Error ? error.message : "failed",
      };
    }
  }
});

await Promise.all(workers);
const failed = results.filter((result) => !result.ok);
console.log(JSON.stringify({
  checked: results.length,
  healthy: results.length - failed.length,
  failed,
}, null, 2));
if (failed.length) process.exitCode = 1;
