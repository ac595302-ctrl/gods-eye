import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  fetchUnifiedRssFeed,
  UNIFIED_NEWS_SOURCES,
} from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import {
  auditNewsSourceContract,
  representativeNewsSources,
  type NewsSourceContractResult,
} from '../src/features/global-feed/server/ingestion/sources/newsSourceContractAudit';

const outputFlag = process.argv.find((argument) => argument.startsWith('--output='));
const outputPath = resolve(process.cwd(), outputFlag?.slice('--output='.length) || 'artifacts/news-source-contract-audit.json');
const sources = representativeNewsSources(UNIFIED_NEWS_SOURCES);
const results: NewsSourceContractResult[] = new Array(sources.length);
let cursor = 0;
const workers = Array.from({ length: 4 }, async () => {
  while (cursor < sources.length) {
    const index = cursor++;
    results[index] = await auditNewsSourceContract(sources[index]!, (source) => fetchUnifiedRssFeed(source));
  }
});
await Promise.all(workers);

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  registryCount: UNIFIED_NEWS_SOURCES.length,
  representativeCount: results.length,
  methodology: 'One direct and one Google fallback per product topic where configured, each transport/media family, and known subscription-sensitive publishers.',
  summary: {
    feedAvailable: results.filter((result) => result.feedAvailable).length,
    renderedArticleAccess: results.filter((result) => result.renderedArticleAccess).length,
    thumbnailAvailable: results.filter((result) => result.thumbnailAvailable).length,
    paywalled: results.filter((result) => result.articleAccess === 'metered-or-paywalled').length,
    loginRequired: results.filter((result) => result.articleAccess === 'login-required').length,
    botChallenged: results.filter((result) => result.articleAccess === 'bot-challenged').length,
    unavailable: results.filter((result) => result.articleAccess === 'unavailable').length,
  },
  results,
};
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
console.error(`Wrote ${outputPath}`);
