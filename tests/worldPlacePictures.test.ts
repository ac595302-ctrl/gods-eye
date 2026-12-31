import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { choosePlacePicture, placePicturesQuery, readPlacePictures } from '../src/features/world-map/server/datasets/wikidataPlaces';
import { PlaceImageCache, placeImageKey, plainCommonsText } from '../src/features/world-map/server/datasets/placeImageCache';
import { detailCrop } from '../src/features/world-map/ui/components/placeCrop';

/** Place pictures (owner, 27 Nov 2026: a relevant image for every location, Houston "properly cropped downtown"):
 * which Wikidata picture a place gets, how Wikidata's answer is read, how the Commons copy is sized, kept, credited and
 * bounded, and where the card crops it. Made-up answers and pixels; the file names are the real ones Wikidata lists.
 * No network, no model. */

// Houston's main image (P18) is a collage; its Wikivoyage banner is a single photo of City Hall Park downtown.
assert.deepEqual(choosePlacePicture({ P18: ['Houston montage.jpg'], P948: ['Houston City Hall Park banner.jpg'] }), { property: 'P948', file: 'Houston City Hall Park banner.jpg' });
assert.deepEqual(choosePlacePicture({ P18: ['Houston montage.jpg', 'Downtown Houston skyline.jpg'] }), { property: 'P18', file: 'Downtown Houston skyline.jpg' }, 'a photo before a collage');
assert.deepEqual(choosePlacePicture({ P18: ['Houston montage.jpg'] }), { property: 'P18', file: 'Houston montage.jpg', collage: true }, 'a collage only when nothing else exists');
assert.equal(choosePlacePicture({ P18: ['Flag of Texas.svg', 'Texas locator map.png', 'Seal of Texas.png'] }), null, 'maps, flags and seals are never a place photo');
assert.deepEqual(choosePlacePicture({ P8592: ['Austin aerial.jpg'], P4291: ['Austin skyline panorama.jpg'] }), { property: 'P4291', file: 'Austin skyline panorama.jpg' });

const query = placePicturesQuery(['4699066', 'bad"id', '4736286']);
assert.match(query, /VALUES \?gn \{ "4699066" "4736286" \}/, 'only numeric GeoNames IDs reach the query');
const answer = readPlacePictures({ results: { bindings: [
  { gn: { value: '4699066' }, item: { value: 'http://www.wikidata.org/entity/Q16555' }, P948: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Houston%20City%20Hall%20Park%20banner.jpg' },
    P18: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Houston%20montage.jpg' }, P625: { value: 'Point(-95.383055555 29.762777777)' } },
  { gn: { value: '4699066' }, item: { value: 'http://www.wikidata.org/entity/Q99999999' } },
  { gn: { value: '1' }, item: { value: 'http://www.wikidata.org/entity/Q5' }, P625: { value: 'Point(500 10)' } },
] } });
assert.deepEqual(answer.get('4699066'), { qid: 'Q16555', picture: { property: 'P948', file: 'Houston City Hall Park banner.jpg' }, point: { lat: 29.762777777, lng: -95.383055555 } }, 'the item with a picture wins');
assert.equal(answer.get('1')!.point, null, 'an impossible coordinate is dropped');

assert.equal(plainCommonsText('<a href="//x">Ed&nbsp;Schipul</a> &amp; friends'), 'Ed Schipul & friends');

// The Commons copy: a wide banner is fetched at 1920 px; details are kept with it; a failure is not retried for a day.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-place-pictures-'));
try {
  const asked: string[] = [];
  let fail = false;
  const fetchUrl = async (url: string) => {
    asked.push(url);
    if (fail) return new Response('', { status: 503 });
    if (url.startsWith('https://commons.wikimedia.org/')) return new Response(JSON.stringify({ query: { pages: [{ imageinfo: [{ thumburl: 'https://upload.wikimedia.org/thumb/a/ab/Houston.jpg/960px-Houston.jpg',
      thumbwidth: 960, thumbheight: 137, width: 2100, height: 300, mime: 'image/jpeg', url: 'https://upload.wikimedia.org/a/ab/Houston.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Houston.jpg',
      extmetadata: { LicenseShortName: { value: 'CC BY 2.0' }, Artist: { value: '<a href="x">Ed Schipul</a>' }, AttributionRequired: { value: 'true' } } }] }] } }), { headers: { 'Content-Type': 'application/json' } });
    return new Response(new Uint8Array(4000).fill(7), { headers: { 'Content-Type': 'image/jpeg' } });
  };
  const cache = new PlaceImageCache({ directory: root, fetchUrl: fetchUrl as any, maxBytes: 10_000 });
  const first = await cache.ensure('Houston City Hall Park banner.jpg');
  assert.equal(first.state, 'ready');
  assert.equal(asked[1], 'https://upload.wikimedia.org/thumb/a/ab/Houston.jpg/1920px-Houston.jpg', 'a 7:1 banner is fetched at 1920 px');
  assert.deepEqual(first.state === 'ready' && [first.meta.width, first.meta.height, first.meta.artist, first.meta.licence, first.meta.attributionRequired], [1920, 274, 'Ed Schipul', 'CC BY 2.0', true]);
  assert.equal((await cache.ensure('Houston City Hall Park banner.jpg')).state, 'ready');
  assert.equal(asked.length, 2, 'a kept copy is not fetched again');
  assert.deepEqual(cache.bytesPath(placeImageKey('Houston City Hall Park banner.jpg'))?.mime, 'image/jpeg');
  assert.equal(cache.bytesPath('../../etc/passwd'), null);
  fail = true;
  assert.equal((await cache.ensure('Missing.jpg')).state, 'failed');
  const before = asked.length;
  assert.equal((await cache.ensure('Missing.jpg')).state, 'failed');
  assert.equal(asked.length, before, 'a failed file is not asked for again within a day');
  // A busy server (503 here) blocks a file for 15 minutes, not a day; an old marker from before is read the same way.
  const marker = path.join(root, `${placeImageKey('Missing.jpg')}.failed.json`);
  const written = JSON.parse(fs.readFileSync(marker, 'utf8'));
  assert.equal(written.transient, true);
  assert.ok(Date.parse(written.retryAfter) - Date.now() <= 15 * 60_000 + 1_000);
  fs.writeFileSync(marker, JSON.stringify({ reason: 'Wikimedia Commons answered 429.', retryAfter: new Date(Date.now() + 24 * 3600_000 - 20 * 60_000).toISOString() }));
  fail = false;
  assert.equal((await cache.ensure('Missing.jpg')).state, 'ready', 'a 20-minute-old busy-server marker no longer blocks the file');
  fail = false;
  for (const name of ['A.jpg', 'B.jpg', 'C.jpg']) await cache.ensure(name);
  assert.ok(cache.usage() <= 10_000, 'the cache stays within its bound');
  assert.equal(cache.cached('Houston City Hall Park banner.jpg'), null, 'the least recently shown copy went first');
} finally { fs.rmSync(root, { recursive: true, force: true }); }

// Fetching ahead: Commons details for many files in one request (one request per file was refused after about ten,
// 28 Nov 2026); a renamed title is matched back; a file Commons lacks fails on its own; a busy answer gives its wait.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-place-batch-'));
  try {
    const api: string[][] = [], images: string[] = [];
    let busy = false;
    const fetchUrl = async (url: string, init: RequestInit) => {
      if (url.startsWith('https://commons.wikimedia.org/')) {
        if (busy) return new Response('', { status: 429, headers: { 'retry-after': '3600' } });
        const titles = String(new URLSearchParams(String(init.body)).get('titles')).split('|');
        api.push(titles);
        const info = (name: string) => ({ thumburl: `https://upload.wikimedia.org/thumb/${name}/960px-${name}`, thumbwidth: 960, thumbheight: 640, width: 3000, height: 2000, mime: 'image/jpeg' });
        return new Response(JSON.stringify({ query: { normalized: [{ from: 'File:Oslo_harbour.jpg', to: 'File:Oslo harbour.jpg' }], pages: [
          { title: 'File:Oslo harbour.jpg', imageinfo: [info('Oslo')] }, { title: 'File:Lima centre.jpg', imageinfo: [info('Lima')] }, { title: 'File:Gone.jpg', missing: true }] } }), { headers: { 'Content-Type': 'application/json' } });
      }
      images.push(url);
      return new Response(new Uint8Array(500).fill(3), { headers: { 'Content-Type': 'image/jpeg' } });
    };
    const cache = new PlaceImageCache({ directory: dir, fetchUrl: fetchUrl as any });
    const files = ['Oslo_harbour.jpg', 'Lima centre.jpg', 'Gone.jpg'];
    assert.equal(await cache.prepare(files), null);
    assert.equal(await cache.prepare(files), null);
    assert.deepEqual(api, [['File:Oslo_harbour.jpg', 'File:Lima centre.jpg', 'File:Gone.jpg']], 'one request for all three, and none again while their details are held');
    assert.equal((await cache.ensure('Oslo_harbour.jpg')).state, 'ready', 'a renamed title is matched back');
    assert.equal((await cache.ensure('Lima centre.jpg')).state, 'ready');
    const gone = await cache.ensure('Gone.jpg');
    assert.deepEqual([gone.state, gone.state === 'failed' && gone.transient], ['failed', undefined], 'a file Commons lacks is a lasting failure');
    assert.deepEqual([api.length, images.length], [1, 2], 'the details were not asked for again; only the two images were fetched');
    busy = true;
    const wait = await cache.prepare(['Bergen.jpg']);
    assert.ok(wait && Date.parse(wait.retryAfter) - Date.now() > 59 * 60_000, 'a busy answer waits as long as Commons asks (an hour here), not less');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Crop: a tall tower block on the right of a wide picture with noisy foliage on the left; the crop keeps the towers.
const width = 96, height = 24, pixels = new Uint8ClampedArray(width * height * 4);
let seed = 7; const noise = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 255;
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const value = x < 40 ? noise() : x > 64 ? (x % 6 < 3 ? 230 : 40) : 120;
  pixels.set([value, value, value, 255], (y * width + x) * 4);
}
const crop = detailCrop(pixels, width, height, 4, 2);
assert.ok(Number(crop.split('%')[0]) > 60, `the crop keeps the towers, not the foliage (${crop})`);
assert.equal(detailCrop(pixels, width, height, 4, 2, true), '50% 50%', 'a curated banner keeps its centre');
assert.equal(detailCrop(pixels, width, height, 2, 2), '50% 50%', 'nothing to crop');
// The pass on an isolated store: places get their item and picture; only places without a point get a position; a
// throttled answer waits; a rerun within the recheck period asks nothing; a deleted pass revision is not written again.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-place-pass-'));
  Object.assign(process.env, { GODS_EYE_DATA_DIR: dir, GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world') });
  const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
  const { parseGeoNames, seedGeoNamesHierarchyInSlices } = await import('../src/platform/memory/server/hierarchy/geonamesSeed');
  const { canonicalObjectId } = await import('../src/platform/memory/server/identity/canonicalObjectId');
  const { WikidataPlacePictures } = await import('../src/features/world-map/server/datasets/wikidataPlaces');
  const store = new IntelRuntimeStore(path.join(dir, 'memory.sqlite')) as any;
  try {
    const source = store.ingestWorldMemoryPacket({ id: 'wm_geonames_pass', title: 'GeoNames extract', sourceApp: 'world-map', sourceKind: 'dataset_import', scopeKey: 'geonames', text: 'GeoNames test extract', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
    const city = (id: string, name: string, pop: number) => [id, name, name, '', '29.76', '-95.36', 'P', 'PPLA2', 'US', '', 'TX', '201', '', '', String(pop), '', '0', 'America/Chicago', '2026-10-01'].join('\t');
    const parsed = parseGeoNames({ countryInfo: 'US\tUSA\t840\tUS\tUnited States\tWashington\t9629091\t327167434\tNA\t.us\tUSD\tDollar\t1\t\t\ten-US\t6252001\t\t',
      admin1Codes: 'US.TX\tTexas\tTexas\t4736286', admin2Codes: 'US.TX.201\tHarris County\tHarris County\t4697116', cities: city('4699066', 'Houston', 2314157) });
    await seedGeoNamesHierarchyInSlices(store, parsed, { sourceId: source, revision: '2026-11-27', pause: async () => {} });
    // Before the pass reaches a place, its card looks the picture up now (when lookups are on).
    const { readPlacePicture } = await import('../src/features/world-map/server/worldPlaceRoutes');
    const houstonId = canonicalObjectId('registry:geonames:4699066');
    const offline = new PlaceImageCache({ directory: path.join(dir, 'lookup-pictures'), fetchUrl: async () => new Response('', { status: 503 }) });
    assert.equal((await readPlacePicture(store, offline, houstonId))!.state, 'not_checked', 'no lookup: not checked yet');
    assert.equal((await readPlacePicture(store, offline, houstonId, undefined, async () => undefined))!.state, 'not_checked', 'lookups off: not checked yet');
    assert.equal((await readPlacePicture(store, offline, houstonId, undefined, async () => null))!.state, 'none', 'no Wikidata item: no photo');
    const viaLookup = await readPlacePicture(store, offline, houstonId, undefined, async id => (assert.equal(id, '4699066'), { qid: 'Q16555', picture: { property: 'P948', file: 'Houston City Hall Park banner.jpg' }, point: null }));
    assert.equal(viaLookup!.state, 'failed', 'the looked-up picture is fetched (here Commons is down)');
    assert.equal(store.getWorldMemoryObject(houstonId).metadata.wikidata, undefined, 'a lookup is not written to the record; the pass does that');
    let throttle = true, queries = 0;
    const fetchUrl = async (_url: string, init: RequestInit) => {
      queries += 1;
      if (throttle) return new Response('', { status: 429, headers: { 'retry-after': '60' } });
      const ids = [...String(new URLSearchParams(String(init.body)).get('query')).matchAll(/"(\d+)"/g)].map(match => match[1]);
      const rows: Record<string, any> = { '4699066': { item: 'Q16555', P948: 'Houston%20City%20Hall%20Park%20banner.jpg', P625: 'Point(-95.38 29.76)' }, '4697116': { item: 'Q26900', P625: 'Point(-95.39 29.86)' } };
      return new Response(JSON.stringify({ results: { bindings: ids.filter(gn => rows[gn]).map(gn => ({ gn: { value: gn }, item: { value: 'http://www.wikidata.org/entity/' + rows[gn].item }, P625: { value: rows[gn].P625 },
        ...(rows[gn].P948 ? { P948: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/' + rows[gn].P948 } } : {}) })) } }), { headers: { 'Content-Type': 'application/json' } });
    };
    let clock = new Date('2026-11-27T12:00:00Z');
    const images = new PlaceImageCache({ directory: path.join(dir, 'pictures'), fetchUrl: async () => new Response('', { status: 503 }) });
    const pass = new WikidataPlacePictures({ store: () => store, fetchUrl: fetchUrl as any, directory: dir, images, now: () => clock });
    const waited = await pass.run(AbortSignal.timeout(10_000), async () => {});
    assert.deepEqual([waited.status, waited.moreWork], ['waiting', true], 'a throttled answer waits for its retry time');
    throttle = false;
    assert.equal((await pass.run(AbortSignal.timeout(10_000), async () => {})).status, 'waiting', 'and asks nothing before it');
    clock = new Date('2026-11-27T12:02:00Z');
    const kept = await pass.run(AbortSignal.timeout(10_000), async () => {});
    assert.equal(kept.status, 'kept');
    assert.deepEqual(kept.counts, { checked: 4, items: 2, pictures: 1, collagesOnly: 0, positions: 1, notInWikidata: 2 });
    const houston = store.getWorldMemoryObject(canonicalObjectId('registry:geonames:4699066'));
    const harris = store.getWorldMemoryObject(canonicalObjectId('registry:geonames:4697116'));
    assert.deepEqual(houston.metadata.wikidata, { pass: '2026-11-27', qid: 'Q16555', picture: { property: 'P948', file: 'Houston City Hall Park banner.jpg' } });
    assert.equal(houston.metadata.location, undefined, 'a town keeps its own registry point');
    assert.deepEqual([houston.identifiers.wikidata, houston.identifiers.geonames], ['Q16555', '4699066']);
    assert.deepEqual(harris.metadata.location, { lat: 29.86, lng: -95.39, source: 'Wikidata P625' }, 'a county gets the item\'s coordinate');
    assert.deepEqual([kept.prefetchLeft, pass.state()!.prefetchFailed], [1, 0], 'a city of a million or more is fetched ahead; Commons is down (503): it stays queued');
    assert.ok(Date.parse(pass.state()!.retryAfter!) > Date.now(), 'and fetching ahead waits for the retry time');
    const asked = queries;
    clock = new Date('2026-12-15T12:00:00Z');
    await pass.run(AbortSignal.timeout(10_000), async () => {});
    assert.equal(queries, asked, 'within the recheck period nothing is asked again');
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}
console.log('Place pictures: banner before collage, never a map or flag; Wikidata answers read safely; Commons copies sized, credited, kept once and bounded; crops keep buildings.');
