import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../types/worldMemory';
import type { CyberIndicator } from './cyberIndicators';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const SOURCE_NAME = { feodo: 'Feodo Tracker (abuse.ch)', tweetfeed: 'TweetFeed' } as const;

/** Public threat indicators into Unified Memory (owner, 24 Nov 2026: "everything should be fed into unified memory").
 * One source per slice, one canonical record per indicator (`cyber-indicator:{type}:{value}`; a listing, not an
 * observed attack) and, for TweetFeed, one record per reporting researcher's X account linked by `reported_by`.
 * The values are stored as published; the app shows them defanged. Callers pass at most 50 indicators per slice. */
export function retainCyberIndicators(memory: IntelRuntimeStore, indicators: CyberIndicator[]) {
  if (!indicators.length) return 0;
  const hash = digest(indicators.map((item) => item.id).sort());
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `cyber-indicators:${hash}`, producerId: 'cyber-indicator-intake', originClass: 'raw_observation',
    packet: { id: `cyber-indicators:${hash}`, title: 'Public threat indicators', sourceApp: 'world-map', sourceKind: 'feed_item', scopeKey: 'cyber',
      sensitivity: 'public', text: `Public threat-indicator listings (TweetFeed and Feodo Tracker, CC0). Listings and researcher reports, not observed attacks.\n\n${indicators.map((item) => `${item.firstSeen.slice(0, 16).replace('T', ' ')} · ${SOURCE_NAME[item.source]} · ${item.type} · ${item.value}${item.labels.length ? ' · ' + item.labels.join(' ') : ''}${item.reporter ? ' · ' + item.reporter : ''}${item.country ? ' · hosted in ' + item.country : ''}`).join('\n')}`,
      tags: ['cyber', 'threat-indicator'], labels: ['Threat indicator', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'public_indicator_listing', keys: indicators.map((item) => item.id), provenance: { source: [...new Set(indicators.map((item) => SOURCE_NAME[item.source]))].join(', '), licence: 'CC0' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('Threat indicators did not receive a Memory source receipt.');
  const objects: WorldMemoryPromotionObjectInput[] = [], relations: WorldMemoryPromotionRelationInput[] = [], reporters = new Set<string>();
  for (const item of indicators) {
    const ref = 'indicator:' + item.id;
    objects.push({ clientRef: ref, object: { canonicalKey: `cyber-indicator:${item.type}:${item.value}`.slice(0, 400), kind: 'evidence', subtype: 'threat_indicator',
      displayLabel: `${item.type.toUpperCase()} ${item.value}`.slice(0, 220),
      description: `${item.source === 'feodo' ? `Botnet command-and-control server listed by Feodo Tracker${item.labels.length ? ` (${item.labels.join(', ')})` : ''}${item.country ? `, hosted in ${item.country}` : ''}${item.network ? ` on ${item.network}` : ''}` : `Indicator a researcher posted on X${item.reporter ? ` (${item.reporter})` : ''}${item.labels.length ? `, tagged ${item.labels.join(' ')}` : ''}`}. First seen ${item.firstSeen}. A listing, not an observed attack.`,
      epistemicClass: 'source_observation', sensitivity: 'public',
      metadata: { sourceApp: 'world-map', originSourceId: sourceId, indicatorType: item.type, value: item.value, labels: item.labels, firstSeen: item.firstSeen, lastSeen: item.lastSeen, country: item.country, network: item.network, status: item.status,
        reference: item.reference, provenance: { source: SOURCE_NAME[item.source], licence: 'CC0' } } } });
    if (item.reporter) {
      const reporterRef = 'reporter:' + item.reporter.toLowerCase();
      if (!reporters.has(reporterRef)) {
        reporters.add(reporterRef);
        objects.push({ clientRef: reporterRef, object: { canonicalKey: `social-account:x:${item.reporter.toLowerCase()}`, kind: 'entity', subtype: 'online_account',
          displayLabel: `${item.reporter} on X`, description: `An X account (${item.reporter}) that posted threat indicators collected by TweetFeed.`, epistemicClass: 'source_observation', sensitivity: 'public',
          metadata: { sourceApp: 'world-map', originSourceId: sourceId, platform: 'x', url: `https://x.com/${item.reporter.replace(/^@/, '')}` } } });
      }
      relations.push({ clientRef: 'reported:' + item.id, sourceRef: ref, targetRef: reporterRef, relation: { relationType: 'reported_by',
        description: `${item.reporter} posted this indicator.`, evidence: [{ text: `TweetFeed: ${item.reference || 'post link not given'}` }], metadata: { basis: 'public_listing', sourceApp: 'world-map' } } });
    }
  }
  memory.commitWorldMemoryPromotionBatch({ producerId: 'cyber-indicator-project', originSourceId: sourceId, idempotencyKey: `cyber-indicator-project:${hash}`, objects, relations }, { clientSubmission: false });
  return indicators.length;
}
