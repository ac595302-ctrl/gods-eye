import assert from 'node:assert/strict';
import sharp from 'sharp';
import { SmallPictures, smallPicture } from '../src/platform/media/server/smallPicture';
import { smallPictureUrl } from '../src/shared/smallPictureUrl';

const large = await sharp({ create: { width: 2400, height: 1350, channels: 3, background: '#335577' } }).composite([{ input: Buffer.from('<svg width="2400" height="1350"><circle cx="900" cy="600" r="420" fill="#f2c14e"/></svg>'), left: 0, top: 0 }]).png().toBuffer();
const small = await smallPicture({ bytes: large, mime: 'image/png' }), meta = await sharp(small.bytes).metadata();
assert.equal(small.mime, 'image/webp');
assert.ok(meta.width! >= 320 && meta.height! >= 240 && Math.min(meta.width! / 320, meta.height! / 240) < 1.01, 'it covers 320 x 240 and is no larger');
assert.ok(Math.abs(meta.width! / meta.height! - 2400 / 1350) < 0.02, 'the picture keeps its own shape');
assert.ok(small.bytes.length < large.length);

const tiny = { bytes: await sharp({ create: { width: 60, height: 40, channels: 3, background: '#112233' } }).webp({ quality: 40 }).toBuffer(), mime: 'image/webp' };
assert.equal((await sharp((await smallPicture(tiny)).bytes).metadata()).width, 60, 'a small picture is never made larger');
const damaged = { bytes: Buffer.from('not a picture'), mime: 'image/png' };
assert.equal(await smallPicture(damaged), damaged, 'bytes that cannot be read stay as they are');

let reads = 0; const pictures = new SmallPictures(1_000_000, 2), source = async () => { reads++; return { bytes: large, mime: 'image/png' }; };
const both = await Promise.all([pictures.read('a', source), pictures.read('a', source)]);
assert.equal(reads, 1, 'two rows that show one picture read it once'); assert.equal(both[0], both[1]);
await pictures.read('a', source); assert.equal(reads, 1);
await assert.rejects(pictures.read('bad', async () => { throw Error('unavailable'); }));
await pictures.read('bad', source); assert.equal(reads, 2, 'a failed read is tried again');
await pictures.read('c', source); assert.equal(pictures.snapshot().entries, 2, 'the kept thumbnails are bounded');
await pictures.read('a', source); assert.equal(reads, 4, 'the least recently used one was dropped');

assert.equal(smallPictureUrl('/api/news/canonical/revisions/rev_1/photo'), '/api/news/canonical/revisions/rev_1/photo?size=small');
assert.equal(smallPictureUrl('/api/connectors/research/image?url=https%3A%2F%2Fexample.com%2Fa.png'), '/api/connectors/research/image?url=https%3A%2F%2Fexample.com%2Fa.png&size=small');
for (const other of ['', 'https://example.com/a.png', '/api/neural-map/records/picture/obj_1', '/api/lens/thumbs/x']) assert.equal(smallPictureUrl(other), other);
console.log('Small pictures: size, shape, one read per picture, bounds and addresses passed.');
