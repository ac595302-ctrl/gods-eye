import assert from 'node:assert/strict';
import { buildAlcoDataSourceManifest, openSecretsRecordCount } from '../src/features/stock-desk/ui/lib/marketDataSources';

// F-039: OpenSecrets search links and scoped publisher articles were counted as data and
// marked the source live; so did any unrelated alternative data. Only a retrieved
// official record (the API org summary) is OpenSecrets data.
const state = (args: Parameters<typeof buildAlcoDataSourceManifest>[0]) =>
  buildAlcoDataSourceManifest(args).find(source => source.id === 'opensecrets-money-politics')!.state;
const linksAndArticles = { searchLinks: [{ label: 'Search', url: 'https://www.opensecrets.org/search?q=acme' }], newsPacket: { basis: 'publisher_reporting', articles: [{ title: 'Acme lobbying report' }] }, apiSummary: null };
assert.equal(openSecretsRecordCount(linksAndArticles), 0, 'links and publisher reporting are not records');
assert.equal(openSecretsRecordCount({ ...linksAndArticles, apiSummary: { crpId: 'D000000001' } }), 1);
assert.equal(openSecretsRecordCount(undefined), 0);
assert.notEqual(state({ hasOpenSecrets: false, hasAltData: true }), 'live', 'unrelated alternative data does not make OpenSecrets live');
assert.notEqual(state({ hasOpenSecrets: openSecretsRecordCount(linksAndArticles) > 0 }), 'live');
assert.equal(state({ hasOpenSecrets: true }), 'live', 'a retrieved org summary does');
// Every manifest caller uses the record rule, not links or article counts.
const fs = await import('node:fs');
for (const file of ['src/features/stock-desk/ui/components/AssetIntelSidebar.tsx', 'src/features/stock-desk/ui/lib/marketIntelligence.ts']) {
  const source = fs.readFileSync(file, 'utf8');
  assert.match(source, /hasOpenSecrets: openSecretsRecordCount\(/, file);
  assert.doesNotMatch(source, /hasAltData:[^\n]*openSecrets/, file + ' does not count OpenSecrets articles as alt data');
}
console.log('OpenSecrets is live only with a retrieved official record; links and publisher articles are not data.');
