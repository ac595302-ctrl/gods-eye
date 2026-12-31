import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isLocatingRelation,
  placementObjectIndex,
  relatedObjectIds,
  resolveWorldMemoryObjectPlacement,
  worldMemorySourceUrl,
  type WorldMemoryPlacementContext,
} from '../src/features/world-map/ui/worldMemoryPlacement';
import type { WorldMemoryObject, WorldMemoryRelation } from '../src/types/worldMemory';
import { sourceMetadataAnchor } from '../src/shared/worldMetadataAnchor';

function object(overrides: Partial<WorldMemoryObject> & { id: string }): WorldMemoryObject {
  return {
    canonicalKey: overrides.id,
    kind: 'entity',
    subtype: 'organization',
    displayLabel: overrides.id,
    normalizedLabel: overrides.id,
    description: '',
    aliases: [],
    identifiers: {},
    metadata: {},
    epistemicClass: 'observed',
    quarantineStatus: 'none',
    sensitivity: 'internal',
    confidence: 0.8,
    confidenceMode: 'legacy',
    calibratedProbability: false,
    reviewStatus: 'verified',
    sourceCount: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    revision: 1,
    ...overrides,
  } as WorldMemoryObject;
}

function relation(overrides: Partial<WorldMemoryRelation> & { id: string; sourceObjectId: string; targetObjectId: string }): WorldMemoryRelation {
  return {
    relationKey: overrides.id,
    relationType: 'mentions',
    direction: 'directed',
    label: '',
    description: '',
    confidence: 0.7,
    confidenceMode: 'legacy',
    calibratedProbability: false,
    status: 'verified',
    evidence: [],
    metadata: {},
    epistemicStatus: 'observed',
    validationStatus: 'valid',
    quarantineStatus: 'none',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    revision: 1,
    ...overrides,
  } as WorldMemoryRelation;
}

const readCoordinates = (value: unknown) => {
  const record = value as Record<string, unknown> | null;
  const lat = Number(record?.lat);
  const lng = Number(record?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

function context(overrides: Partial<WorldMemoryPlacementContext> = {}): WorldMemoryPlacementContext {
  return {
    relations: [],
    relatedObjects: new Map(),
    readCoordinates,
    resolvePlaceName: () => null,
    ...overrides,
  };
}

// Coordinates recorded on the object itself win outright.
const direct = object({ id: 'o1', metadata: { lat: 41.38, lng: 2.17 } });
assert.deepEqual(resolveWorldMemoryObjectPlacement(direct, context()), {
  lat: 41.38, lng: 2.17, basis: 'object-metadata',
});

// An organization with no coordinates is placed through its recorded relation to
// a location object, not by guessing at its name.
const club = object({ id: 'club', displayLabel: 'FC Barcelona' });
const city = object({ id: 'city', kind: 'location', subtype: 'location', displayLabel: 'Barcelona', metadata: { lat: 41.39, lng: 2.16 } });
const located = relation({ id: 'r1', sourceObjectId: 'club', targetObjectId: 'city', relationType: 'located_in' });
const viaRelation = resolveWorldMemoryObjectPlacement(club, context({
  relations: [located],
  relatedObjects: new Map([[city.id, city]]),
}));
assert.deepEqual(viaRelation, {
  lat: 41.39, lng: 2.16, basis: 'related-location', viaObjectId: 'city', viaLabel: 'Barcelona',
});
assert.equal(resolveWorldMemoryObjectPlacement(club, context({
  relations: [located], relationsComplete: false, relatedObjects: new Map([[city.id, city]]),
})), null, 'a truncated neighborhood cannot prove a unique related location');
for(const status of ['draft','rejected'] as const)assert.equal(resolveWorldMemoryObjectPlacement(club,context({relations:[{...located,status}],relatedObjects:new Map([[city.id,city]])})),null,status+' locating claims must not authorize a map pin');
assert.deepEqual(resolveWorldMemoryObjectPlacement(direct, context({ relationsComplete: false })), {
  lat: 41.38, lng: 2.17, basis: 'object-metadata',
}, 'recorded coordinates do not depend on a complete neighborhood');

// A locating relation is preferred over an incidental one that also reaches a location.
const mentioned = object({ id: 'other-city', kind: 'location', displayLabel: 'Madrid', metadata: { lat: 40.4, lng: -3.7 } });
const mentions = relation({ id: 'r2', sourceObjectId: 'club', targetObjectId: 'other-city', relationType: 'mentions' });
const preferred = resolveWorldMemoryObjectPlacement(club, context({
  relations: [mentions, located],
  relatedObjects: new Map([[city.id, city], [mentioned.id, mentioned]]),
}));
assert.equal(preferred?.viaLabel, 'Barcelona', 'a locating relation must outrank an incidental mention');
assert.equal(resolveWorldMemoryObjectPlacement(club, context({relations:[mentions],relatedObjects:new Map([[mentioned.id,mentioned]])})),null,'a mere mention must not place an object');
assert.equal(resolveWorldMemoryObjectPlacement(club, context({relations:[relation({...located,sourceObjectId:city.id,targetObjectId:club.id})],relatedObjects:new Map([[city.id,city]])})),null,'reversed locating relations must not place an object');
assert.equal(resolveWorldMemoryObjectPlacement(club, context({relations:[located,relation({...mentions,relationType:'located_in'})],relatedObjects:new Map([[city.id,city],[mentioned.id,mentioned]])})),null,'multiple distinct recorded locations must not become an arbitrary pin');
assert.deepEqual(resolveWorldMemoryObjectPlacement(club, context({ relations: [located], relatedObjects: placementObjectIndex([club, city]) })), viaRelation, 'same-page location works without a redundant by-ID request');
assert.equal(resolveWorldMemoryObjectPlacement(club, context({ relations: [located, relation({ ...mentions, relationType: 'located_in' })], relatedObjects: placementObjectIndex([club, city], [mentioned]) })), null, 'on-page/off-page conflict is not hidden by paging');
assert.deepEqual(resolveWorldMemoryObjectPlacement(club, context({ relations: [located], relatedObjects: placementObjectIndex([club, city], []) })), viaRelation, 'failed optional neighbor read retains same-page evidence');
assert.equal(resolveWorldMemoryObjectPlacement(object({id:'ambiguous',kind:'location',displayLabel:'Lisbon',metadata:{locations:[{lat:1,lng:1},{lat:2,lng:2}]}}), context({readAnchor:sourceMetadataAnchor,resolvePlaceName:()=>({lat:38.7,lng:-9.1,label:'Lisbon'})})), null, 'gazetteer cannot override explicit ambiguity');

// A relation to a non-location object never places the match.
const person = object({ id: 'person', kind: 'entity', displayLabel: 'A Person', metadata: { lat: 1, lng: 1 } });
const knows = relation({ id: 'r3', sourceObjectId: 'club', targetObjectId: 'person', relationType: 'located_in' });
assert.equal(
  resolveWorldMemoryObjectPlacement(club, context({ relations: [knows], relatedObjects: new Map([[person.id, person]]) })),
  null,
  'only location-kind neighbours may place an object',
);

// The gazetteer is a last resort. A typed place resolves on a normal match.
const place = object({ id: 'p', kind: 'location', displayLabel: 'Lisbon' });
assert.deepEqual(
  resolveWorldMemoryObjectPlacement(place, context({
    resolvePlaceName: (label) => label === 'Lisbon' ? { lat: 38.7, lng: -9.1, label: 'Lisbon' } : null,
  })),
  { lat: 38.7, lng: -9.1, basis: 'gazetteer' },
);

// The catalog routinely types countries as entity/other, so an untyped object
// still resolves when its whole label is exactly a known place.
const untypedCountry = object({ id: 'qatar', kind: 'entity', subtype: 'other', displayLabel: 'Qatar' });
assert.deepEqual(
  resolveWorldMemoryObjectPlacement(untypedCountry, context({
    resolvePlaceName: () => ({ lat: 25.3, lng: 51.2, label: 'Qatar' }),
  })),
  { lat: 25.3, lng: 51.2, basis: 'gazetteer-exact' },
);

// A partial name match must never drag an organization or a headline onto the map.
const newspaper = object({ id: 'scmp', kind: 'entity', subtype: 'organization', displayLabel: 'South China Morning Post' });
assert.equal(
  resolveWorldMemoryObjectPlacement(newspaper, context({ resolvePlaceName: () => ({ lat: 39.9, lng: 116.4, label: 'China' }) })),
  null,
  'a partial gazetteer match must not place an untyped object',
);
const headline = object({ id: 'h', kind: 'entity', subtype: 'other', displayLabel: 'Air Arabia Resilient Despite Middle East Volatility' });
assert.equal(
  resolveWorldMemoryObjectPlacement(headline, context({ resolvePlaceName: () => ({ lat: 1, lng: 1, label: 'Middle East' }) })),
  null,
);
// Exactness ignores case, accents and punctuation, not content.
const accented = object({ id: 'acc', kind: 'entity', subtype: 'other', displayLabel: 'Córdoba' });
assert.equal(
  resolveWorldMemoryObjectPlacement(accented, context({ resolvePlaceName: () => ({ lat: 37.9, lng: -4.8, label: 'Cordoba' }) }))?.basis,
  'gazetteer-exact',
);

assert.equal(isLocatingRelation(located), true);
assert.equal(isLocatingRelation(mentions), false);

// Only ids on the far side of a relation are fetched, and the read stays bounded.
assert.deepEqual(relatedObjectIds([club], [located, mentions]).sort(), ['city', 'other-city']);
assert.deepEqual(relatedObjectIds([club, city], [located]), []);
assert.equal(relatedObjectIds([club], Array.from({ length: 400 }, (_, index) => relation({
  id: `r${index}`, sourceObjectId: 'club', targetObjectId: `n${index}`,
})), 50).length, 50);

// Source URLs are read from the shapes the ingest bridge actually writes.
assert.equal(worldMemorySourceUrl(object({ id: 'a', metadata: { url: 'https://example.com/a' } })), 'https://example.com/a');
assert.equal(worldMemorySourceUrl(object({ id: 'b', metadata: { source: { url: 'https://example.com/b' } } })), 'https://example.com/b');
assert.equal(worldMemorySourceUrl(object({ id: 'c', metadata: { url: 'not-a-url' } })), null);
assert.equal(worldMemorySourceUrl(object({ id: 'd' })), null);

// The catalog source, the by-ids read, and the reader handoff must be wired.
const worldMap = fs.readFileSync('src/features/world-map/ui/index.tsx', 'utf8');
assert.match(worldMap, /intelRuntimeClient\.listWorldMemoryObjects\(\{/);
assert.match(worldMap, /listWorldMemoryObjectsByIds/);
assert.match(worldMap, /resolveWorldMemoryObjectPlacement/);
assert.match(worldMap, /source: 'Unified Memory'/);

const overlay = fs.readFileSync('src/features/world-map/ui/components/OverlayPanels.tsx', 'utf8');
assert.match(overlay, /openWindow\('database', 'UNIFIED MEMORY'/);
// The address of a record stands in one owner, which the reader and the cards share.
assert.match(overlay, /newsAddress/);
const newsReader = fs.readFileSync('src/features/world-map/ui/newsReader.ts', 'utf8');
assert.match(newsReader, /info\?\.sourceUrl/);
assert.match(newsReader, /worldMemoryObjectId: info\.objectId/);

const routes = fs.readFileSync('src/features/intel-search/server/runtime/intelRuntimeRoutes.ts', 'utf8');
assert.match(routes, /app\.get\('\/api\/world-memory\/objects\/by-ids'/);
assert.match(routes, /WORLD_MEMORY_OBJECTS_BY_IDS_LIMIT = 200/);

// The handoff must land: the catalog window has to accept and seed the query.
const renderer = fs.readFileSync('src/components/windows/WindowRenderer.tsx', 'utf8');
assert.match(renderer, /case 'database': return \{\s*launchData:\s*data,\s*windowId\s*\}/);
assert.match(renderer, /<Module \{\.\.\.props\} \/>/);
const catalog = fs.readFileSync('src/features/unified-files/ui/index.tsx', 'utf8');
// The query starts from the handed one; a remembered query (6 Dec 2026: features keep their last view) never replaces it.
assert.match(catalog, /use(?:Remembered)?State\((?:[^,]+,\s*)?initialQuery \|\| seed\.query \|\| ''/);
assert.match(catalog, /const explicit=Boolean\(initialQuery\|\|seed\.query\|\|/);

console.log('World Memory map placement contracts passed.');

for (const subtype of ['person', 'organization', 'company']) {
  assert.equal(resolveWorldMemoryObjectPlacement({ ...untypedCountry, subtype }, context()), null, 'a namesake does not locate an explicit entity type');
}
assert.equal(resolveWorldMemoryObjectPlacement(club, context({ relations: [located, knows], relatedObjects: new Map([[city.id, city]]) })), null,
  'one known pin cannot settle an unresolved second location');
assert.equal(resolveWorldMemoryObjectPlacement(club, context({ relations: [located, knows], relatedObjects: new Map([[city.id, city], [person.id, person]]) })), null,
  'a non-place target is a contradiction');
