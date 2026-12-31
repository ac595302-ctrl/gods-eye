import type { WorldMemoryObject } from '../types/worldMemory';
import { bundledAssetIdentityUrl } from './bundledAssetIdentity';
import { smallPictureUrl } from './smallPictureUrl';

export type IdentityPictureRecord = Pick<WorldMemoryObject, 'id' | 'canonicalKey' | 'kind' | 'subtype' | 'identifiers' | 'metadata' | 'sensitivity' | 'reviewStatus' | 'quarantineStatus' | 'deletedAt'>;
export type IdentityPicture = { src: string; kind: 'logo' | 'photo'; source: string; resolve?: boolean };

// Fixed public references and the matching official/provider marks. The bundled bytes, source URLs and SHA-256
// receipts are in public/asset-identities/organization-provenance.json. The news-actor key is the unscoped
// canonical key produced by newsActorProjection.ts for article-actor:anthropic. A display name is never a lookup key.
const ANTHROPIC_ACTOR = 'news-actor:6f42263dbed9d4fb753ff4f7aa7596dc56ee1bccc31379a0ce1a32eab6b6c533';
const TEAMS = [
  { espn: 'hockey/nhl:25', wikidata: 'Q192751', file: 'nhl-anaheim-ducks.png' },
  { espn: 'hockey/nhl:14', wikidata: 'Q203013', file: 'nhl-ottawa-senators.png' },
  { espn: 'hockey/nhl:17', wikidata: 'Q206297', file: 'nhl-colorado-avalanche.png' },
];
const PRIVATE_SOURCE = /gmail|mailbox|private|email/i;
const QID = /^Q[1-9][0-9]{0,11}$/;
const ID = /^[A-Za-z0-9_:.-]{4,160}$/;
const ESPN_KEY = /^([a-z0-9._-]+)\/([a-z0-9._-]+):(\d{1,12})$/;
const publicMedia = (url: string) => smallPictureUrl('/api/connectors/research/image?url=' + encodeURIComponent(url));

const bundledLogo = (file: string, source: string): IdentityPicture => ({ src: '/asset-identities/' + file, kind: 'logo', source });
const isOrganization = (record: IdentityPictureRecord) => ['organization', 'company'].includes(record.subtype);

/** Only approved media sources for the record's own structured identity. No label, alias, article image or arbitrary
 * metadata URL is used; a private or rejected record cannot inherit a public image. */
export function identityPictureEligible(record: IdentityPictureRecord) {
  const metadata = record.metadata || {};
  return record.kind === 'entity' && ['public', 'internal'].includes(record.sensitivity)
    && !record.deletedAt && record.quarantineStatus === 'clear' && !['rejected', 'merged'].includes(record.reviewStatus)
    && !PRIVATE_SOURCE.test([metadata.sourceApp, metadata.sourceKind, metadata.provider].filter(Boolean).join(' '));
}

/** ESPN's exact team/athlete records retain the link as returned by the provider. Only its image CDN and the
 * appropriate league and image class may cross the public image proxy. A person's path must carry the same athlete ID. */
function espnPicture(record: IdentityPictureRecord): IdentityPicture | undefined {
  const fields = record.metadata || {}, identifiers = record.identifiers || {};
  if (record.sensitivity !== 'public' || fields.sourceApp !== 'global-feed' || fields.feature !== 'sports-desk' || fields.provider !== 'ESPN') return;
  const team = isOrganization(record), type = team ? 'team' : 'athlete';
  const key = team ? identifiers.espnTeam : identifiers.espnAthlete;
  const parts = typeof key === 'string' && ESPN_KEY.exec(key);
  if (!parts || record.canonicalKey !== `sports-${type}:espn:${key}` || fields.endpoint !== `${parts[1]}/${parts[2]}`) return;
  if (team && fields.organizationKind !== 'sports_team') return;
  const value = team ? fields.logo : fields.headshot;
  if (typeof value !== 'string' || value.length > 400) return;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://a.espncdn.com' || url.username || url.password || url.search || url.hash) return;
    const route = url.pathname.split('/');
    const league = parts[2];
    if (team) {
      const valid = /^\/i\/teamlogos\/[a-z0-9._-]+\/500(?:-dark)?\/(?:scoreboard\/)?[a-z0-9_-]+\.png$/.test(url.pathname) && route[3] === league;
      // Soccer's ESPN team assets use the common soccer namespace and a provider team ID at the end.
      const soccer = parts[1] === 'soccer' && /^\/i\/teamlogos\/soccer\/500\/[0-9]+\.png$/.test(url.pathname) && route.at(-1) === `${parts[3]}.png`;
      if (!valid && !soccer) return;
      if (valid && typeof fields.abbreviation === 'string' && fields.abbreviation && route.at(-1) !== fields.abbreviation.toLowerCase() + '.png') return;
    } else if (!/^\/i\/headshots\/[a-z0-9._-]+\/players\/full\/\d+\.png$/.test(url.pathname)
      || route[3] !== league && !(parts[1] === 'soccer' && route[3] === 'soccer') || route.at(-1) !== `${parts[3]}.png`) return;
    return { src: publicMedia(url.href), kind: team ? 'logo' : 'photo', source: 'ESPN · retained sports profile' };
  } catch { return; }
}

/** Direct, bounded identity projection. The fallback Wikidata route is cache-only and keyed by the canonical object,
 * with no remote lookup on render; it shows the item's retained logo or portrait if available on this Mac. */
export function memoryIdentityPicture(record: IdentityPictureRecord): IdentityPicture | undefined {
  if (!identityPictureEligible(record)) return;
  const identifiers = record.identifiers || {}, metadata = record.metadata || {};
  const qid = identifiers.wikidata;
  if (isOrganization(record)) {
    const anthropicDomain = ['anthropic.com', 'www.anthropic.com'].includes(identifiers.domain || '');
    const newsActor = record.canonicalKey === ANTHROPIC_ACTOR && metadata.identityAuthority === 'curated_context' && metadata.identityPolicy === 'source-actor-mentions/v1';
    if (qid === 'Q116758847' || anthropicDomain || newsActor) {
      if ((qid && qid !== 'Q116758847') || identifiers.espnTeam) return;
      return bundledLogo('anthropic.png', 'Anthropic · official site');
    }
    const espnTeam = identifiers.espnTeam;
    const team = TEAMS.find(entry => entry.wikidata === qid || entry.espn === espnTeam && record.canonicalKey === 'sports-team:espn:' + entry.espn);
    if (team) {
      if ((qid && qid !== team.wikidata) || (espnTeam && espnTeam !== team.espn)) return;
      return bundledLogo(team.file, 'ESPN · league team listing');
    }
    const issuer = /^stock-desk:([A-Z0-9.^=-]{1,20})$/.exec(identifiers.providerIssuerSymbol || '');
    if (issuer && metadata.sourceApp === 'stock-desk' && record.canonicalKey === 'market-issuer:stock-desk:' + issuer[1]) {
      const src = bundledAssetIdentityUrl(issuer[1]);
      if (src) return { src, kind: 'logo', source: 'Official issuer mark · Stock Desk' };
    }
  }
  if (record.subtype === 'market_instrument' && identifiers.namespace === 'stock-desk' && identifiers.symbol && record.canonicalKey === 'market-symbol:stock-desk:' + identifiers.symbol && metadata.sourceApp === 'stock-desk') {
    const src = bundledAssetIdentityUrl(identifiers.symbol);
    if (src) return { src, kind: 'logo', source: 'Official issuer mark · Stock Desk' };
  }
  if (!isOrganization(record) && record.subtype !== 'person') return;
  if (record.subtype === 'person' && record.sensitivity !== 'public') return;
  const espn = espnPicture(record);
  if (espn) return espn;
  if (typeof qid === 'string' && QID.test(qid) && ID.test(record.id)) {
    return { src: `/api/neural-map/records/picture/${encodeURIComponent(record.id)}?kept=1`, kind: isOrganization(record) ? 'logo' : 'photo', source: 'Wikidata · retained Commons image', resolve: true };
  }
}
