import assert from 'node:assert/strict';
import { GLYPH_DOT_RANGE, glyphDotSize, glyphSymbolSize, groundUnder, needsMapMarker, sameGlyphRows, type LayerGlyphRow } from '../src/features/world-map/runtime/layerGlyphs';

/** Which records are the map library's markers and which the overlay draws (their cost while the globe moves). */
const london = { lat: 51.5, lng: -0.12 }, paris = { lat: 48.86, lng: 2.35 };
assert.equal(needsMapMarker(london, { range: 20_000_000, center: london }), false, 'from orbit none is a marker, even at the centre');
assert.equal(needsMapMarker(london, { range: 60_000, center: london }), false, 'the limit itself is not near');
assert.equal(needsMapMarker(london, { range: 20_000, center: london }), true);
assert.equal(needsMapMarker(paris, { range: 20_000, center: london }), false, 'far from the centre the overlay draws it');
assert.equal(needsMapMarker({ lat: 51.53, lng: -0.12 }, { range: 900, center: london }), true, 'close down, at least 5 km around the centre (3.3 km here)');
assert.equal(needsMapMarker({ lat: 51.56, lng: -0.12 }, { range: 900, center: london }), false, '6.7 km away is not');
assert.equal(needsMapMarker({ lat: 0, lng: -179.95 }, { range: 20_000, center: { lat: 0, lng: 179.95 } }), true, 'across the date line (11 km)');
assert.equal(needsMapMarker(london, null), false);
assert.equal(needsMapMarker(london, { range: NaN, center: london }), false);

assert.equal(groundUnder({ center: { altitude: 1600 }, range: 80_000 }), 1600);
assert.equal(groundUnder({ center: { altitude: 1600 }, range: 5_000_000 }), 0, 'from far away the ground is not added');
assert.equal(groundUnder({ center: { altitude: 90_000 }, range: 80_000 }), 9_000, 'a centre far above any ground is not believed');
assert.equal(groundUnder(null), 0); assert.equal(groundUnder({ center: { altitude: NaN }, range: 10 }), 0);

assert.equal(glyphDotSize(GLYPH_DOT_RANGE), 9); assert.equal(glyphDotSize(40_000_000), 7);
assert.equal(glyphSymbolSize(1_000), 27); assert.equal(Math.round(glyphSymbolSize(GLYPH_DOT_RANGE)), 18);
for (let range = 100_000, last = Infinity; range < GLYPH_DOT_RANGE; range *= 1.5) { const size = glyphSymbolSize(range); assert.ok(size <= last); last = size; }

const row: LayerGlyphRow = { id: 'a', lat: 1, lng: 2, altitude: 0, ground: true, key: 'news|#fff|', color: '#fff' };
assert.equal(sameGlyphRows([row], [{ ...row }]), true);
assert.equal(sameGlyphRows([row], [{ ...row, lat: 1.01 }]), false); assert.equal(sameGlyphRows([row], [{ ...row, key: 'news|#fff|3' }]), false);
assert.equal(sameGlyphRows([row], []), false);
console.log('layerGlyphs: ok');
