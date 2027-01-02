import { createHash } from 'node:crypto';
import { statfsSync, statSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { normalizeCanonicalNewsUrl } from '../../../../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { readStorageSettings, readCursor, saveCursor } from './storageSettings';
import type { IntelRuntimeStore } from '../intelRuntimeStore';
import { NewsPhotoStore } from '../newsPhotos';

type Db = Database.Database;
type Owner = Pick<IntelRuntimeStore, 'deleteWorldMemorySource'|'restoreWorldMemorySource'>;
const reason = 'automatic_unread_retention';
const day = 86_400_000;
const reserve = 3_000_000_000;
const keyFor = (url: string) => {
  const normalized = normalizeCanonicalNewsUrl(url);
  return normalized ? createHash('sha256').update(normalized).digest('hex') : '';
};

// The ledger belongs to this workspace. Only a brand new automatic admission can
// enter it. Absence from a browser's finite history is never proof of unread status.
export class FeedRetention {
  private checked = 0;
  private free: number|null = null;
  private photos: NewsPhotoStore;
  constructor(private db: Db, private owner: Owner, private disk = () => {
    if (db.memory) return Number.MAX_SAFE_INTEGER;
    const stat = statfsSync(db.name);
    return stat.bavail * stat.bsize;
  }) { this.photos = new NewsPhotoStore(db); }

  pressure() {
    if (!this.checked || Date.now() - this.checked > 5000) {
      try { this.free = this.disk(); } catch { this.free = null; }
      this.checked = Date.now();
    }
    const settings = readStorageSettings(this.db);
    const pages = (key:string) => Number(this.db.pragma(key,{simple:true}));
    const page = pages('page_size'), allocated = page * pages('page_count');
    const used = allocated - page * pages('freelist_count');
    const limit = settings.databaseGB * 1e9;
    const low = this.free === null || this.free < reserve;
    return {used, allocated, limit, low, free:this.free, paused: low || used >= limit, settings};
  }

  track(article:string, projection:string) {
    const row = this.db.prepare('SELECT normalized_url FROM intel_news_articles WHERE id=?').get(article) as {normalized_url:string}|undefined;
    const key = row?.normalized_url && keyFor(row.normalized_url);
    if (!key) return;
    this.db.prepare(`INSERT OR IGNORE INTO feed_retention(article,projection,url_key,admitted,state)
      SELECT ?,?,?,?,'unread' WHERE NOT EXISTS(SELECT 1 FROM feed_protected_keys WHERE key IN (?,?))`)
      .run(article,projection,key,Date.now(),key,article);
  }

  protect(article:string,url:string,objectId='', urlKey='') {
    const key = /^[a-f0-9]{64}$/.test(urlKey) ? urlKey : keyFor(url);
    if (!article && !key && !objectId) return;
    this.db.transaction(()=>{
      for (const value of [article,key,objectId]) if (value)
        this.db.prepare('INSERT OR IGNORE INTO feed_protected_keys VALUES(?)').run(value);
      const matches = this.db.prepare('SELECT article,state FROM feed_retention WHERE article=? OR url_key=?')
        .all(article,key) as {article:string;state:string}[];
      for (const match of matches) {
        if (match.state==='trash') this.restore(match.article);
        else if (match.state==='unread') this.keep(match.article);
      }
    })();
  }

  private keep(article:string) {
    this.db.prepare("UPDATE feed_retention SET state='protected', moved=NULL WHERE article=?").run(article);
  }

  restore(article:string) {
    this.db.transaction(()=>{
      const row = this.db.prepare(`SELECT s.id FROM feed_retention f JOIN intel_news_memory_projections p ON p.id=f.projection
        JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
        WHERE f.article=? AND f.state='trash' AND s.deleted_reason=? AND s.deleted_at=f.moved AND p.status='projected'`)
        .get(article,reason) as {id:string}|undefined;
      if (!row || !this.owner.restoreWorldMemorySource(row.id)) throw Error('Article has changed. Refresh Trash.');
      this.keep(article);
    })();
  }

  // Soft withdrawal keeps the receipt, revisions and links recoverable. Because
  // Trash still costs bytes, never drain the library to chase an unchanged size.
  sweep(now=Date.now()) {
    const {low,used,limit,settings} = this.pressure();
    if (low) return 0;
    this.photos.removeUnused(128);
    const pressure = used >= limit;
    const previous = readCursor(this.db,'feedPressure');
    if (!pressure && previous) saveCursor(this.db,'feedPressure',0);
    const newPressure = pressure && previous !== limit;
    if (!newPressure && !settings.unreadDays) return 0;
    const cutoff = now - (newPressure ? day : settings.unreadDays * day);
    return this.db.transaction(()=>{
      const candidates = this.db.prepare(`SELECT article,projection FROM feed_retention
        WHERE state='unread' AND admitted<=? ORDER BY admitted,article LIMIT 12`).all(cutoff) as {article:string;projection:string}[];
      let moved=0;
      for (const item of candidates) {
        const row = this.db.prepare(`SELECT s.id FROM intel_news_memory_projections p
          JOIN intel_news_articles a ON a.id=? AND a.current_revision_id=p.revision_id AND a.revision_count=1
          JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
          WHERE p.id=? AND p.status='projected' AND p.review_status='approved'
          AND p.reviewed_by='server-policy:canonical-news-auto-project-v1'
          AND s.source_app='global-feed' AND s.source_kind='feed_item' AND s.deleted_at IS NULL
          AND s.quarantine_status='clear' AND s.project_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM intel_world_memory_object_sources os JOIN feed_protected_keys k ON k.key=os.object_id WHERE os.source_id=s.id)
          AND NOT EXISTS(SELECT 1 FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id
            WHERE os.source_id=s.id AND (o.project_id IS NOT NULL OR o.review_status<>'unreviewed'))
          AND NOT EXISTS(SELECT 1 FROM intel_reader_analysis_versions WHERE source_id=s.id)
          AND NOT EXISTS(SELECT 1 FROM intel_reader_article_analysis WHERE source_id=s.id)`)
          .get(item.article,item.projection) as {id:string}|undefined;
        if (!row) { this.keep(item.article); continue; }
        if (!this.owner.deleteWorldMemorySource(row.id,{reason})) throw Error('Could not move article to Trash.');
        this.db.prepare(`UPDATE feed_retention SET state='trash',moved=(SELECT deleted_at FROM intel_world_memory_sources WHERE id=?) WHERE article=?`).run(row.id,item.article);
        moved++;
      }
      if (newPressure && moved) saveCursor(this.db,'feedPressure',limit);
      return moved;
    })();
  }

  // Requested only on expansion. Walk the rowid index in short slices without
  // holding a read transaction open across turns or reading article bodies.
  async features(signal:AbortSignal) {
    const totals = new Map<string,{app:string;bytes:number;records:number}>();
    const read = this.db.prepare(`SELECT rowid AS cursor,source_app AS app,byte_size AS bytes,
      deleted_at IS NULL AND quarantine_status='clear' AS live
      FROM intel_world_memory_sources WHERE rowid>? ORDER BY rowid LIMIT 128`);
    let cursor=0;
    const last = (this.db.prepare('SELECT max(rowid) AS last FROM intel_world_memory_sources').get() as {last:number}).last;
    while (!signal.aborted && cursor<last) {
      const rows=read.all(cursor) as {cursor:number;app:string;bytes:number;live:number}[];
      if (!rows.length) break;
      for (const row of rows) {
        cursor=row.cursor;
        if (!row.live || cursor>last) continue;
        const total=totals.get(row.app) || {app:row.app,bytes:0,records:0};
        total.bytes+=row.bytes;
        total.records++;
        totals.set(row.app,total);
      }
      if(cursor<last) await new Promise(resolve=>setTimeout(resolve,5));
    }
    return [...totals.values()].sort((a,b)=>b.bytes-a.bytes);
  }

  summary() {
    const trash = this.db.prepare(`SELECT f.article,s.title FROM feed_retention f JOIN intel_news_memory_projections p ON p.id=f.projection
      JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
      WHERE f.state='trash' AND s.deleted_at=f.moved AND s.deleted_reason=? ORDER BY f.admitted LIMIT 50`).all(reason);
    // WAL can reserve disk even when its pages have already been checkpointed.
    // Measure it for status only, without adding filesystem calls to admission.
    let wal = 0;
    if (!this.db.memory) {
      try { wal = statSync(`${this.db.name}-wal`).size; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return {...this.pressure(),wal,trash};
  }
}
