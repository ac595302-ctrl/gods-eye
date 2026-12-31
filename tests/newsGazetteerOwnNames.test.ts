import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveNewsLocation } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

/** Every place in the news gazetteer resolves from its own name to itself (native, 28 Nov 2026: "Texas" resolved to Austin,
 * "Canada" to Ottawa, "Minneapolis" to Minnesota and "Las Vegas" to Nevada, because another entry listed the name, so map
 * search offered Austin for "Texas" and news about Texas was placed in Austin). Labels are read from the entries; the
 * check is behavioural. No network. */
const text = fs.readFileSync(new URL('../src/features/world-map/runtime/geographic-data/newsGeoExtraction.ts', import.meta.url), 'utf8');
const entries = [...text.matchAll(/\{\s*names:\s*\[([^\]]*)\],\s*label:\s*'([^']+)',\s*lat:/g)].map(match => ({ names: [...match[1].matchAll(/'([^']+)'/g)].map(name => name[1]), label: match[2] }));
assert.ok(entries.length > 150, 'the gazetteer entries were read');
// A place whose own name is listed somewhere (entries named only by sports teams are a separate gap).
const listed = new Set(entries.flatMap(entry => entry.names));
// 'Global' is the catch-all for stories with no place, never resolved from text.
// Manchester keeps no bare name: 'Manchester City' in a summary must not place a story (reviewed regression).
const labels = [...new Set(entries.map(entry => entry.label))].filter(label => label !== 'Global' && listed.has(label.toLowerCase()));
const wrong = labels.filter(label => resolveNewsLocation(label)?.label !== label).map(label => `${label} -> ${resolveNewsLocation(label)?.label ?? 'nothing'}`);
assert.deepEqual(wrong, [], 'each place resolves from its own name to itself');
for (const [query, place] of [['Texas', 'Texas'], ['Canada', 'Canada'], ['Minneapolis', 'Minneapolis'], ['Las Vegas', 'Las Vegas'], ['bay area', 'San Francisco Bay Area'], ['Houston, Texas', 'Houston'],
  ['Indianapolis', 'Indianapolis'], ['Munich', 'Munich'], ['Montreal', 'Montreal'], ['San Antonio', 'San Antonio'], ['Nassau, Bahamas', 'Nassau']])
  assert.equal(resolveNewsLocation(query)?.label, place, query);
// Ambiguous or ordinary words stay unplaced rather than guessed.
for (const text of ['Georgia', 'a buffalo herd', 'male nurses']) assert.equal(resolveNewsLocation(text), null, text);
console.log(`News gazetteer: all ${labels.length} places whose names are listed resolve from them to themselves.`);
