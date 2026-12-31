import { UNIFIED_NEWS_SOURCES } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import {
  buildCanonicalNewsV5ProviderAudit,
  summarizeCanonicalNewsV5ProviderAudit,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5ProviderAudit';

const args = process.argv.slice(2);
const summaryMode = args.includes('--summary');
const limitIndex = args.indexOf('--family-limit');
const allowedArgs = new Set(['--summary', '--family-limit']);
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]!;
  if (!allowedArgs.has(arg) && index !== limitIndex + 1) {
    throw new Error(`Unknown provider audit argument: ${arg}.`);
  }
}
if (limitIndex >= 0 && !summaryMode) throw new Error('--family-limit requires --summary.');
if (limitIndex >= 0 && (limitIndex === args.length - 1 || args[limitIndex + 1]!.startsWith('--'))) {
  throw new Error('--family-limit requires an integer value.');
}
const familyLimit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : 20;

const audit = buildCanonicalNewsV5ProviderAudit(UNIFIED_NEWS_SOURCES.map((source) => ({
  id: source.id,
  name: source.name,
  url: source.url,
  tags: source.tags,
})));

// This is a bounded static/provider-boundary audit. It does not fetch feeds,
// invoke a provider, classify a live article, or mutate any database.
process.stdout.write(JSON.stringify(summaryMode
  ? summarizeCanonicalNewsV5ProviderAudit(audit, familyLimit)
  : { auditMode: 'static-provider-boundary', ...audit }, null, 2) + '\n');
