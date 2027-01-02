import fs from 'node:fs';
import { keepNoDecodedPictures } from '../../../../platform/media/server/smallPicture';
import { NEWS_PHOTO_MAX_BYTES, NEWS_PHOTO_TOTAL_BYTES, tierDue, tierRank, type NewsPhoto, type NewsPhotoStore, type PendingRevision, type PhotoTier } from '../../../../platform/memory/server/newsPhotos';
import { createRequire } from 'node:module';
import { namedBackgroundWork } from '../../../../platform/process/server/backgroundWork';

/** Keeps each newly admitted article's own feed photo in Memory, compressed (owner, 12 Dec 2026: "compressed to the
 * smallest number without ruining quality on large screens"). Nothing here calls a model.
 *
 * Size: the largest place a feed photo is shown, measured in the app at a 2560 x 1440 window, is a 653 x 408 card that
 * fills its box, and the Reader shows the photo whole in a box up to 760 x 380. At 2x pixel density a kept photo covers
 * 1306 x 816 and fits 1520 x 760, whichever is larger; it is never made larger than its source.
 * Format: AVIF quality 55 (libvips through sharp, which the app already ships). On 16 real feed photos it kept 37% of
 * the source bytes (median 42 KB) with a median SSIM of 0.982 against the resized source; WebP needed 54% for 0.981.
 * A source that is already smaller, at the target size, stays as it is.
 *
 * Which photo: the one the feed card shows (`feedPhotoFor`, the feed's own rule). Never one found by a name.
 * Pace: one photo at a time, a few per pass, only while background work is allowed and the disk has room. A failure
 * that may pass (a slow or busy server) is tried again later; others are recorded and not tried again. */
export const PHOTO_BOX = { cover: [1306, 816], contain: [1520, 760] } as const;
/** The smaller steps (owner, 20 Dec 2026; newsPhotos.ts): the same rule at about 0.6, 0.3 and 0.025 of the full box. On
 * 129 real kept photos: card 59.6% of the full bytes, thumb 19.9%, preview 1.0%. */
export const PHOTO_TIER_BOX: Record<PhotoTier, { cover: readonly [number, number]; contain: readonly [number, number]; quality: number }> = {
  full: { ...PHOTO_BOX, quality: 55 }, card: { cover: [800, 500], contain: [800, 400], quality: 55 },
  thumb: { cover: [400, 250], contain: [400, 200], quality: 50 }, preview: { cover: [32, 20], contain: [32, 16], quality: 40 },
};
/** Effort 3, not 4 (21 Dec 2026): on ten photos at card size it takes 84 ms of processor time instead of 427 ms for the same
 * SSIM (0.983) and 4.7% more bytes; a thumb takes 25 ms instead of 121 ms for 2% more. Encoding the kept photos had used
 * most of the server's processor time. The 32-pixel preview keeps effort 4: it costs 3 ms and looks better. */
export const PHOTO_ENCODING = { format: 'avif', quality: 55, effort: 3 } as const;
const effortOf = (tier: PhotoTier) => tier === 'preview' ? 4 : PHOTO_ENCODING.effort;
export const PHOTO_ENCODER = `sharp avif q${PHOTO_ENCODING.quality} e${PHOTO_ENCODING.effort}`;
const PASS_MS = 45_000, PER_PASS = 6, RETRY_MS = 30 * 60_000, MAX_ATTEMPTS = 4, MIN_FREE_BYTES = 1.5e9;
/** Shrinking is CPU work for the encoder threads: a few photos a pass, only when background work is allowed. */
const SHRINK_PER_PASS = 40, UPGRADES_AT_ONCE = 3, UPGRADE_FETCH_MS = 8_000;

/** The kept size for a source of w x h at a step (full by default). */
export function photoTarget(width: number, height: number, tier: PhotoTier = 'full'): [number, number] {
  const box = PHOTO_TIER_BOX[tier];
  const scale = Math.min(1, Math.max(box.cover[0] / width, box.cover[1] / height, Math.min(box.contain[0] / width, box.contain[1] / height)));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

type SharpModule = typeof import('sharp');
let sharpModule: Promise<SharpModule | null> | null = null;
// require(), not import(): the packaged server finds its packages through NODE_PATH (boot.cjs), and import() does not
// read NODE_PATH (ERR_MODULE_NOT_FOUND in the packaged app, 13 Dec 2026).
const loadSharp = () => (sharpModule ||= Promise.resolve().then(() => createRequire(typeof __filename === 'string' ? __filename : import.meta.url)('sharp') as SharpModule).then(sharp => { keepNoDecodedPictures(sharp); return sharp; }).catch(() => null));

export type KeptPhoto = { data: Buffer; mime: string; width: number; height: number; encoder: string; sourceMime: string; sourceWidth: number; sourceHeight: number; tier: PhotoTier };

/** The photo in its kept form, or an error that says why not. */
export async function compressNewsPhoto(source: Buffer, sharp: SharpModule | null = null, tier: PhotoTier = 'full'): Promise<KeptPhoto> {
  const codec = sharp || await loadSharp();
  if (!codec) throw Object.assign(Error('The photo encoder is not available.'), { lasting: false });
  const meta = await codec(source, { limitInputPixels: 32_000_000, animated: false }).metadata();
  if (!meta.width || !meta.height || !meta.format) throw Object.assign(Error('The photo cannot be read.'), { lasting: true });
  const turned = (meta.orientation || 1) >= 5, width = turned ? meta.height : meta.width, height = turned ? meta.width : meta.height;
  const [tw, th] = photoTarget(width, height, tier), quality = PHOTO_TIER_BOX[tier].quality;
  const sourceMime = `image/${meta.format === 'jpg' ? 'jpeg' : meta.format === 'heif' ? 'avif' : meta.format}`;
  const data = await codec(source, { limitInputPixels: 32_000_000, animated: false }).rotate().resize(tw, th, { kernel: 'lanczos3' })
    .avif({ quality, effort: effortOf(tier) }).toBuffer();
  // A small source at its target size is kept as it is when encoding saves under a tenth: no second loss for little gain.
  const asIs = tw === width && th === height && !turned && ['image/jpeg', 'image/webp', 'image/avif'].includes(sourceMime) && source.length <= NEWS_PHOTO_MAX_BYTES && data.length > source.length * 0.9;
  const kept = asIs ? { data: source, mime: sourceMime, encoder: 'source as is' } : { data, mime: 'image/avif', encoder: quality === PHOTO_ENCODING.quality ? PHOTO_ENCODER : `sharp avif q${quality} e${effortOf(tier)}` };
  if (kept.data.length > NEWS_PHOTO_MAX_BYTES) throw Object.assign(Error('The photo is too large even when compressed.'), { lasting: true });
  return { ...kept, width: tw, height: th, sourceMime, sourceWidth: width, sourceHeight: height, tier };
}

export type NewsPhotoKeeperDeps = {
  store: NewsPhotoStore;
  /** The photo URL the feed card shows for this article, or ''. */
  feedPhoto: (revision: PendingRevision, signal: AbortSignal) => Promise<string>;
  /** The source bytes through the app's safe image reader. */
  fetchImage: (url: string, signal: AbortSignal) => Promise<{ bytes: Buffer; mime: string }>;
  /** Background work is allowed now (energy and foreground rules). */
  allowed: () => boolean;
  savingPaused?: () => boolean;
  dataDirectory?: string;
  compress?: (source: Buffer, tier: PhotoTier) => Promise<KeptPhoto>;
  now?: () => number;
  /** The Google Drive copy of a photo's bytes, when the offload holds one (coldTier.ts); null otherwise. */
  coldCopy?: (sha256: string, signal: AbortSignal) => Promise<Buffer | null>;
  /** Whether a photo may go below card size now: false while the offload is on and its Drive copy is not stored yet. */
  mayShrink?: (sha256: string, from: PhotoTier, to: PhotoTier) => boolean;
};

export type NewsPhotoKeeperStatus = { state: 'idle' | 'working' | 'waiting' | 'full' | 'disk-low' | 'no-encoder' | 'stopped'; kept: number; reused: number; failed: number; shrunk?: number; upgraded?: number; lastError: string | null; lastRunAt: string | null; older?: { articles: number; withPhotoAddress: number; done: boolean } };

export function createNewsPhotoKeeper(deps: NewsPhotoKeeperDeps) {
  const now = deps.now || Date.now, compress = deps.compress || ((source: Buffer, tier: PhotoTier) => compressNewsPhoto(source, null, tier));
  const status: NewsPhotoKeeperStatus = { state: 'idle', kept: 0, reused: 0, failed: 0, shrunk: 0, upgraded: 0, lastError: null, lastRunAt: null };
  // Photos a detail view showed since the last pass: written once a pass, not on each view.
  const uses = new Map<string, string>(), upgrades = new Map<string, Promise<NewsPhoto | null>>();
  let upgrading = 0;
  const flushUses = () => { if (!uses.size) return; const shown = [...uses]; uses.clear(); deps.store.markUsed(shown); };

  /** One photo one or more steps down (newsPhotos.ts tierDue). Re-encoded from the kept bytes; skipped when a view changed it. */
  const shrink = async (row: { sha256: string; tier: PhotoTier; clockAt: string; usedAt: string | null }) => {
    const to = tierDue(row, now());
    if (tierRank(to) >= tierRank(row.tier)) return;
    // Going below card size from card or full waits for the Drive copy when the owner asked for one (a thumb has none to wait for).
    if (tierRank(row.tier) >= tierRank('card') && tierRank(to) < tierRank('card') && deps.mayShrink && !deps.mayShrink(row.sha256, row.tier, to)) return;
    const stored = deps.store.stored(row.sha256);
    if (!stored || stored.tier !== row.tier) return;
    const smaller = await compress(stored.data, to);
    if (deps.store.replace(row.sha256, { tier: stored.tier, bytes: stored.bytes }, { tier: to, data: smaller.data, mime: smaller.mime, width: smaller.width, height: smaller.height, encoder: smaller.encoder })) status.shrunk = (status.shrunk || 0) + 1;
  };

  /** The photo at `want` or better, for a view. A detail view (`want` full) counts as a use. Below `want`, the publisher's
   * copy is read again (the same address; refused when its shape differs from the kept photo, so another picture never takes
   * its place), else the Google Drive copy; the result is kept at `want`. Coalesced per photo and step, at most three at once;
   * null when no better copy could be had (the caller shows the kept one). */
  const ensure = (revisionId: string, want: PhotoTier): Promise<NewsPhoto | null> => {
    const photo = deps.store.photo(revisionId);
    if (!photo) return Promise.resolve(null);
    if (want === 'full') uses.set(photo.sha256, new Date(now()).toISOString());
    if (deps.savingPaused?.()) return Promise.resolve(photo);
    if (tierRank(photo.tier) >= tierRank(want)) return Promise.resolve(photo);
    const key = photo.sha256 + ':' + want, running = upgrades.get(key);
    if (running) return running;
    if (upgrading >= UPGRADES_AT_ONCE) return Promise.resolve(null);
    upgrading++;
    const job = (async () => {
      const signal = AbortSignal.timeout(UPGRADE_FETCH_MS);
      let source: Buffer | null = null;
      try { source = (await deps.fetchImage(photo.sourceUrl, signal)).bytes; } catch { source = null; }
      let better = source ? await compress(source, want).catch(() => null) : null;
      const sameShape = (kept: KeptPhoto | null) => !!kept && Math.abs(kept.sourceWidth / kept.sourceHeight - photo.width / photo.height) <= 0.03 * (photo.width / photo.height);
      if (!sameShape(better)) {
        const cold = await deps.coldCopy?.(photo.sha256, signal).catch(() => null);
        better = cold ? await compress(cold, want).catch(() => null) : null;
        if (!sameShape(better)) return null;
      }
      if (!better || better.width <= photo.width) return null;
      if (deps.savingPaused?.()) return deps.store.photo(revisionId);
      if (!deps.store.replace(photo.sha256, { tier: photo.tier, bytes: photo.bytes }, { tier: want, data: better.data, mime: better.mime, width: better.width, height: better.height, encoder: better.encoder })) return deps.store.photo(revisionId);
      status.upgraded = (status.upgraded || 0) + 1;
      return deps.store.photo(revisionId);
    })().catch(() => null).finally(() => { upgrading--; upgrades.delete(key); });
    upgrades.set(key, job);
    return job;
  };
  let timer: ReturnType<typeof setTimeout> | null = null, running: Promise<void> | null = null, controller: AbortController | null = null, stopped = false;

  const diskLow = () => {
    if (!deps.dataDirectory) return false;
    try { const disk = fs.statfsSync(deps.dataDirectory); return Number(disk.bavail) * Number(disk.bsize) < MIN_FREE_BYTES; } catch { return false; }
  };

  const keep = async (revision: PendingRevision, signal: AbortSignal) => {
    if (deps.store.has(revision.id)) return;
    let url = '';
    try { url = await deps.feedPhoto(revision, signal); } catch (error) { if (signal.aborted) throw error; }
    if (deps.savingPaused?.()) throw Object.assign(new Error('Automatic saving paused.'), { full: true });
    if (!url) { deps.store.fail(revision.id, 'The feed item has no photo.', null); return; }
    const same = deps.store.sameSource(revision.articleId, url);
    if (same) { deps.store.reuse(revision.id, same, { sourceUrl: url, sourceMime: null, sourceBytes: null, sourceWidth: null, sourceHeight: null }); status.reused++; return; }
    try {
      const source = await deps.fetchImage(url, signal);
      signal.throwIfAborted();
      // A new photo is kept at card size: nobody has opened its article yet (owner, 20 Dec 2026).
      const photo = await compress(source.bytes, 'card');
      if (deps.savingPaused?.()) throw Object.assign(new Error('Automatic saving paused.'), { full: true });
      deps.store.save({ revisionId: revision.id, sourceUrl: url, sourceMime: photo.sourceMime, sourceBytes: source.bytes.length, sourceWidth: photo.sourceWidth, sourceHeight: photo.sourceHeight,
        mime: photo.mime, width: photo.width, height: photo.height, data: photo.data, encoder: photo.encoder, tier: 'card' });
      status.kept++;
    } catch (error) {
      if (signal.aborted) throw error;
      const record = error as { message?: string; lasting?: boolean; full?: boolean };
      // Storage full or no encoder: stop here, so the same revision is tried again once that changes.
      if (record.full || /encoder is not available/.test(String(record.message))) throw error;
      // The image reader refuses animated images and unknown formats or sizes; a retry gets the same bytes, so it is not tried again.
      const lasting = record.lasting === true || /not supported inline/i.test(String(record.message)) || deps.store.attempts(revision.id) + 1 >= MAX_ATTEMPTS;
      deps.store.fail(revision.id, String(record.message || 'The photo could not be kept.'), lasting ? null : new Date(now() + RETRY_MS));
      status.failed++; status.lastError = String(record.message || '').slice(0, 160) || null;
    }
  };

  /** One pass: new revisions after the cursor, then failures that are due. Returns how many revisions it looked at. */
  const runOnce = async (limit = PER_PASS) => {
    if (running) { await running; return 0; }
    let seen = 0;
    controller = new AbortController();
    const signal = controller.signal;
    running = (async () => {
      status.lastRunAt = new Date(now()).toISOString();
      flushUses();
      if (!deps.allowed()) { status.state = 'waiting'; return; }
      if (diskLow()) { status.state = 'disk-low'; return; }
      // At the total bound no new photo is kept, but shrinking goes on: it is what makes room again.
      const full = deps.savingPaused?.() || deps.store.totalBytes() > NEWS_PHOTO_TOTAL_BYTES - NEWS_PHOTO_MAX_BYTES;
      status.state = full ? 'full' : 'working';
      try {
        for (const revision of full ? [] : deps.store.pending(limit)) {
          if (signal.aborted || !deps.allowed() || deps.savingPaused?.()) break;
          await keep(revision, signal);
          deps.store.advance(revision.rowid); seen++;
        }
        for (const revision of full ? [] : deps.store.due(2)) {
          if (signal.aborted || !deps.allowed() || deps.savingPaused?.()) break;
          await keep(revision, signal); seen++;
        }
        if (seen) deps.store.removeUnused();
        // Then a few photos one step smaller (this pass's share; the rest wait for the next).
        for (const row of deps.store.dueToShrink(SHRINK_PER_PASS, now())) {
          if (signal.aborted || !deps.allowed()) break;
          await shrink(row).catch((error) => { status.lastError = String((error as Error)?.message || error).slice(0, 160); });
        }
        // The older articles are counted a slice per pass, for the owner's decision; one counts-only line when done.
        if (deps.allowed() && !signal.aborted) {
          const older = deps.store.countOlder();
          status.older = { articles: older.articles, withPhotoAddress: older.withPhotoAddress, done: older.done };
          if (older.first) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'news-photos-older', articles: older.articles, withPhotoAddress: older.withPhotoAddress }));
        }
        if (status.state === 'working') status.state = 'idle';
      } catch (error) {
        if ((error as { full?: boolean }).full) status.state = 'full';
        else if (/encoder is not available/.test(String((error as Error).message))) status.state = 'no-encoder';
        else if (!signal.aborted) { status.state = 'idle'; status.lastError = String((error as Error).message || '').slice(0, 160) || null; }
      }
    })();
    try { await running; } finally { running = null; controller = null; }
    return seen;
  };

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => { void namedBackgroundWork('news-photos', () => runOnce()).finally(schedule); }, PASS_MS);
    timer.unref?.();
  };

  return {
    start() { stopped = false; if (!timer) schedule(); },
    async stop() { stopped = true; status.state = 'stopped'; if (timer) clearTimeout(timer); timer = null; controller?.abort(); await running?.catch(() => undefined); try { flushUses(); } catch { /* the store may be closed */ } },
    runOnce,
    ensure,
    status: () => ({ ...status, ...deps.store.stats(), tiers: deps.store.tiers() }),
  };
}
