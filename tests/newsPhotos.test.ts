import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { memorySourcePresentation } from '../src/features/neural-map/runtime/memorySourcePresentation';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { NEWS_PHOTO_MAX_BYTES, NewsPhotoStore, tierDue } from '../src/platform/memory/server/newsPhotos';
import { PHOTO_ENCODER, compressNewsPhoto, createNewsPhotoKeeper, photoTarget } from '../src/features/global-feed/server/canonical/newsPhotoKeeper';
import { neuralNodePreview } from '../src/features/neural-map/runtime/nodePreview';
import { neuralNodePicture } from '../src/features/neural-map/ui/neuralNodePictures';

// The kept size: covers the feed's largest card (653 x 408) and fits the Reader box (760 x 380), both at 2x; never larger.
assert.deepEqual(photoTarget(1920, 1080), [1451, 816]);
assert.deepEqual(photoTarget(2400, 1350), [1451, 816]);
assert.deepEqual(photoTarget(1200, 800), [1200, 800], 'A source smaller than the target keeps its size');
assert.deepEqual(photoTarget(800, 1200), [800, 1200], 'A portrait source is never made larger');
assert.deepEqual(photoTarget(4000, 1000), [3264, 816], 'A wide banner still fills the card height (the card crops its sides)');

/** A smooth synthetic photo (no real person or place), as JPEG. */
async function syntheticPhoto(width: number, height: number, quality = 88) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3;
    raw[i] = 128 + 90 * Math.sin(x / 41 + y / 97); raw[i + 1] = 120 + 80 * Math.cos(y / 29); raw[i + 2] = (x * 255 / width + y * 60 / height) % 256;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality }).toBuffer();
}

const large = await syntheticPhoto(2400, 1350);
const kept = await compressNewsPhoto(large);
assert.equal(kept.mime, 'image/avif');
assert.equal(kept.encoder, PHOTO_ENCODER);
assert.deepEqual([kept.width, kept.height, kept.sourceWidth, kept.sourceHeight], [1451, 816, 2400, 1350]);
assert.ok(kept.data.length < large.length / 2 && kept.data.length <= NEWS_PHOTO_MAX_BYTES, `kept ${kept.data.length} of ${large.length} bytes`);
const keptMeta = await sharp(kept.data).metadata();
assert.deepEqual([keptMeta.width, keptMeta.height], [1451, 816], 'The kept bytes decode at the kept size');
const small = await syntheticPhoto(600, 400, 70);
const keptSmall = await compressNewsPhoto(small);
assert.deepEqual([keptSmall.width, keptSmall.height], [600, 400], 'A small source is never made larger');
assert.ok(keptSmall.data.length <= small.length, 'A small source is kept as it is unless encoding makes it smaller');
await assert.rejects(compressNewsPhoto(Buffer.from('not a photo')), 'Bytes that are not a photo are refused');

// The packaged server: a CommonJS bundle with packages outside it, found only through NODE_PATH (desktop boot.cjs). The
// encoder must load that way too (13 Dec 2026: import('sharp') failed there, so no photo was kept).
{
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'news-photo-packaged-'));
  try {
    const bundled = await build({
      entryPoints: [fileURLToPath(new URL('../src/features/global-feed/server/canonical/newsPhotoKeeper.ts', import.meta.url))],
      bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', logLevel: 'silent',
    });
    fs.writeFileSync(path.join(outside, 'keeper.cjs'), bundled.outputFiles[0].text);
    fs.writeFileSync(path.join(outside, 'boot.cjs'), [
      "process.env.NODE_PATH = process.env.GODS_EYE_NODE_MODULES_DIR; require('node:module').Module._initPaths();",
      "const { compressNewsPhoto } = require('./keeper.cjs'), sharp = require('sharp');",
      "sharp({ create: { width: 640, height: 400, channels: 3, background: { r: 40, g: 90, b: 140 } } }).png().toBuffer()",
      "  .then(compressNewsPhoto).then(kept => console.log(JSON.stringify({ mime: kept.mime, width: kept.width })), error => console.log(JSON.stringify({ error: error.message })));",
    ].join('\n'));
    const run = spawnSync(process.execPath, [path.join(outside, 'boot.cjs')], {
      cwd: outside, encoding: 'utf8', timeout: 60_000,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GODS_EYE_NODE_MODULES_DIR: fileURLToPath(new URL('../node_modules', import.meta.url)) },
    });
    assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').pop() || '{}'), { mime: 'image/avif', width: 640 }, `The packaged layout loads the encoder: ${run.stdout}${run.stderr}`);
  } finally { fs.rmSync(outside, { recursive: true, force: true }); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'news-photos-'));
const previous = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'memory');
const file = path.join(root, 'runtime.sqlite');
const store = new IntelRuntimeStore(file);
const db = new Database(file);
db.pragma('foreign_keys = ON');
try {
  const article = (id: string, imageUrl: string | null, title = 'Report ' + id) => store.ingestCanonicalNewsObservation({
    provider: 'global-feed', producerId: 'fixture-photos', externalId: id, url: 'https://example.org/story/' + id, title, summary: 'Synthetic report',
    content: 'Synthetic body', publisher: 'Example publisher', publishedAt: '2026-12-12T12:00:00Z', imageUrl, topic: 'world',
  });
  const older = article('older', 'https://example.org/older.jpg');
  const photos = new NewsPhotoStore(db);
  assert.deepEqual(photos.pending(10), [], 'Revisions that existed when the keeper first ran are not given a photo');
  const a = article('a', 'https://example.org/a.jpg');
  const b = article('b', null);
  const a2 = article('a', 'https://example.org/a.jpg', 'Report a, updated');
  const c = article('c', null);
  const d = article('d', 'https://example.org/d.jpg');
  const e = article('e', 'https://example.org/e.gif');
  assert.notEqual(a.revision.id, a2.revision.id); assert.equal(a.article.id, a2.article.id);

  const fetched: string[] = [];
  let allowed = true, savingPaused = false, pauseOnFetch = false;
  const keeper = createNewsPhotoKeeper({
    store: photos, allowed: () => allowed, savingPaused: () => savingPaused,
    // The feed's rule stands in here: the revision's own image, else the article page's hero image.
    feedPhoto: async (revision) => revision.imageUrl || (revision.articleUrl?.endsWith('/b') ? 'https://example.org/b-hero.jpg' : ''),
    fetchImage: async (url) => {
      fetched.push(url);
      if (pauseOnFetch) savingPaused = true;
      if (url.endsWith('/d.jpg')) throw Error('Image source is unavailable or too large.');
      if (url.endsWith('/e.gif')) throw Error('Animated images are not supported inline.');
      return { bytes: large, mime: 'image/jpeg' };
    },
  });
  allowed = false;
  assert.equal(await keeper.runOnce(10), 0);
  assert.equal(keeper.status().state, 'waiting', 'No photo is fetched while background work is not allowed');
  allowed = true;
  pauseOnFetch = true;
  assert.equal(await keeper.runOnce(10), 0, 'A pause during the photo fetch prevents a durable write');
  assert.equal(keeper.status().state, 'full');
  assert.equal(photos.photo(a.revision.id), null);
  assert.equal(photos.pending(10)[0].id, a.revision.id, 'The interrupted revision remains retryable');
  pauseOnFetch = false;
  savingPaused = false;
  fetched.length = 0;
  assert.equal(await keeper.runOnce(10), 6);
  assert.deepEqual(fetched, ['https://example.org/a.jpg', 'https://example.org/b-hero.jpg', 'https://example.org/d.jpg', 'https://example.org/e.gif'], 'The same article and source URL are fetched once');
  const photoA = photos.photo(a.revision.id)!;
  assert.equal(photoA.mime, 'image/avif'); assert.equal(photoA.sourceUrl, 'https://example.org/a.jpg');
  assert.deepEqual([photoA.width, photoA.height, photoA.tier], [889, 500, 'card'], 'A new photo is kept at card size: the card box (800 x 500) covered, the source shape kept');
  assert.equal(photos.photo(a2.revision.id)!.sha256, photoA.sha256, 'A new revision with the same photo names the same kept copy');
  assert.equal(photos.photo(b.revision.id)!.sourceUrl, 'https://example.org/b-hero.jpg', 'An article with no own image keeps the hero photo its feed card shows');
  // The publisher supplies its hero in the page only. A kept file must make it to the library even with a null feed URL.
  {
    const record={kind:'evidence' as const,displayLabel:'A saved article without feed media',metadata:{
      upstreamId:'canonical-news-revision:'+b.revision.id,canonicalArticleId:b.article.id,canonicalRevisionId:b.revision.id}};
    store.upsertWorldMemoryObject({id:'photo-row',...record});
    const row=store.listWorldMemoryObjects({collection:'all',limit:50,includeTotal:false}).objects.find(o=>o.id==='photo-row')!;
    assert.ok(row);
    assert.ok(!row.metadata.publicSourceImageUrl);
    assert.equal(memorySourcePresentation(row).publication?.savedPhotoRevisionId,b.revision.id);
    assert.equal(memorySourcePresentation({...row,sensitivity:'restricted'}).publication,undefined);
    assert.equal(memorySourcePresentation({...row,metadata:{...row.metadata,sourceApp:'Gmail'}}).publication,undefined);
    assert.equal(memorySourcePresentation({...row,metadata:{...row.metadata,savedPhotoRevisionId:'other'}}).publication?.savedPhotoRevisionId,undefined);
  }
  assert.equal(photos.photo(c.revision.id), null);
  assert.equal(photos.photo(older.revision.id), null);
  const failures = db.prepare('SELECT revision_id AS id, reason, retry_after AS retryAfter FROM intel_news_photo_failures ORDER BY reason').all() as { id: string; reason: string; retryAfter: string | null }[];
  const waitingPlan = (db.prepare("EXPLAIN QUERY PLAN SELECT r.id FROM (SELECT revision_id, retry_after FROM intel_news_photo_failures WHERE retry_after IS NOT NULL AND retry_after <= '9' ORDER BY retry_after LIMIT 2) f CROSS JOIN intel_news_article_revisions r ON r.id = f.revision_id ORDER BY f.retry_after").all() as { detail: string }[]).map((row) => row.detail).join(' | ');
  assert.doesNotMatch(waitingPlan, /SCAN (r|intel_news_article_revisions)/, 'the retry list is picked before the articles are read');
  assert.deepEqual(failures.map((row) => [row.id, row.retryAfter === null]), [[e.revision.id, true], [d.revision.id, false], [c.revision.id, true]], 'A fetch failure is tried again later; an animated image and no photo are not');
  assert.deepEqual(keeper.status().older, { articles: 1, withPhotoAddress: 1, done: true }, 'Only articles kept before the keeper first ran are counted for the owner');
  const stats = photos.stats();
  assert.deepEqual([stats.photos, stats.revisions, stats.failed, stats.waiting], [1, 3, 3, 0]);
  const row = db.prepare('SELECT source_bytes AS sourceBytes, source_width AS sourceWidth FROM intel_news_revision_photos WHERE revision_id = ?').get(a.revision.id) as { sourceBytes: number; sourceWidth: number };
  assert.deepEqual([row.sourceBytes, row.sourceWidth], [large.length, 2400], 'The source size is recorded beside the kept copy');

  // The article record shows the kept copy: the catalog names the revision, and Neural Map reads the copy first.
  store.upsertWorldMemoryObject({ id: 'record-a', kind: 'evidence', displayLabel: 'Report a', metadata: { canonicalArticleId: a.article.id, canonicalRevisionId: a.revision.id, upstreamId: 'canonical-news-revision:' + a.revision.id }, reviewStatus: 'unreviewed' });
  store.upsertWorldMemoryObject({ id: 'record-c', kind: 'evidence', displayLabel: 'Report c', metadata: { canonicalArticleId: c.article.id, canonicalRevisionId: c.revision.id, upstreamId: 'canonical-news-revision:' + c.revision.id }, reviewStatus: 'unreviewed' });
  const rows = store.listWorldMemoryObjects({ objectIds: ['record-a', 'record-c'], compactMetadata: true, limit: 2 }).objects;
  const byId = Object.fromEntries(rows.map((object) => [object.id, object.metadata]));
  assert.equal(byId['record-a'].savedPhotoRevisionId, a.revision.id);
  assert.equal(byId['record-c'].savedPhotoRevisionId ?? null, null);

  const entity = (metadata: Record<string, unknown>, sensitivity?: string) => ({ id: 'n', name: 'Report a', type: 'document', source: 'Example publisher', metadata: { recordType: 'evidence', mediaBasis: 'retained_canonical_revision', publicSourceImageUrl: 'https://example.org/a.jpg', ...metadata, ...(sensitivity ? { sensitivity } : {}) } }) as never;
  const preview = neuralNodePreview(entity({ savedPhotoRevisionId: a.revision.id }));
  assert.equal(preview.photo, '/api/news/canonical/revisions/' + encodeURIComponent(a.revision.id) + '/photo');
  assert.equal(preview.image, 'https://example.org/a.jpg', 'The publisher address stays for Lens and source links');
  assert.equal(neuralNodePreview(entity({})).photo, '/api/connectors/research/image?url=' + encodeURIComponent('https://example.org/a.jpg'), 'Without a kept copy the recorded photo shows as before');
  assert.equal(neuralNodePreview(entity({ savedPhotoRevisionId: a.revision.id }, 'private')).photo, null, 'A private record shows no photo');
  assert.equal(neuralNodePicture(entity({ savedPhotoRevisionId: a.revision.id }), 'source')?.url, preview.photo + '?size=small', 'The node token reads the thumbnail of the kept copy');

  // The keeper asks for the size of all photos before each pass, every 45 s. The sum reads the index of the sizes, never the
  // rows that hold the photos: those are scattered, and reading them held every view for 5 to 10 s (19 Dec 2026).
  {
    const asked: string[] = [], proto = Database.prototype as any, prepare = proto.prepare;
    proto.prepare = function (sql: string) { asked.push(sql); return prepare.call(this, sql); };
    try { assert.equal(await keeper.runOnce(10), 0); photos.stats(); photos.removeUnused(); assert.equal(photos.totalBytes(), photoA.bytes); } finally { proto.prepare = prepare; }
    const reads = [...new Set(asked)].filter((sql) => /^\s*(SELECT|DELETE)/i.test(sql) && /FROM intel_news_photos\b/.test(sql) && !/data\b/.test(sql));
    assert.ok(reads.length >= 3, 'the two sums and the look for unused photos were seen');
    for (const sql of reads) {
      const plan = (db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...Array((sql.match(/\?/g) || []).length).fill(null)) as { detail: string }[]).map((step) => step.detail).join(' | ');
      assert.match(plan, /USING (?:COVERING )?INDEX/, `a read of the photo table goes through an index\n${sql}\n${plan}`);
      assert.match(plan, /intel_news_photos USING COVERING INDEX|\bp USING COVERING INDEX/, `no read walks the photos themselves\n${sql}\n${plan}`);
    }
  }

  // Sizes by use (owner, 20 Dec 2026). The expectations are the owner's days: opened in the last 2 days full; else card for
  // 7 days from keeping or the last opening, then thumb, then after 14 days only the preview.
  {
    const day = 86_400_000, t0 = Date.parse('2026-12-20T12:00:00.000Z'), ago = (days: number) => new Date(t0 - days * day).toISOString();
    const due = (tier: 'full' | 'card' | 'thumb' | 'preview', clockDays: number | string, usedDays: number | null) => tierDue({ tier, clockAt: typeof clockDays === 'string' ? clockDays : ago(clockDays), usedAt: usedDays === null ? null : ago(usedDays) }, t0);
    assert.deepEqual([due('card', 6.9, null), due('card', 7, null), due('card', 13.9, null), due('card', 14, null)], ['card', 'thumb', 'thumb', 'preview'], 'Unopened: card for a week, thumb for the next, then the preview');
    assert.deepEqual([due('full', 30, 1.9), due('full', 30, 2), due('full', 30, 7.5), due('full', 30, 15)], ['full', 'card', 'thumb', 'preview'], 'Opened: full for 2 days, then the clock runs from the last opening');
    assert.equal(due('full', 1, null), 'card', 'A full photo nobody opened goes to card at once');
    assert.equal(due('thumb', 0, 0), 'thumb', 'The rule never makes a photo larger');
    assert.equal(due('card', -3, null), 'card', 'A clock in the future counts as now');
    assert.equal(due('card', 'not a date', null), 'card', 'A clock that cannot be read never makes a photo smaller');

    let clock = Date.parse(photos.stored(photoA.sha256)!.clockAt!) + 3 * day;
    const tiered = new NewsPhotoStore(db, () => new Date(clock));
    const sources: string[] = [];
    let publisherHas: Buffer | null = large, drive: Buffer | null = null;
    const tierKeeper = createNewsPhotoKeeper({
      store: tiered, allowed: () => true, now: () => clock, feedPhoto: async () => '',
      fetchImage: async (url) => { sources.push(url); if (!publisherHas) throw Error('Image source is unavailable or too large.'); return { bytes: publisherHas, mime: 'image/jpeg' }; },
      coldCopy: async () => drive,
    });
    const read = () => tiered.photo(a.revision.id)!;
    assert.equal(read().tier, 'card');
    // A detail view: the card copy shows at once; the full copy is made from the publisher's photo for the next look.
    const opened = await tierKeeper.ensure(a.revision.id, 'full');
    assert.deepEqual([opened?.tier, opened?.width, opened?.height], ['full', 1451, 816], 'A detail view brings the full size back');
    assert.deepEqual(sources, ['https://example.org/a.jpg'], 'From the address the photo was kept from');
    assert.equal(read().sha256, photoA.sha256, 'The photo keeps its identity when its size changes');
    assert.equal(photos.photo(a2.revision.id)!.tier, 'full', 'Every revision naming the photo sees the larger copy');
    assert.equal(await tierKeeper.ensure(a.revision.id, 'thumb').then((photo) => photo?.tier), 'full', 'A smaller ask is served from what is kept, with no fetch');
    assert.equal(sources.length, 1);
    // Two days after the last opening, with background work allowed: one step down per due photo, oldest first.
    clock += 2 * day + 60_000;
    await tierKeeper.runOnce(0);
    assert.deepEqual([read().tier, read().width, read().height], ['card', 889, 500], 'Not opened again for 2 days: card size');
    clock += 7 * day;
    await tierKeeper.runOnce(0);
    assert.deepEqual([read().tier, read().width, read().height], ['thumb', 445, 250], 'A week later: thumb, made from the card copy (889 x 500 to 400 x 250 covered)');
    clock += 7 * day;
    await tierKeeper.runOnce(0);
    assert.deepEqual([read().tier, read().width, read().height], ['preview', 36, 20], 'After two weeks: only the 32 px preview');
    assert.ok(read().bytes < 1500, `the preview is about a kilobyte (${read().bytes} bytes)`);
    assert.equal(tierKeeper.status().shrunk, 3);
    // The publisher no longer has it: the Google Drive copy is used; with neither, the preview stays and nothing breaks.
    publisherHas = null;
    assert.equal(await tierKeeper.ensure(a.revision.id, 'thumb'), null, 'No copy anywhere: no better photo');
    assert.equal(read().tier, 'preview');
    drive = large;
    assert.equal((await tierKeeper.ensure(a.revision.id, 'thumb'))?.tier, 'thumb', 'The Drive copy brings it back');
    assert.equal(tierDue(tiered.stored(photoA.sha256) as any, clock + 6 * day), 'thumb', 'A photo brought back up is not taken straight down by the next pass');
    // A different picture at the same address (a changed shape) never takes the photo's place.
    publisherHas = await syntheticPhoto(800, 800); drive = null;
    assert.equal(await tierKeeper.ensure(a.revision.id, 'full'), null, 'A square photo at the address of a wide one is refused');
    assert.equal(read().tier, 'thumb');
    // A view's upgrade and the background step cannot undo each other: a replace that read an older row changes nothing.
    const before = tiered.stored(photoA.sha256)!;
    assert.equal(tiered.replace(photoA.sha256, { tier: 'card', bytes: before.bytes }, { tier: 'preview', data: Buffer.from('x'), mime: 'image/avif', width: 1, height: 1, encoder: 'x' }), false, 'A step from a tier the photo no longer has is refused');
    assert.equal(tiered.replace(photoA.sha256, { tier: 'thumb', bytes: before.bytes + 1 }, { tier: 'preview', data: Buffer.from('x'), mime: 'image/avif', width: 1, height: 1, encoder: 'x' }), false, 'Bytes that changed meanwhile are kept');
    assert.deepEqual([tiered.stored(photoA.sha256)!.tier, tiered.stored(photoA.sha256)!.bytes], ['thumb', before.bytes], 'Neither refused step changed the row');
    // Opening marks the photo used once a pass: the clock starts again from that opening.
    tiered.markUsed([[photoA.sha256, new Date(clock).toISOString()]]);
    assert.equal(tierDue(tiered.stored(photoA.sha256) as any, clock + day), 'thumb', 'An opened thumb photo is not made smaller for a week');
    assert.deepEqual(tiered.tiers(), { full: 0, card: 0, thumb: 1, preview: 0 });
    publisherHas = large;
    // The due list reads only the small table of steps, through its index.
    const plan = (db.prepare("EXPLAIN QUERY PLAN SELECT sha256 FROM intel_news_photo_tiers INDEXED BY idx_news_photo_tiers_due WHERE tier = 'card' AND clock_at < ? ORDER BY clock_at LIMIT 5").all('9') as { detail: string }[]).map((step) => step.detail).join(' | ');
    assert.match(plan, /idx_news_photo_tiers_due \(tier=\? AND clock_at<\?\)/);
    assert.doesNotMatch(plan, /TEMP B-TREE/);
  }

  // Bounds and removal.
  assert.throws(() => photos.save({ revisionId: c.revision.id, sourceUrl: 'https://example.org/c.jpg', sourceMime: 'image/jpeg', sourceBytes: 1, sourceWidth: 1, sourceHeight: 1, mime: 'image/avif', width: 10, height: 10, data: Buffer.alloc(NEWS_PHOTO_MAX_BYTES + 1, 1), encoder: 'x' }), /at most/);
  assert.throws(() => photos.save({ revisionId: c.revision.id, sourceUrl: 'https://example.org/c.svg', sourceMime: 'image/svg+xml', sourceBytes: 1, sourceWidth: 1, sourceHeight: 1, mime: 'image/svg+xml', width: 10, height: 10, data: Buffer.from('<svg/>'), encoder: 'x' }), /Only AVIF/);
  db.prepare('DELETE FROM intel_news_articles WHERE id = ?').run(a.article.id);
  assert.equal(photos.photo(a.revision.id), null, 'A removed article takes its revisions’ photo links with it');
  assert.equal(photos.removeUnused(), 0, 'A photo another revision still names stays');
  db.prepare('DELETE FROM intel_news_articles WHERE id = ?').run(b.article.id);
  assert.equal(photos.removeUnused(), 1, 'A photo no revision names is removed');
  assert.equal(photos.stats().photos, 0);
  // The look through all photos goes on from where the last call ended, and begins again after the last photo.
  const put = db.prepare("INSERT INTO intel_news_photos(sha256, mime, width, height, bytes, data, encoder, created_at) VALUES (?, 'image/avif', 1, 1, 1, x'00', 'test', '2026-12-19T00:00:00.000Z')");
  for (const name of ['a', 'b', 'c', 'd', 'e']) put.run(name.repeat(64));
  assert.deepEqual([photos.removeUnused(2), photos.removeUnused(2), photos.removeUnused(2), photos.stats().photos], [2, 2, 1, 0], 'every photo is looked at, two at a time');
  put.run('a'.repeat(64));
  assert.equal(photos.removeUnused(2), 1, 'the next look begins with the first photo');
} finally {
  db.close(); store.close();
  if (previous === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR; else process.env.GODS_EYE_WORLD_MEMORY_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Feed photos: each new article keeps its own feed photo once, compressed to the measured size; older records, private records and removed articles are handled.');
