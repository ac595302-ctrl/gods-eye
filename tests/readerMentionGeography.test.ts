import assert from 'node:assert/strict';
import {readerMentionGeography} from '../src/features/article-reader/server/readerGeography';
const city=readerMentionGeography('Chicago','The council met in Chicago.');assert.ok(city);assert.equal(city.eventLocation,false);assert.equal(city.basis,'source_supported_place_mention');assert.equal(city.calibratedProbability,false);assert.equal(city.precision,'city');
assert.equal(readerMentionGeography('Chicago','The council met somewhere else.'),null,'unsupported places are not retained');
assert.equal(readerMentionGeography('France','The council represents France.'),null,'a country must not be silently pinned to its capital');
assert.equal(readerMentionGeography('Atlantis','The event happened in Atlantis.'),null,'unknown place names remain unresolved');
console.log('Reader geography: shared resolver, supported place points, no country-capital or unsupported location invention passed.');
