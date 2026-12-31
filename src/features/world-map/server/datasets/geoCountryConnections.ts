import { createHash } from 'node:crypto';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { hierarchyRelationKey } from '../../../../platform/memory/server/hierarchy/hierarchyWrite';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { countryCanonicalKey, countryCode } from '../../../../shared/countryIdentity';
import { canonicalWorldMemoryRelationKey } from '../../../unified-memory/runtime/worldMemoryEngine';
import type { WorldMemoryRelation } from '../../../../types/worldMemory';
import { parseGeoNames } from '../../../../platform/memory/server/hierarchy/geonamesSeed';

/** GeoNames countryInfo.txt lists one continent code and a set of neighboring country codes per country.
 * Keep the registry's grouping and lateral observation distinct from administrative hierarchy and sovereign decisions. */
const CONTINENTS: Record<string, string> = { AF: 'Africa', AN: 'Antarctica', AS: 'Asia', EU: 'Europe', NA: 'North America', OC: 'Oceania', SA: 'South America' };
export const GEONAMES_COUNTRY_CONNECTION_VERSION = 1;
export const geoNamesContinentKey = (code: string) => `registry:geonames_continent:${code}`;
const relationId = (key: string) => `wmrel_${createHash('sha256').update(key).digest('hex').slice(0, 24)}`;
type Store = Pick<IntelRuntimeStore, 'getWorldMemoryObject' | 'getWorldMemoryRelation' | 'upsertWorldMemoryObject' | 'upsertWorldMemoryRelation' | 'linkWorldMemoryHierarchy' | 'readWorldMemoryHierarchyLinks' | 'closeWorldMemoryHierarchyLink' | 'inWorldMemoryTransaction'>;
const suppressed = (relation: WorldMemoryRelation | null) => Boolean(relation && (relation.status === 'rejected' || relation.quarantineStatus !== 'clear' || ['rejected','superseded'].includes(relation.epistemicStatus) || (relation.deletedAt && !['source_deleted', 'source_hard_deleted'].includes(relation.deletedReason || ''))));
export type CountryConnectionCounts = { countries: number; continents: number; memberships: number; borders: number; skipped: number };

export async function retainGeoNamesCountryConnections(store: Store, input: { text: string; sourceId: string; revision: string; retrievedAt: string }, options: { pause: () => Promise<void>; signal?: AbortSignal }) {
  const { text, sourceId, revision, retrievedAt } = input;
  const lines = text.split(/\r?\n/), countries = parseGeoNames({ countryInfo: text, admin1Codes: '' }).countries;
  const counts: CountryConnectionCounts = { countries: 0, continents: 0, memberships: 0, borders: 0, skipped: 0 };
  const byCode = new Map<string, { id: string; label: string; continent: string; line: number }>();
  const continentIds = new Map<string, string>();
  for (const country of countries) {
    const id = canonicalObjectId(countryCanonicalKey(countryCode({ alpha3: country.iso3, registry: 'geonames', code: country.geonameId })));
    const held = store.getWorldMemoryObject(id, true);
    if (!held || held.deletedAt || held.reviewStatus === 'rejected' || held.quarantineStatus !== 'clear') { counts.skipped++; continue; }
    byCode.set(country.iso2, { id: held.id, label: held.displayLabel, continent: country.continent, line: country.line });
  }
  counts.countries = byCode.size;
  for (const code of new Set([...byCode.values()].map(country => country.continent))) {
    if (options.signal?.aborted) return { complete: false, counts };
    if (!CONTINENTS[code]) continue;
    const canonicalKey = geoNamesContinentKey(code), existing = store.getWorldMemoryObject(canonicalObjectId(canonicalKey), true);
    if (existing?.deletedAt || existing?.reviewStatus === 'rejected') continue;
    const object = store.upsertWorldMemoryObject(existing ? { ...existing } : { canonicalKey, kind: 'location', subtype: 'continent', displayLabel: CONTINENTS[code],
      sensitivity: 'public', epistemicClass: 'registry_record', identifiers: { geonamesContinent: code },
      metadata: { sourceApp: 'world-map', registry: 'geonames', level: 'continent', basis: 'countryInfo.continent', registryLicence: 'CC BY 4.0' } }, { sourceId });
    continentIds.set(code, object.id); counts.continents++;
  }
  const entries = [...byCode.entries()];
  for (let index = 0; index < entries.length; index += 20) {
    if (options.signal?.aborted) return { complete: false, counts };
    await options.pause();
    store.inWorldMemoryTransaction(() => {
      for (const [code, country] of entries.slice(index, index + 20)) {
        const parentId = continentIds.get(country.continent);
        if (!parentId) continue;
        const current = store.readWorldMemoryHierarchyLinks(country.id, { direction: 'parents', schemes: ['grouping'], limit: 60 }).links;
        const previous = current.find(link => link.parentId === parentId && link.current);
        // A changed grouping is a new observed listing, with the old window retained.
        const prior = current.filter(link => link.parentId !== parentId && link.current && store.getWorldMemoryObject(link.parentId)?.canonicalKey.startsWith('registry:geonames_continent:'));
        const validFrom = previous?.validFrom || (prior.length ? retrievedAt : null);
        const key = hierarchyRelationKey('grouping', country.id, parentId, validFrom), relation = store.getWorldMemoryRelation(previous?.relationId || relationId(key), true);
        if (suppressed(relation)) continue;
        if (relation?.originSourceId === sourceId && !relation.deletedAt) { counts.memberships++; continue; }
        for (const priorLink of prior) store.closeWorldMemoryHierarchyLink({ relationId: priorLink.relationId, validTo: retrievedAt,
          reason: `The GeoNames countryInfo.txt revision read at ${retrievedAt} lists a different continent code for ${code}.` });
        store.linkWorldMemoryHierarchy({ childId: country.id, parentId, scheme: 'grouping', basis: 'registry', originSourceId: sourceId, level: 'country',
          validFrom, status: relation?.status === 'verified' ? 'verified' : 'draft', evidence: [{ text: `GeoNames countryInfo.txt line ${country.line}: country ${code}, continent ${country.continent}`, file: 'countryInfo.txt', line: country.line }],
          registryRecord: { namespace: 'geonames', countryCode: code, continentCode: country.continent, revision } });
        counts.memberships++;
      }
    });
  }
  const pairs = new Map<string, Array<{ code: string; neighbor: string; line: number }>>();
  for (const [code, country] of entries) for (const neighbor of (lines[country.line - 1]?.split('\t')[17] || '').split(',').map(word => word.trim())) {
    if (!byCode.has(neighbor) || !/^[A-Z]{2}$/.test(neighbor) || neighbor === code) continue;
    const key = [code, neighbor].sort().join(':');
    const existing = pairs.get(key) || [];
    if (!existing.some(item => item.code === code)) pairs.set(key, [...existing, { code, neighbor, line: country.line }]);
  }
  const borders = [...pairs.entries()];
  for (let index = 0; index < borders.length; index += 40) {
    if (options.signal?.aborted) return { complete: false, counts };
    await options.pause();
    store.inWorldMemoryTransaction(() => {
      for (const [pair, listed] of borders.slice(index, index + 40)) {
        const [left, right] = pair.split(':').map(code => byCode.get(code)!);
        if (left.id === right.id) continue;
        const relationKey = canonicalWorldMemoryRelationKey({ sourceObjectId: left.id, targetObjectId: right.id, relationType: 'borders', direction: 'symmetric' });
        const existing = store.getWorldMemoryRelation(relationId(relationKey), true);
        if (suppressed(existing)) continue;
        if (existing?.originSourceId === sourceId && !existing.deletedAt) { counts.borders++; continue; }
        store.upsertWorldMemoryRelation({ sourceObjectId: left.id, targetObjectId: right.id, relationType: 'borders', direction: 'symmetric',
          label: 'borders', description: `GeoNames countryInfo.txt lists ${left.label} and ${right.label} as neighboring countries or territories in revision ${revision}.`,
          status: existing?.status || 'draft', epistemicStatus: 'observed', validationStatus: 'valid', originSourceId: sourceId,
          evidence: listed.map(item => ({ text: `GeoNames countryInfo.txt line ${item.line}: ${item.code} lists ${item.neighbor} as a neighboring country.`, file: 'countryInfo.txt', line: item.line })),
          metadata: { sourceApp: 'world-map', basis: 'geonames_country_neighbor_listing', revision, listedAt: retrievedAt, reciprocalInRegistry: listed.length === 2 } });
        counts.borders++;
      }
    });
  }
  return { complete: true, counts };
}
