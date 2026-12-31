import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../types/worldMemory';
import { COUNTRY_INDICATORS, WORLD_BANK_COUNTRIES_URL, countryIndicatorTable, worldBankIndicatorUrl, type CountryIndicator } from '../runtime/countryIndicators';
import { datasetExportNote, datasetLicenceTerms } from '../contracts/datasetLicences';
import { canonicalObjectId } from '../../../platform/memory/server/identity/canonicalObjectId';
import { countryCanonicalKey, countryCode, countryCodeIdentifiers } from '../../../shared/countryIdentity';
import type { ProxiedFeedCache } from './proxiedFeedCache';
import { yieldToForeground } from '../../../server/foregroundPriority';

/** World Bank country figures into Unified Memory (hierarchy contract docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md).
 *
 * - One source and one dataset-revision record per publisher revision (`lastupdated`), with its licence, coverage and
 *   the hash of the two answers as received. Reading the same revision again updates that record.
 * - Each country in the World Bank list is its own place record, keyed by its ISO 3166-1 alpha-3 code (the two World
 *   Bank codes that are not ISO codes keep a World Bank key). A country record another producer owns is referenced,
 *   never rewritten.
 * - Each figure attaches to the country it describes: a `describes` link from the dataset revision to the country,
 *   carrying value, unit, period and how it may be combined. A country without a value gets no link; nothing is
 *   filled in. Nothing is copied to a parent or a child.
 * - World Bank regions and income groups are groupings (`member_of`, scheme `grouping`): many per country, never
 *   summed. A changed membership closes the old link on the day the change was seen and opens a new one.
 * The answers come from the proxied-feed cache, so retention never calls the provider again. */

type Store = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject'
  | 'linkAdmittedWorldMemoryHierarchy' | 'readWorldMemoryHierarchyLinks' | 'closeWorldMemoryHierarchyLink'>;

export const WORLD_DATASET_RECORD_CONTRACT = 'world-dataset-revision/v1';
/** World Bank economy codes with no alpha-3 country code of any kind (Channel Islands). Kosovo's XKX is a user-assigned
 * code the registries share (shared/countryIdentity.ts). */
const NO_COUNTRY_CODE = new Set(['CHI']);
export const worldBankCountryCode = (code: string) => countryCode({ alpha3: NO_COUNTRY_CODE.has(code) ? null : code, registry: 'worldbank', code });
const GROUPINGS = [
  { field: 'region', kind: 'world_bank_region', noun: 'World Bank region', skip: new Set<string>() },
  { field: 'incomeLevel', kind: 'world_bank_income_group', noun: 'World Bank income group', skip: new Set(['INX']) },
] as const;

/** The same derivation the Memory store uses for a record created from its key, so a record can be found by key. */
export const memoryObjectIdForKey = canonicalObjectId;
/** One record per country whichever registry writes first: the ISO key (shared/countryIdentity.ts). */
export const countryRecordKey = (code: string) => countryCanonicalKey(worldBankCountryCode(code));
export const worldBankGroupingKey = (code: string) => `registry:worldbank:${code}`;
export const datasetRevisionKey = (datasetId: string, revision: string) => `world-dataset:${datasetId}:${revision}`;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const record = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};

interface CountryRow { code: string; iso2: string | null; name: string; capital: { name: string; lat: number; lng: number } | null;
  groupings: Array<{ kind: string; noun: string; code: string; name: string }>; value: number | null; period: string | null }

/** The two answers, checked by the same parser the map uses, joined per country. */
export function parseWorldBankAnswers(indicator: CountryIndicator, valuesText: string, placesText: string, retrievedAt: string) {
  const joined = `${valuesText}\n${placesText}`;
  const built = countryIndicatorTable(indicator, valuesText, placesText, retrievedAt, { bytes: Buffer.byteLength(joined), sha256: sha256(joined) });
  const places = (JSON.parse(placesText)[1] as unknown[]).map(record);
  const values = new Map((JSON.parse(valuesText)[1] as unknown[]).map(record).map(row => [String(row.countryiso3code || ''), row]));
  const countries: CountryRow[] = places.filter(row => row.id && String(record(row.region).value || '').trim() !== 'Aggregates').map(row => {
    const code = String(row.id).toUpperCase(), found = values.get(code);
    const has = typeof found?.value === 'number' && Number.isFinite(found.value);
    const lat = Number(row.latitude), lng = Number(row.longitude);
    const iso2 = /^[A-Z]{2}$/.test(String(row.iso2Code || '')) && worldBankCountryCode(code).kind === 'iso' ? String(row.iso2Code) : null;
    return { code, iso2, name: String(row.name || code).trim(),
      capital: row.latitude !== '' && row.longitude !== '' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { name: String(row.capitalCity || '').trim(), lat, lng } : null,
      groupings: GROUPINGS.flatMap(grouping => {
        const value = record(row[grouping.field]), id = String(value.id || '').trim();
        return /^[A-Z0-9]{2,4}$/.test(id) && !grouping.skip.has(id) && String(value.value || '').trim() ? [{ kind: grouping.kind, noun: grouping.noun, code: id, name: String(value.value).trim() }] : [];
      }),
      value: has ? Number(found!.value) : null, period: has && found!.date ? String(found!.date) : null };
  }).filter(row => /^[A-Z0-9]{3}$/.test(row.code));
  return { ...built, countries, original: { bytes: Buffer.byteLength(joined), sha256: sha256(joined) } };
}

export interface WorldBankRetention { status: 'kept'; sourceId: string; datasetObjectId: string; countries: number; described: number; withoutValue: number;
  groupings: { linked: number; disputed: number; unresolved: number; refused: number; closed: number }; replayed: boolean }

/** Slices: places in chunks of 60, memberships in chunks of 40, then the dataset record with its figures. Between slices
 * the work waits for view requests (`yieldToForeground`), so the server never stalls for the whole write (about 1 s for
 * 217 countries on an isolated store). The dataset record is written last: if it exists, every earlier slice finished,
 * which is what lets an unchanged revision be skipped safely. */
export async function retainWorldBankRevision(store: Store, input: { indicator: CountryIndicator; valuesText: string; placesText: string; retrievedAt: string },
  pause: () => Promise<void> = () => yieldToForeground()): Promise<WorldBankRetention | { status: 'withdrawn'; datasetKey: string }> {
  const { indicator } = input;
  const parsed = parseWorldBankAnswers(indicator, input.valuesText, input.placesText, input.retrievedAt);
  const { dataset, countries } = parsed;
  const licence = datasetLicenceTerms(dataset.licence);
  const datasetKey = datasetRevisionKey(dataset.datasetId, dataset.revision);
  const kept = store.getWorldMemoryObject(memoryObjectIdForKey(datasetKey), true);
  // A revision the operator deleted stays deleted: reading it again never brings it back.
  if (kept?.deletedAt) return { status: 'withdrawn' as const, datasetKey };
  // The same answers read again (after a restart, or when the cache refreshes) are not written again: the record keeps
  // its first retrieval time. Changed answers for the same revision update it.
  if (kept && (kept.metadata?.original as { sha256?: string } | undefined)?.sha256 === parsed.original.sha256 && typeof kept.metadata.originSourceId === 'string') {
    const described = countries.filter(country => country.value !== null).length;
    return { status: 'kept' as const, sourceId: kept.metadata.originSourceId, datasetObjectId: kept.id, countries: countries.length, described, withoutValue: countries.length - described,
      groupings: { linked: 0, disputed: 0, unresolved: 0, refused: 0, closed: 0 }, replayed: true };
  }
  const summary = `World Development Indicators: ${indicator.label} (${indicator.unit}), the latest value for each country`
    + `${dataset.observed.from ? `, from ${dataset.observed.from}${dataset.observed.to !== dataset.observed.from ? ` to ${dataset.observed.to}` : ''}` : ''}. `
    + `${dataset.coverage.withValue} of ${dataset.coverage.places} countries have a value; publisher revision ${dataset.revision}. ${datasetExportNote(licence)}`;
  const text = [summary, `Publisher: ${dataset.attribution}. Licence: ${licence.name} ${licence.url}.`,
    `Read at ${dataset.retrievedAt} from ${dataset.sourceUrl} and ${dataset.placesSourceUrl}. SHA-256 of both answers as received: ${parsed.original.sha256}.`,
    '', 'Table:', parsed.table.inputText, 'Indicator answer as received:', input.valuesText, '', 'Country list answer as received:', input.placesText].join('\n');
  const revisionKey = `${dataset.datasetId}:${dataset.revision}:${parsed.original.sha256.slice(0, 16)}`;
  const ingress = store.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `world-dataset:${revisionKey}`,
    producerId: 'world-dataset-intake', originClass: 'raw_observation',
    packet: { id: datasetKey, title: `${indicator.label} · World Bank revision ${dataset.revision}`, sourceApp: 'world-map', sourceKind: 'dataset_import', scopeKey: dataset.datasetId,
      sensitivity: 'public', text, tags: ['world-dataset', 'world-bank', indicator.code], labels: ['World Map', 'Dataset revision', indicator.label],
      metadata: { schemaVersion: 1, recordContract: WORLD_DATASET_RECORD_CONTRACT, dataset, licenceTerms: licence, original: parsed.original, publishedAt: dataset.retrievedAt,
        provenance: { source: dataset.attribution, licence: licence.name } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('The World Bank revision did not receive a Memory source receipt.');
  const commit = (part: string, objects: WorldMemoryPromotionObjectInput[], relations: WorldMemoryPromotionRelationInput[]) =>
    store.commitWorldMemoryPromotionBatch({ producerId: 'world-dataset-project', originSourceId: sourceId, idempotencyKey: `world-dataset-project:${revisionKey}:${part}`, objects, relations }, { clientSubmission: false });

  // 1. Places. Each revision supports every country it lists. A country another registry admitted first (GeoNames) keeps
  // its label, kind and review state: this registry adds its code, its name as an alias, a `worldBank` block and its
  // source. One record per country in either order; never a second record, never a name match.
  const places: WorldMemoryPromotionObjectInput[] = [];
  const countryId = new Map<string, string>(), groupingId = new Map<string, string>(), pending = new Map<string, { code: string; kind: 'country' | 'grouping' }>();
  for (const country of countries) {
    const code = worldBankCountryCode(country.code), key = countryCanonicalKey(code), existing = store.getWorldMemoryObject(canonicalObjectId(key), true);
    if (existing?.deletedAt) continue;
    const ref = 'country:' + country.code;
    pending.set(ref, { code: country.code, kind: 'country' });
    const identifiers = { worldbank: country.code, ...countryCodeIdentifiers(code, country.iso2) };
    const worldBank = { code: country.code, name: country.name, ...(country.capital ? { capital: country.capital } : {}), licence: licence.name, listedAt: dataset.retrievedAt };
    places.push({ clientRef: ref, object: existing
      ? { canonicalKey: key, kind: existing.kind, subtype: existing.subtype, displayLabel: existing.displayLabel, aliases: existing.displayLabel !== country.name ? [country.name] : [],
          identifiers, metadata: { level: 'country', worldBank } }
      : { canonicalKey: key, kind: 'location', subtype: 'country', displayLabel: country.name, identifiers, sensitivity: 'public', epistemicClass: 'registry_record',
          metadata: { sourceApp: 'world-map', originSourceId: sourceId, level: 'country', registry: 'worldbank', registryLicence: licence.name, worldBank,
            ...(country.capital ? { placement: 'capital' } : {}) } } });
  }
  const groupingSeen = new Set<string>();
  for (const country of countries) for (const grouping of country.groupings) {
    if (groupingSeen.has(grouping.code)) continue;
    groupingSeen.add(grouping.code);
    if (store.getWorldMemoryObject(memoryObjectIdForKey(worldBankGroupingKey(grouping.code)), true)?.deletedAt) continue;
    const ref = 'grouping:' + grouping.code;
    pending.set(ref, { code: grouping.code, kind: 'grouping' });
    places.push({ clientRef: ref, object: { canonicalKey: worldBankGroupingKey(grouping.code), kind: 'entity', subtype: 'country_grouping',
      displayLabel: `${grouping.name} (${grouping.noun})`, identifiers: { worldbank: grouping.code }, sensitivity: 'public', epistemicClass: 'registry_record',
      metadata: { sourceApp: 'world-map', originSourceId: sourceId, registry: 'worldbank', groupingKind: grouping.kind,
        note: 'A World Bank grouping. Members overlap with other groupings and are never summed.' } } });
  }
  for (let index = 0; index < places.length; index += 60) {
    await pause();
    for (const entry of commit(`places:${index / 60}`, places.slice(index, index + 60), []).objects) {
      const placed = pending.get(entry.clientRef);
      if (placed) (placed.kind === 'country' ? countryId : groupingId).set(placed.code, entry.object.id);
    }
  }

  // 2. Memberships through the hierarchy writer: sourced, reviewable, and closed (not edited) when the list changes.
  const groupings = { linked: 0, disputed: 0, unresolved: 0, refused: 0, closed: 0 };
  const seenOn = dataset.retrievedAt.slice(0, 10);
  const claims: Array<{ childId: string; parentId: string; grouping: CountryRow['groupings'][number]; validFrom: string | null }> = [];
  for (const country of countries) {
    const childId = countryId.get(country.code);
    if (!childId) continue;
    const current = store.readWorldMemoryHierarchyLinks(childId, { direction: 'parents', schemes: ['grouping'], limit: 50 }).links;
    for (const grouping of country.groupings) {
      const parentId = groupingId.get(grouping.code);
      if (!parentId) continue;
      // An existing membership gets this revision as another supporting source, with its own window unchanged.
      const held = current.find(link => link.parentId === parentId);
      if (held) { claims.push({ childId, parentId, grouping, validFrom: held.validFrom }); continue; }
      const replaced = current.filter(link => link.current && link.parentId !== parentId && store.getWorldMemoryObject(link.parentId)?.metadata?.groupingKind === grouping.kind);
      for (const link of replaced) {
        store.closeWorldMemoryHierarchyLink({ relationId: link.relationId, validTo: seenOn, reason: `The World Bank country list read on ${seenOn} lists ${country.code} in ${grouping.name}. The date is when the change was seen, not when it was made.` });
        groupings.closed += 1;
      }
      claims.push({ childId, parentId, grouping, validFrom: replaced.length ? seenOn : null });
    }
  }
  for (let index = 0; index < claims.length; index += 40) {
    await pause();
    const outcomes = store.linkAdmittedWorldMemoryHierarchy(claims.slice(index, index + 40).map(claim => ({ childId: claim.childId, parent: { objectId: claim.parentId }, scheme: 'grouping',
      sourceId, basis: 'registry' as const, validFrom: claim.validFrom, evidence: [{ registry: 'worldbank', file: WORLD_BANK_COUNTRIES_URL, field: claim.grouping.kind, value: claim.grouping.code }],
      registryRecord: { namespace: 'worldbank', child: claim.childId, grouping: claim.grouping.code } })));
    for (const outcome of outcomes) groupings[outcome.status] += 1;
  }

  // 3. Last: the dataset-revision record and each figure on the country it describes.
  const figures: WorldMemoryPromotionRelationInput[] = [];
  for (const country of countries) {
    const target = countryId.get(country.code);
    if (country.value === null || !target) continue;
    figures.push({ clientRef: 'describes:' + country.code, sourceRef: 'dataset', targetRef: target, relation: { relationType: 'describes',
      description: `${indicator.label}, ${country.period || 'period not stated'}: ${country.value.toLocaleString('en-US')} ${indicator.unit} (World Bank revision ${dataset.revision}).`,
      evidence: [{ text: `World Bank ${indicator.code} for ${country.code}: ${country.value} (${country.period || 'no period'})` }],
      metadata: { sourceApp: 'world-map', basis: 'publisher_value', describes: { level: 'country', code: country.code },
        observation: { measure: indicator.code, label: indicator.label, value: country.value, unit: indicator.unit, period: country.period, aggregation: indicator.aggregation,
          datasetId: dataset.datasetId, revision: dataset.revision } } } });
  }
  await pause();
  const final = commit('dataset', [{ clientRef: 'dataset', object: { canonicalKey: datasetKey, kind: 'dataset', subtype: 'dataset_revision', displayLabel: `${indicator.label} · World Bank revision ${dataset.revision}`,
    description: summary, sensitivity: 'public', epistemicClass: 'source_observation', identifiers: { worldbankIndicator: indicator.code },
    metadata: { sourceApp: 'world-map', originSourceId: sourceId, recordContract: WORLD_DATASET_RECORD_CONTRACT, dataset, licenceTerms: licence,
      measure: { key: indicator.code, label: indicator.label, unit: indicator.unit, aggregation: indicator.aggregation }, coverage: dataset.coverage, original: parsed.original } } }], figures);
  const datasetObjectId = final.objects.find(entry => entry.clientRef === 'dataset')?.object.id;
  if (!datasetObjectId) throw Error('The World Bank revision record was not admitted.');
  return { status: 'kept' as const, sourceId, datasetObjectId, countries: countries.length, described: figures.length, withoutValue: countries.length - figures.length, groupings, replayed: Boolean((final as any).replayed) };
}

/** Retains each World Bank revision once, from the answers the feed cache already holds, after they were served. */
export function createWorldBankRetention(store: () => Store, cache: Pick<ProxiedFeedCache, 'peek'>, log: (message: string) => void = message => console.info(message)) {
  const done = new Set<string>();
  let scheduled = false, running = false, again = false;
  const run = async () => {
    scheduled = false;
    if (running) { again = true; return; }
    running = true;
    try { do { again = false; await retainHeld(); } while (again); } finally { running = false; }
  };
  const retainHeld = async () => {
    const places = cache.peek(WORLD_BANK_COUNTRIES_URL);
    if (!places) return;
    for (const indicator of COUNTRY_INDICATORS) {
      const values = cache.peek(worldBankIndicatorUrl(indicator.code));
      if (!values) continue;
      const key = `${indicator.code}:${sha256(values.body + '\n' + places.body)}`;
      if (done.has(key)) continue;
      done.add(key);
      try {
        const result = await retainWorldBankRevision(store(), { indicator, valuesText: values.body, placesText: places.body, retrievedAt: new Date(Math.min(values.fetchedAt, places.fetchedAt)).toISOString() });
        log(result.status === 'withdrawn' ? `World Bank ${indicator.code}: this revision was deleted from Unified Memory, so it is not kept again.`
          : `World Bank ${indicator.code} kept in Unified Memory: ${result.described} countries described, ${result.withoutValue} without a value${result.replayed ? ' (unchanged)' : ''}.`);
      } catch (error) {
        done.delete(key);
        console.warn(`World Bank ${indicator.code} was not kept in Unified Memory:`, error instanceof Error ? error.message : error);
      }
    }
  };
  return (url: string) => {
    if (!url.startsWith('https://api.worldbank.org/') || scheduled) return;
    scheduled = true;
    // After the answer has been sent: the map never waits for Memory.
    setImmediate(() => { void run(); });
  };
}
