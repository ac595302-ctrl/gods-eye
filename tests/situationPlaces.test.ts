import assert from 'node:assert/strict';
import { searchSituationPlaces, situationPlaceTerms } from '../src/features/world-map/server/situationPlaces';
import { situationPlaceSchema } from '../src/features/world-map/contracts/situationPlace';
import { inSituationArea } from '../src/features/world-map/contracts/situationFilter';
import countries from '../src/features/world-map/runtime/geographic-data/gazetteer/countries.json' with { type: 'json' };
import extents from '../src/features/world-map/runtime/geographic-data/gazetteer/situationPlaceExtents.json' with { type: 'json' };

// Offline source data and independent landmark checks: these are framing boxes,
// never asserted legal borders or incident locations.
async function country(query: string, code: string) {
  const choices = await searchSituationPlaces(query);
  const place = choices.find(item => item.kind === 'country' && item.countryCode === code);
  assert.ok(place, `no country ${code} for ${query}`);
  return place;
}
function contains(place: Awaited<ReturnType<typeof country>>, point: { lat: number; lng: number }) {
  assert.ok(inSituationArea(point, place.area), `${place.label} does not frame ${JSON.stringify(point)}`);
}
const cuba = await country('Cuba', 'CU');
contains(cuba, { lat: 23.1136, lng: -82.3666 }); // Havana
contains(cuba, { lat: 20.021, lng: -75.83 }); // Santiago de Cuba
assert.equal(inSituationArea({ lat: 24.555, lng: -81.78 }, cuba.area), false); // Key West
const florida = await searchSituationPlaces('Florida');
const usState = florida.find(item => item.kind === 'region' && item.countryCode === 'US');
const cubanCity = florida.find(item => item.kind === 'city' && item.countryCode === 'CU');
assert.ok(usState && cubanCity, 'Florida state and Cuban city must be distinguishable');
assert.equal(usState.country, 'United States');
assert.equal(cubanCity.country, 'Cuba');
assert.ok(inSituationArea({ lat: 25.7617, lng: -80.1918 }, usState.area)); // Miami
assert.ok(inSituationArea({ lat: 30.4213, lng: -87.2169 }, usState.area)); // Pensacola
assert.equal(inSituationArea({ lat: 23.1136, lng: -82.3666 }, usState.area), false);
assert.equal((await searchSituationPlaces('Florida, US'))[0]?.kind, 'region');
assert.equal((await searchSituationPlaces('Florida, Cuba'))[0]?.kind, 'city');
const iran = await country('Iran', 'IR');
contains(iran, { lat: 35.6892, lng: 51.389 }); // Tehran
contains(iran, { lat: 27.1865, lng: 56.2808 }); // Bandar Abbas
const japan = await country('Japan', 'JP');
contains(japan, { lat: 43.0618, lng: 141.3545 }); // Sapporo
contains(japan, { lat: 26.2124, lng: 127.6809 }); // Naha
const uk = await country('UK', 'GB');
contains(uk, { lat: 51.5074, lng: -0.1278 }); // London
contains(uk, { lat: 54.5973, lng: -5.9301 }); // Belfast
assert.equal((await country('Great Britain', 'GB')).label, 'United Kingdom');
const usa = await country('USA', 'US');
assert.equal((await country('US', 'US')).label, 'United States');
contains(usa, { lat: 38.9072, lng: -77.0369 }); // Washington
contains(usa, { lat: 21.3069, lng: -157.8583 }); // Honolulu
contains(usa, { lat: 52.84, lng: 173.2 }); // Aleutian Islands
assert.ok(usa.area.west > usa.area.east);
const fiji = await country('Fiji', 'FJ');
assert.ok(fiji.area.west > fiji.area.east);
assert.ok(inSituationArea({ lat: -17, lng: 179.5 }, fiji.area));
assert.ok(inSituationArea({ lat: -17, lng: -179.5 }, fiji.area));
const havana = (await searchSituationPlaces('Havana')).find(item => item.kind === 'city' && item.countryCode === 'CU');
assert.ok(havana && inSituationArea(havana, havana.area));
assert.ok(havana.range <= 150_000, 'a city focuses more tightly than a country');
assert.deepEqual(situationPlaceTerms(cuba), ['Cuba', 'Cuban', 'Havana']);
assert.deepEqual(situationPlaceTerms(iran), ['Iran', 'Iranian', 'Tehran']);
assert.deepEqual(situationPlaceTerms(japan), ['Japan', 'Japanese', 'Tokyo']);
assert.ok(situationPlaceTerms(uk).includes('British') && situationPlaceTerms(uk).includes('London'));
assert.ok(situationPlaceTerms(usa).includes('American') && situationPlaceTerms(usa).includes('New York City'));
assert.ok(!situationPlaceTerms(usa).some(term => /^(?:us|usa)$/i.test(term)), 'short acronyms do not match ordinary words');
assert.ok(situationPlaceTerms(usa).length <= 4);
assert.deepEqual(situationPlaceTerms(usState), ['Florida']);
assert.deepEqual(situationPlaceTerms(cubanCity), ['Florida, Camaguey', 'Florida']);
assert.deepEqual(situationPlaceTerms(havana), ['Havana', 'La Habana'], 'a city never inherits the country demonym');
assert.deepEqual(await searchSituationPlaces('x'), []);
assert.deepEqual(await searchSituationPlaces('not a real place 7834591'), []);
assert.deepEqual(await searchSituationPlaces('a'.repeat(121)), []);
for (const query of ['Cuba', 'Florida', 'US', 'San', 'New York', 'Fiji', 'Havana']) {
  const choices = await searchSituationPlaces(query);
  assert.ok(choices.length <= 8);
  for (const choice of choices) assert.ok(situationPlaceSchema.safeParse(choice).success, `${query}: ${choice.label}`);
}
assert.equal(situationPlaceSchema.safeParse({ ...cuba, area: { ...cuba.area, north: cuba.area.south } }).success, false);
assert.equal(situationPlaceSchema.safeParse({ ...cuba, lat: 89 }).success, false);
assert.equal(situationPlaceSchema.safeParse({ ...cuba, unexpected: true }).success, false);
assert.equal(situationPlaceSchema.safeParse({ ...cuba, countryCode: 'usa' }).success, false);

// Every compact country extent is searchable by the existing, operator-facing name.
for (const code of Object.keys(extents.countries)) {
  const name = (countries as Record<string, string>)[code];
  assert.ok(name && (await searchSituationPlaces(name)).some(item => item.kind === 'country' && item.countryCode === code), code);
}
assert.equal(Object.hasOwn(extents.countries, 'XK'), false, 'do not assert a non-ISO code is ISO 3166-1');
console.log('situation place lookup: passed');
