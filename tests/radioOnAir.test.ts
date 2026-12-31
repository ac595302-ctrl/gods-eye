import assert from 'node:assert/strict';
import { onAirText, streamTitle } from '../src/features/global-feed/server/radio/radioOnAir';

// What a station names in its own stream (22 Dec 2026). INVENTED titles in the format stations send.
const every = 64;
const stream = (text: string | Uint8Array, sound = every) => {
  const words = typeof text === 'string' ? new TextEncoder().encode(text) : text, blocks = Math.ceil(words.length / 16), bytes = new Uint8Array(sound + 1 + blocks * 16 + 40).fill(7);
  bytes[sound] = blocks; bytes.fill(0, sound + 1, sound + 1 + blocks * 16); bytes.set(words, sound + 1); return bytes;
};
assert.equal(streamTitle(stream("StreamTitle='The Morning Harbour Report';StreamUrl='https://station.example';"), every), 'The Morning Harbour Report');
assert.equal(streamTitle(stream("StreamTitle='It's five o'clock';"), every), "It's five o'clock", 'an apostrophe inside the title');
assert.equal(streamTitle(stream(new Uint8Array([...new TextEncoder().encode("StreamTitle='Caf"), 0xe9, ...new TextEncoder().encode(" del Puerto';")])), every), 'Café del Puerto', 'older stations write Latin letters');
assert.equal(streamTitle(stream(''), every), '', 'an empty block');
assert.equal(streamTitle(stream("StreamTitle='Cut';").subarray(0, every + 6), every), '', 'a block that did not arrive whole');
assert.equal(streamTitle(new Uint8Array(20), every), ''); assert.equal(streamTitle(new Uint8Array(20), Number.NaN), '');

assert.equal(onAirText('  Invented Singer  -  A Long Road - ', 'Harbour FM'), 'Invented Singer - A Long Road');
for (const nothing of ['', '-', 'Live', 'Harbour FM', 'HARBOUR', "adw_ad='true' durationMilliseconds='30000'", 'www.station.example', '128', 'Unknown', 'Advert 3', 'x'.repeat(200)]) assert.equal(onAirText(nothing, 'Harbour FM 98.1'), '', nothing);
console.log('Radio on air: the station’s own words, whole, readable, never its name again or a player code.');
