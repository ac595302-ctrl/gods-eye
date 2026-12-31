import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { memoryIdentityPicture, type IdentityPictureRecord } from '../src/shared/memoryIdentityPicture';

const base: IdentityPictureRecord = {
  id: 'record-one', kind: 'entity', subtype: 'organization', canonicalKey: 'reader-mention:source-only',
  identifiers: {}, metadata: {}, sensitivity: 'public', reviewStatus: 'unreviewed', quarantineStatus: 'clear',
};
const actorScope = createHash('sha256').update(JSON.stringify(['', ''])).digest('hex').slice(0, 16);
const actorKey = 'news-actor:' + createHash('sha256').update(JSON.stringify(['article-actor:anthropic', actorScope])).digest('hex');
const anthropic = { ...base, canonicalKey: actorKey, metadata: { identityAuthority: 'curated_context', identityPolicy: 'source-actor-mentions/v1' } };
assert.equal(memoryIdentityPicture(anthropic)?.src, '/asset-identities/anthropic.png');
assert.equal(memoryIdentityPicture({ ...base, identifiers: { wikidata: 'Q116758847' } })?.src, '/asset-identities/anthropic.png');
assert.equal(memoryIdentityPicture({ ...base, identifiers: { domain: 'anthropic.com' } })?.src, '/asset-identities/anthropic.png');
assert.equal(memoryIdentityPicture({ ...base, identifiers: { wikidata: 'Q118876059' }, metadata: {} })?.kind, 'logo', 'a different QID cannot use the Anthropic asset');
assert.equal(memoryIdentityPicture({ ...anthropic, identifiers: { wikidata: 'Q118876059' } }), undefined, 'conflicting identities abstain');
assert.equal(memoryIdentityPicture({ ...base, metadata: { logo: 'https://www.anthropic.com/images/icons/apple-touch-icon.png' } }), undefined, 'an arbitrary image field proves no identity');
assert.equal(memoryIdentityPicture({ ...anthropic, sensitivity: 'sensitive' }), undefined);
assert.equal(memoryIdentityPicture({ ...anthropic, metadata: { ...anthropic.metadata, sourceApp: 'gmail' } }), undefined);
assert.equal(memoryIdentityPicture({ ...anthropic, reviewStatus: 'rejected' }), undefined);
assert.equal(memoryIdentityPicture({ ...anthropic, quarantineStatus: 'quarantined' }), undefined);
assert.equal(memoryIdentityPicture({ ...anthropic, deletedAt: '2026-12-28' }), undefined);

const sports = (key: string, logo: string, abbreviation?: string): IdentityPictureRecord => ({ ...base, canonicalKey: `sports-team:espn:${key}`, identifiers: { espnTeam: key },
  metadata: { sourceApp: 'global-feed', feature: 'sports-desk', provider: 'ESPN', endpoint: 'hockey/nhl', organizationKind: 'sports_team', logo, abbreviation } });
for (const [id, qid, file] of [['25', 'Q192751', 'nhl-anaheim-ducks'], ['14', 'Q203013', 'nhl-ottawa-senators'], ['17', 'Q206297', 'nhl-colorado-avalanche']]) {
  const team = sports(`hockey/nhl:${id}`, '');
  assert.equal(memoryIdentityPicture(team)?.src, `/asset-identities/${file}.png`, 'verified team id gets a stable bundled logo even offline');
  assert.equal(memoryIdentityPicture({ ...base, identifiers: { wikidata: qid } })?.src, `/asset-identities/${file}.png`);
  assert.equal(memoryIdentityPicture({ ...team, canonicalKey: 'reader-mention:other', identifiers: {}, metadata: {} }), undefined, 'a name-only sports mention does not assert an identity');
}
const stats = sports('hockey/nhl:30', 'https://a.espncdn.com/i/teamlogos/nhl/500-dark/min.png', 'MIN');
const valid = memoryIdentityPicture(stats);
assert.equal(valid?.kind, 'logo');
assert.equal(valid?.src, '/api/connectors/research/image?url=https%3A%2F%2Fa.espncdn.com%2Fi%2Fteamlogos%2Fnhl%2F500-dark%2Fmin.png&size=small');
for (const bad of ['https://evil.example/i/teamlogos/nhl/500-dark/min.png', 'https://a.espncdn.com/i/teamlogos/nba/500/min.png', 'https://a.espncdn.com/i/teamlogos/nhl/500-dark/ott.png', 'https://a.espncdn.com/i/teamlogos/nhl/500/min.png?q=private']) {
  assert.equal(memoryIdentityPicture({ ...stats, metadata: { ...stats.metadata, logo: bad } }), undefined);
}
assert.equal(memoryIdentityPicture({ ...stats, identifiers: { espnTeam: 'hockey/nhl:29' } }), undefined);
const person: IdentityPictureRecord = { ...base, subtype: 'person', identifiers: { wikidata: 'Q42' } };
assert.deepEqual(memoryIdentityPicture(person), { src: '/api/neural-map/records/picture/record-one?kept=1', kind: 'photo', source: 'Wikidata · retained Commons image', resolve: true });
assert.equal(memoryIdentityPicture({ ...person, sensitivity: 'internal' }), undefined, 'public people only');
assert.equal(memoryIdentityPicture({ ...person, identifiers: {}, metadata: { imageUrl: 'https://news.example/portrait.jpg' } }), undefined, 'a news picture cannot be an identity portrait');
const athlete: IdentityPictureRecord = { ...base, subtype: 'person', canonicalKey: 'sports-athlete:espn:hockey/nhl:123', identifiers: { espnAthlete: 'hockey/nhl:123' }, metadata: {
  sourceApp: 'global-feed', feature: 'sports-desk', provider: 'ESPN', endpoint: 'hockey/nhl', headshot: 'https://a.espncdn.com/i/headshots/nhl/players/full/123.png',
} };
assert.equal(memoryIdentityPicture(athlete)?.kind, 'photo');
assert.equal(memoryIdentityPicture({ ...athlete, metadata: { ...athlete.metadata, headshot: 'https://a.espncdn.com/i/headshots/nhl/players/full/124.png' } }), undefined, 'the headshot ID must be the athlete ID');
const issuer: IdentityPictureRecord = { ...base, sensitivity: 'internal', canonicalKey: 'market-issuer:stock-desk:AAPL', identifiers: { providerIssuerSymbol: 'stock-desk:AAPL' }, metadata: { sourceApp: 'stock-desk' } };
assert.equal(memoryIdentityPicture(issuer)?.src, '/asset-identities/aapl.ico');
assert.equal(memoryIdentityPicture({ ...issuer, identifiers: { providerIssuerSymbol: 'stock-desk:MSFT' } }), undefined);

const manifest = JSON.parse(readFileSync('public/asset-identities/organization-provenance.json', 'utf8'));
assert.equal(manifest.icons.length, 4);
for (const icon of manifest.icons) {
  const bytes = readFileSync(`public/asset-identities/${icon.file}`);
  assert.equal(bytes.length, icon.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), icon.sha256);
  assert.match(icon.source, /^https:\/\//);
  assert.match(icon.referenceIdentity, /^https:\/\/www\.wikidata\.org\/wiki\/Q\d+$/);
}
console.log('library identity pictures ok');
