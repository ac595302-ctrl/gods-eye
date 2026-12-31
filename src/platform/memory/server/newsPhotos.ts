import type { ColdCandidate, ColdKind } from './coldTier/coldTier';
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';

/** An article's own feed photo, kept in Unified Memory in a small form (owner, 12 Dec 2026: "compressed to the smallest
 * number without ruining quality on large screens").
 *
 * Canonical owner: this store, in the Memory file (migrations 75 and 76). Purpose: the article record shows its photo when the
 * publisher's copy is gone or slow. Identity: one copy per content hash; each revision names the photo its feed item
 * showed, with the source URL and the source's size, so the copy can be traced to its origin. Bounds: one photo at most
 * NEWS_PHOTO_MAX_BYTES; all photos at most NEWS_PHOTO_TOTAL_BYTES, and at that bound saving stops (nothing is removed to
 * make room). Removal: a revision's link goes with its revision (foreign key); a photo no revision names is removed by
 * `removeUnused`. Recovery: the tables are in the Memory file, so its backups hold them. Older revisions are not given a
 * photo here: the keeper starts after the newest revision that existed when it first ran. */
export const NEWS_PHOTO_MAX_BYTES = 400 * 1024;
export const NEWS_PHOTO_TOTAL_BYTES = 2 * 1024 ** 3;

/** Sizes by use (owner, 20 Dec 2026: "keep smaller photos for unopened articles and then make even smaller for a week and
 * de-load after a week ... for articles that were opened but haven't been opened again for 2 days, make them small as well").
 *
 * full 1,520 px wide at most (a detail view used it in the last 2 days) > card 800 px (a new photo; 59.6% of full on 129 real
 * photos) > thumb 400 px (19.9%) > preview 32 px (1.0%, blurred, shown at once while the larger one loads). The clock starts at
 * the later of keeping and the last use; a photo only goes down here. Going up is the keeper's work, on a view's demand (the
 * publisher's copy, else the Google Drive copy). The photo row keeps its first hash as its identity: its bytes change size. */
export type PhotoTier = 'full' | 'card' | 'thumb' | 'preview';
export const PHOTO_TIER_ORDER: readonly PhotoTier[] = ['preview', 'thumb', 'card', 'full'];
export const tierRank = (tier: PhotoTier) => PHOTO_TIER_ORDER.indexOf(tier);
export const PHOTO_AGES = { fullAfterUseDays: 2, cardDays: 7, thumbDays: 14 } as const;
const DAY = 86_400_000;

/** Article photos as a Google Drive offload kind (coldTier.ts; the owner's `coldPhotos` switch). A photo's copy goes to
 * Drive a day before it would go below card size, while the card (or full) copy is still here; the keeper then makes the
 * local copy smaller (the `mayShrink` rule) and brings the Drive copy back when the publisher no longer has the photo. The
 * value is the photo's bytes at that moment, under its hash. A photo removed later leaves its Drive copy (it is small and
 * names no record); nothing local is emptied here. */
export const NEWS_PHOTO_COLD = { table: 'intel_news_photos', column: 'data' } as const;
export function newsPhotoColdKind(): ColdKind {
  return {
    name: 'coldPhotos', ...NEWS_PHOTO_COLD,
    enabled: (settings) => settings.coldPhotos === 'on',
    collect(db, { now, maxRows, maxBytes }) {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_news_photo_tiers'").get()) return { rows: [], next: 0 };
      const cutoff = new Date(now - (PHOTO_AGES.cardDays - 1) * DAY).toISOString(), rows: ColdCandidate[] = [];
      const due = db.prepare(`SELECT t.sha256 AS id, p.data AS value FROM intel_news_photo_tiers t INDEXED BY idx_news_photo_tiers_due CROSS JOIN intel_news_photos p ON p.sha256 = t.sha256
        WHERE t.tier = ? AND t.clock_at < ? AND NOT EXISTS (SELECT 1 FROM memory_cold_rows c WHERE c.table_name = 'intel_news_photos' AND c.column_name = 'data' AND c.row_id = t.sha256)
        ORDER BY t.clock_at LIMIT ?`);
      let total = 0;
      for (const tier of ['card', 'full'] as const) {
        for (const row of due.all(tier, cutoff, maxRows - rows.length) as Array<{ id: string; value: Buffer }>) {
          if (rows.length && total + row.value.length > maxBytes) return { rows, next: 0 };
          rows.push({ id: row.id, value: row.value, stored: row.value.length }); total += row.value.length;
        }
        if (rows.length >= maxRows) break;
      }
      return { rows, next: 0 };
    },
    // The photo stays as it is here; only a photo removed meanwhile is not recorded.
    release: (db, row) => db.prepare('SELECT 1 FROM intel_news_photos WHERE sha256 = ?').get(row.id) ? 0 : null,
  };
}

/** The tier a photo should have at `now`: never above its present one. A time in the future counts as now. */
export function tierDue(photo: { tier: PhotoTier; clockAt: string | null; usedAt: string | null }, now: number): PhotoTier {
  // A clock that cannot be read counts as now: a broken date never makes a photo smaller.
  const at = (text: string | null) => { const value = Date.parse(text || ''); return Number.isFinite(value) ? Math.min(value, now) : NaN; };
  const used = at(photo.usedAt), started = at(photo.clockAt), clock = Math.max(Number.isFinite(started) ? started : now, Number.isFinite(used) ? used : -Infinity);
  const due: PhotoTier = Number.isFinite(used) && now - used < PHOTO_AGES.fullAfterUseDays * DAY ? 'full'
    : now - clock < PHOTO_AGES.cardDays * DAY ? 'card' : now - clock < PHOTO_AGES.thumbDays * DAY ? 'thumb' : 'preview';
  return tierRank(due) < tierRank(photo.tier) ? due : photo.tier;
}

export type NewsPhoto = { sha256: string; mime: string; width: number; height: number; bytes: number; data: Buffer; sourceUrl: string; savedAt: string; tier: PhotoTier; clockAt: string | null; usedAt: string | null };
export type NewsPhotoInput = {
  revisionId: string; sourceUrl: string; sourceMime: string | null; sourceBytes: number | null; sourceWidth: number | null; sourceHeight: number | null;
  mime: string; width: number; height: number; data: Buffer; encoder: string;
  /** The size step these bytes are (default full: a caller that does not say kept the measured full size). */
  tier?: PhotoTier;
};
export type PhotoSize = { tier: PhotoTier; data: Buffer; mime: string; width: number; height: number; encoder: string };
export type PendingRevision = { rowid: number; id: string; articleId: string; imageUrl: string | null; articleUrl: string | null };
export type NewsPhotoStats = { photos: number; bytes: number; revisions: number; failed: number; waiting: number };

const PHOTO_TYPES = new Set(['image/avif', 'image/webp', 'image/jpeg', 'image/png']);
const failure = (message: string) => Object.assign(Error(message), { statusCode: 400 });

export class NewsPhotoStore {
  constructor(private readonly db: Database.Database, private readonly now = () => new Date()) {}

  /** The kept photo of a revision, or null. */
  photo(revisionId: string): NewsPhoto | null {
    const row = this.db.prepare(`SELECT p.sha256, p.mime, p.width, p.height, p.bytes, p.data, l.source_url AS sourceUrl, l.saved_at AS savedAt,
      COALESCE(t.tier, 'full') AS tier, COALESCE(t.clock_at, l.saved_at) AS clockAt, t.used_at AS usedAt
      FROM intel_news_revision_photos l JOIN intel_news_photos p ON p.sha256 = l.photo_sha256 LEFT JOIN intel_news_photo_tiers t ON t.sha256 = p.sha256
      WHERE l.revision_id = ?`).get(revisionId) as NewsPhoto | undefined;
    return row || null;
  }

  /** Photos whose size step is due to go down at `now`, a few at a time. Only the small table of steps is read. */
  dueToShrink(limit: number, now: number): Array<{ sha256: string; tier: PhotoTier; clockAt: string; usedAt: string | null }> {
    const iso = (days: number) => new Date(now - days * DAY).toISOString(), rows: Array<{ sha256: string; tier: PhotoTier; clockAt: string; usedAt: string | null }> = [];
    const columns = 'SELECT sha256, tier, clock_at AS clockAt, used_at AS usedAt FROM intel_news_photo_tiers INDEXED BY idx_news_photo_tiers_due';
    // Oldest first within each step (one reads only that step's part of the index). Thumb photos first: a card photo can
    // wait for its Drive copy, and those waiting must not hold back the rest.
    for (const [sql, cutoff] of [
      [`${columns} WHERE tier = 'thumb' AND clock_at < ? ORDER BY clock_at LIMIT ?`, iso(PHOTO_AGES.thumbDays)],
      [`${columns} WHERE tier = 'full' AND (used_at IS NULL OR used_at < ?) ORDER BY clock_at LIMIT ?`, iso(PHOTO_AGES.fullAfterUseDays)],
      [`${columns} WHERE tier = 'card' AND clock_at < ? ORDER BY clock_at LIMIT ?`, iso(PHOTO_AGES.cardDays)],
    ] as const) {
      if (rows.length >= limit) break;
      rows.push(...(this.db.prepare(sql).all(cutoff, limit - rows.length) as typeof rows));
    }
    return rows.filter((row) => tierDue(row, now) !== row.tier);
  }

  /** A photo's bytes and step by its hash. */
  stored(sha256: string): (PhotoSize & { bytes: number; clockAt: string | null; usedAt: string | null }) | null {
    return (this.db.prepare(`SELECT p.data, p.mime, p.width, p.height, p.bytes, p.encoder, COALESCE(t.tier, 'full') AS tier, t.clock_at AS clockAt, t.used_at AS usedAt
      FROM intel_news_photos p LEFT JOIN intel_news_photo_tiers t ON t.sha256 = p.sha256 WHERE p.sha256 = ?`).get(sha256) as (PhotoSize & { bytes: number; clockAt: string | null; usedAt: string | null }) | undefined) || null;
  }

  /** Puts another size of a photo in place of its bytes, only if the row is still what was read (step and size): a view's
   * upgrade and the background shrink can meet, and the later one must not undo the other. */
  replace(sha256: string, expect: { tier: PhotoTier; bytes: number }, next: PhotoSize): boolean {
    if (!PHOTO_TYPES.has(next.mime) || !next.data.length || next.data.length > NEWS_PHOTO_MAX_BYTES) return false;
    const swap = this.db.transaction(() => {
      const now = this.now().toISOString();
      const step = this.db.prepare(`UPDATE intel_news_photo_tiers SET tier = ?, changed_at = ? WHERE sha256 = ? AND tier = ?`).run(next.tier, now, sha256, expect.tier).changes
        || (expect.tier === 'full' ? this.db.prepare(`INSERT OR IGNORE INTO intel_news_photo_tiers(sha256, tier, clock_at, changed_at) SELECT sha256, ?, created_at, ? FROM intel_news_photos WHERE sha256 = ?
          AND NOT EXISTS (SELECT 1 FROM intel_news_photo_tiers WHERE sha256 = ?)`).run(next.tier, now, sha256, sha256).changes : 0);
      if (!step) return false;
      const changed = this.db.prepare('UPDATE intel_news_photos SET data = ?, bytes = ?, mime = ?, width = ?, height = ?, encoder = ? WHERE sha256 = ? AND bytes = ?')
        .run(next.data, next.data.length, next.mime, next.width, next.height, next.encoder.slice(0, 80), sha256, expect.bytes).changes;
      if (!changed) throw Object.assign(Error('changed meanwhile'), { changedMeanwhile: true });
      // A larger copy restarts the clock, so the next pass does not take it straight back down; a full copy was opened.
      if (tierRank(next.tier) > tierRank(expect.tier)) this.db.prepare(`UPDATE intel_news_photo_tiers SET clock_at = ?${next.tier === 'full' ? ', used_at = ?' : ''} WHERE sha256 = ?`).run(...(next.tier === 'full' ? [now, now, sha256] : [now, sha256]));
      return true;
    });
    try { return swap(); } catch (error) { if ((error as { changedMeanwhile?: boolean }).changedMeanwhile) return false; throw error; }
  }

  /** Detail views showed these photos at these times: each clock starts again from its opening (never earlier than it
   * stood). One short write for many uses. */
  markUsed(uses: ReadonlyArray<readonly [sha256: string, at: string]>) {
    if (!uses.length) return;
    const mark = this.db.prepare('UPDATE intel_news_photo_tiers SET used_at = MAX(COALESCE(used_at, ?), ?), clock_at = MAX(clock_at, ?) WHERE sha256 = ?');
    this.db.transaction(() => { for (const [sha, at] of uses) mark.run(at, at, at, sha); })();
  }

  /** How many photos are at each step (from the small table only). */
  tiers(): Record<PhotoTier, number> {
    const counts = { full: 0, card: 0, thumb: 0, preview: 0 } as Record<PhotoTier, number>;
    for (const row of this.db.prepare('SELECT tier, COUNT(*) AS n FROM intel_news_photo_tiers GROUP BY tier').all() as Array<{ tier: PhotoTier; n: number }>) if (row.tier in counts) counts[row.tier] = row.n;
    return counts;
  }

  has(revisionId: string) {
    return !!this.db.prepare('SELECT 1 FROM intel_news_revision_photos WHERE revision_id = ?').get(revisionId);
  }

  /** Another revision of the same article that kept the photo of this source URL: its copy serves this revision too. */
  sameSource(articleId: string, sourceUrl: string): string | null {
    const row = this.db.prepare(`SELECT l.photo_sha256 AS sha FROM intel_news_revision_photos l JOIN intel_news_article_revisions r ON r.id = l.revision_id
      WHERE r.article_id = ? AND l.source_url = ? LIMIT 1`).get(articleId, sourceUrl) as { sha: string } | undefined;
    return row?.sha || null;
  }

  /** Keeps the photo once and names it for the revision. Refuses a photo over the per-photo bound, an unknown type, and
   * a new photo that would pass the total bound. */
  save(input: NewsPhotoInput): { sha256: string; reused: boolean } {
    if (!PHOTO_TYPES.has(input.mime)) throw failure('Only AVIF, WebP, JPEG and PNG photos are kept.');
    if (!input.data.length || input.data.length > NEWS_PHOTO_MAX_BYTES) throw failure(`A kept photo is at most ${NEWS_PHOTO_MAX_BYTES} bytes.`);
    if (!(input.width > 0 && input.height > 0 && input.width <= 8192 && input.height <= 8192)) throw failure('Photo size is not valid.');
    const sha256 = createHash('sha256').update(input.data).digest('hex');
    return this.db.transaction(() => {
      const known = !!this.db.prepare('SELECT 1 FROM intel_news_photos WHERE sha256 = ?').get(sha256);
      if (!known) {
        if (this.totalBytes() + input.data.length > NEWS_PHOTO_TOTAL_BYTES) throw Object.assign(Error('Photo storage is full.'), { statusCode: 507, full: true });
        const at = this.now().toISOString();
        this.db.prepare('INSERT INTO intel_news_photos(sha256, mime, width, height, bytes, data, encoder, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(sha256, input.mime, input.width, input.height, input.data.length, input.data, input.encoder.slice(0, 80), at);
        this.db.prepare('INSERT OR IGNORE INTO intel_news_photo_tiers(sha256, tier, clock_at) VALUES (?, ?, ?)').run(sha256, input.tier || 'full', at);
      }
      this.link(input.revisionId, sha256, input);
      return { sha256, reused: known };
    })();
  }

  /** Names an already kept photo for another revision (same article, same source URL). */
  reuse(revisionId: string, sha256: string, source: Pick<NewsPhotoInput, 'sourceUrl' | 'sourceMime' | 'sourceBytes' | 'sourceWidth' | 'sourceHeight'>) {
    this.db.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM intel_news_photos WHERE sha256 = ?').get(sha256)) throw failure('That photo is not kept.');
      this.link(revisionId, sha256, source);
    })();
  }

  private link(revisionId: string, sha256: string, source: Pick<NewsPhotoInput, 'sourceUrl' | 'sourceMime' | 'sourceBytes' | 'sourceWidth' | 'sourceHeight'>) {
    this.db.prepare(`INSERT INTO intel_news_revision_photos(revision_id, photo_sha256, source_url, source_mime, source_bytes, source_width, source_height, saved_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(revision_id) DO NOTHING`)
      .run(revisionId, sha256, source.sourceUrl.slice(0, 2048), source.sourceMime, source.sourceBytes, source.sourceWidth, source.sourceHeight, this.now().toISOString());
    this.db.prepare('DELETE FROM intel_news_photo_failures WHERE revision_id = ?').run(revisionId);
  }

  /** A revision whose photo could not be kept. `retryAfter` null: not asked again (no photo, unsupported, too large). */
  fail(revisionId: string, reason: string, retryAfter: Date | null) {
    this.db.prepare(`INSERT INTO intel_news_photo_failures(revision_id, reason, retry_after, attempts, updated_at) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(revision_id) DO UPDATE SET reason = excluded.reason, retry_after = excluded.retry_after, attempts = attempts + 1, updated_at = excluded.updated_at`)
      .run(revisionId, reason.slice(0, 200), retryAfter?.toISOString() ?? null, this.now().toISOString());
  }

  attempts(revisionId: string) {
    return (this.db.prepare('SELECT attempts FROM intel_news_photo_failures WHERE revision_id = ?').get(revisionId) as { attempts: number } | undefined)?.attempts || 0;
  }

  /** Where the keeper started: revisions with a larger rowid are new. Set once, on the keeper's first run. */
  startAfter(): number {
    const kept = this.db.prepare("SELECT value FROM intel_news_photo_state WHERE key = 'start-after'").get() as { value: string } | undefined;
    if (kept) return Number(kept.value);
    const newest = (this.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS id FROM intel_news_article_revisions').get() as { id: number }).id;
    this.db.prepare("INSERT INTO intel_news_photo_state(key, value) VALUES ('start-after', ?), ('cursor', ?) ON CONFLICT(key) DO NOTHING").run(String(newest), String(newest));
    this.db.prepare("INSERT INTO intel_news_photo_state(key, value) VALUES ('started-at', ?) ON CONFLICT(key) DO NOTHING").run(this.now().toISOString());
    const articles = (this.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS id FROM intel_news_articles').get() as { id: number }).id;
    this.db.prepare("INSERT INTO intel_news_photo_state(key, value) VALUES ('older-last', ?) ON CONFLICT(key) DO NOTHING").run(String(articles));
    return newest;
  }

  cursor(): number {
    this.startAfter();
    return Number((this.db.prepare("SELECT value FROM intel_news_photo_state WHERE key = 'cursor'").get() as { value: string }).value);
  }

  advance(rowid: number) {
    this.db.prepare("UPDATE intel_news_photo_state SET value = ? WHERE key = 'cursor' AND CAST(value AS INTEGER) < ?").run(String(rowid), rowid);
  }

  /** New revisions after the cursor, oldest first. */
  pending(limit: number): PendingRevision[] {
    return this.db.prepare(`SELECT r.rowid AS rowid, r.id, r.article_id AS articleId, r.image_url AS imageUrl, a.normalized_url AS articleUrl
      FROM intel_news_article_revisions r JOIN intel_news_articles a ON a.id = r.article_id WHERE r.rowid > ? ORDER BY r.rowid LIMIT ?`).all(this.cursor(), limit) as PendingRevision[];
  }

  /** New revisions whose photo failed for a while and may be asked for again. The few are picked from the failures first:
   * joined before the sort, every waiting revision and its article were read from the disk each pass (2.4 s on the operator's
   * store, 20 Dec 2026). A failure goes when its revision does, so each picked row has one. */
  due(limit: number): PendingRevision[] {
    return this.db.prepare(`SELECT r.rowid AS rowid, r.id, r.article_id AS articleId, r.image_url AS imageUrl, a.normalized_url AS articleUrl
      FROM (SELECT revision_id, retry_after FROM intel_news_photo_failures WHERE retry_after IS NOT NULL AND retry_after <= ? ORDER BY retry_after LIMIT ?) f
      CROSS JOIN intel_news_article_revisions r ON r.id = f.revision_id CROSS JOIN intel_news_articles a ON a.id = r.article_id ORDER BY f.retry_after`).all(this.now().toISOString(), limit) as PendingRevision[];
  }

  private sweptTo = '';

  /** Removes photos no revision names (their revisions were removed). Each call looks at the next `slice` photos and goes
   * on from there, so a full look through a large store never holds the server (19 Dec 2026: 2.8 s in one call). Only the
   * two indexes are read, not the photos. */
  removeUnused(slice = 250) {
    const next = this.db.prepare(`SELECT p.sha256, EXISTS(SELECT 1 FROM intel_news_revision_photos l WHERE l.photo_sha256 = p.sha256) AS named
      FROM intel_news_photos p WHERE p.sha256 > ? ORDER BY p.sha256 LIMIT ?`).all(this.sweptTo, slice) as { sha256: string; named: number }[];
    this.sweptTo = next.length < slice ? '' : next[next.length - 1].sha256;
    const unused = next.filter((photo) => !photo.named);
    if (!unused.length) return 0;
    // The step row goes too, whether or not this connection enforces the foreign key.
    const remove = this.db.prepare('DELETE FROM intel_news_photos WHERE sha256 = ?'), step = this.db.prepare('DELETE FROM intel_news_photo_tiers WHERE sha256 = ?');
    return this.db.transaction(() => unused.reduce((removed, photo) => { step.run(photo.sha256); return removed + remove.run(photo.sha256).changes; }, 0))();
  }

  /** Counts, a slice of articles at a time, the articles kept before the keeper first ran and how many of them have a
   * photo address on their current revision (the owner decides whether older records get a photo; nothing is changed
   * here). `done` once every older article is counted; `first` is true only on the call that finished. */
  countOlder(slice = 500): { articles: number; withPhotoAddress: number; done: boolean; first: boolean } {
    const state = (key: string) => (this.db.prepare('SELECT value FROM intel_news_photo_state WHERE key = ?').get(key) as { value: string } | undefined)?.value;
    const put = (key: string, value: string | number) => this.db.prepare('INSERT INTO intel_news_photo_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
    if (state('older-done')) return { articles: Number(state('older-articles') || 0), withPhotoAddress: Number(state('older-with-url') || 0), done: true, first: false };
    this.startAfter();
    const last = state('older-last') || '0';
    const cursor = Number(state('older-cursor') || 0), end = Math.min(Number(last), cursor + slice);
    const counted = this.db.prepare(`SELECT COUNT(*) AS articles, COALESCE(SUM(r.image_url IS NOT NULL AND r.image_url <> ''), 0) AS withUrl
      FROM intel_news_articles a LEFT JOIN intel_news_article_revisions r ON r.id = a.current_revision_id WHERE a.rowid > ? AND a.rowid <= ?`).get(cursor, end) as { articles: number; withUrl: number };
    const articles = Number(state('older-articles') || 0) + counted.articles, withPhotoAddress = Number(state('older-with-url') || 0) + counted.withUrl;
    this.db.transaction(() => { put('older-articles', articles); put('older-with-url', withPhotoAddress); put('older-cursor', end); if (end >= Number(last)) put('older-done', this.now().toISOString()); })();
    return { articles, withPhotoAddress, done: end >= Number(last), first: end >= Number(last) };
  }

  /** The size of all kept photos, read from an index of the sizes (migration 76): never from the rows that hold them. */
  totalBytes() {
    return (this.db.prepare('SELECT COALESCE(SUM(bytes), 0) AS bytes FROM intel_news_photos').get() as { bytes: number }).bytes;
  }

  stats(): NewsPhotoStats {
    const photos = this.db.prepare('SELECT COUNT(*) AS photos, COALESCE(SUM(bytes), 0) AS bytes FROM intel_news_photos').get() as { photos: number; bytes: number };
    const revisions = (this.db.prepare('SELECT COUNT(*) AS n FROM intel_news_revision_photos').get() as { n: number }).n;
    const failed = (this.db.prepare('SELECT COUNT(*) AS n FROM intel_news_photo_failures').get() as { n: number }).n;
    const waiting = (this.db.prepare('SELECT COUNT(*) AS n FROM intel_news_article_revisions WHERE rowid > ?').get(this.cursor()) as { n: number }).n;
    return { ...photos, revisions, failed, waiting };
  }
}
