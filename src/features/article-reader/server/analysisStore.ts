import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { encryptLocalSecret, decryptLocalSecret } from '../../../platform/workspace/server/workspaceStore';
import { godsEyeDataPath } from '../../../server/dataDirectory';
import { DEFAULT_BACKGROUND_READER } from '../../../shared/backgroundReader';
import type { BackgroundReaderSettings } from '../../../shared/backgroundReader';
import type { ReaderSummary, ReaderSummaryInput } from './readerSummary';
import { normalizeCanonicalNewsPublisher, normalizeCanonicalNewsUrl } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';

export const READER_ANALYSIS_POLICY = 'reader-analysis/v2';
export const backgroundReaderSettingsSchema = z.object({
  enabled: z.boolean(), model: z.literal('gpt-6-luna'), effort: z.enum(['low','medium']), dailyCalls: z.number().int().min(1).max(500),
  batchSize:z.number().int().min(1).max(8).default(8),dailyArticles:z.number().int().min(1).max(4000).default(400),windowCalls:z.number().int().min(1).max(500).default(50),
  publishers:z.array(z.string().trim().min(1).max(160)).max(40).default([]),topics:z.array(z.string().trim().min(1).max(60)).max(12).default([]),keywords:z.string().trim().max(300).default(''),maxAgeHours:z.number().int().min(1).max(720).default(168),priority:z.enum(['balanced','newest','oldest']).default('balanced'),
}).strict();
export const readerAnalysisHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Normalize before BOTH hashing and inference. Offsets refer to that exact text.
export function readerSummarySource(input: ReaderSummaryInput): ReaderSummaryInput {
  return { ...input, content: input.content.replace(/\s+/g, ' ').trim().slice(0, 10000) };
}
export function readerAnalysisKey(input: ReaderSummaryInput, depth: 'full'|'extraction'='full') {
  const source = readerSummarySource(input);
  return readerAnalysisHash([READER_ANALYSIS_POLICY+(depth==='extraction'?':compact-v1':''), source.model, source.effort, normalizeCanonicalNewsUrl(source.url) || source.url, source.title, normalizeCanonicalNewsPublisher(source.publisher), source.publishedAt || '', source.content, ...(source.readerOwner?[source.readerOwner.reference]:[])]);
}
export interface AnalysisCacheEntry { input: ReaderSummaryInput; result: ReaderSummary; projectionId?: string; revisionId?: string; servedFor?: { projectionId: string; revisionId: string } }
export interface AnalysisJob { id: string; revisionId: string; title: string; state: string }

/** Private bounded cache/queue, separate from Memory's authoritative evidence.
 * Bodies/results are encrypted. A fixed page cap bounds disk use as well as rows. */
export class ReaderAnalysisStore {
  private db: Database.Database;
  constructor(file = godsEyeDataPath('reader-analysis.sqlite')) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw Error('Invalid analysis cache path.');
    this.db = new Database(file); fs.chmodSync(file, 0o600);
    this.db.pragma('journal_mode = WAL'); this.db.pragma('busy_timeout = 1000');
    this.db.pragma('cache_size = -1024'); this.db.pragma('max_page_count = 16384');
    this.db.exec(`CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, projection_id TEXT, revision_id TEXT, envelope TEXT NOT NULL, bytes INTEGER NOT NULL, updated_at TEXT NOT NULL, projection_pending INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS cache_revision ON cache(revision_id,updated_at);
      CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, revision_id TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL, error TEXT, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL, input_chars INTEGER NOT NULL, output_chars INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS allowance (reset_at INTEGER PRIMARY KEY, baseline REAL NOT NULL, last_used REAL NOT NULL, calls INTEGER NOT NULL DEFAULT 0);`);
    if(!(this.db.pragma('table_info(cache)') as Array<{name:string}>).some(column=>column.name==='projection_pending'))this.db.exec('ALTER TABLE cache ADD COLUMN projection_pending INTEGER NOT NULL DEFAULT 0');
    // A crash cannot prove the provider did no work: keep the reservation and
    // require explicit retry, rather than silently spending again on restart.
    for(const column of ['articles','input_tokens','cached_input_tokens','output_tokens','reasoning_output_tokens','measured_batches'])if(!(this.db.pragma('table_info(usage)')as Array<{name:string}>).some(item=>item.name===column))this.db.exec('ALTER TABLE usage ADD COLUMN '+column+' INTEGER NOT NULL DEFAULT 0');
    this.db.prepare("UPDATE jobs SET state='interrupted',error='Interrupted; no automatic model retry.',updated_at=? WHERE state='running'").run(new Date().toISOString());
  }
  settings(): BackgroundReaderSettings {
    const row = this.db.prepare('SELECT value FROM settings WHERE id=1').get() as { value: string } | undefined;
    return row ? backgroundReaderSettingsSchema.parse(JSON.parse(row.value)) : { ...DEFAULT_BACKGROUND_READER };
  }
  configure(input: unknown) {
    const settings = backgroundReaderSettingsSchema.parse(input);
    this.db.prepare('INSERT INTO settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(settings));
    return settings;
  }
  get(key: string): AnalysisCacheEntry | null {
    const row = this.db.prepare('SELECT envelope FROM cache WHERE key=?').get(key) as { envelope: string } | undefined;
    return row ? JSON.parse(decryptLocalSecret(JSON.parse(row.envelope), 'reader-analysis:' + key)) : null;
  }
  byRevision(revisionId: string) {
    const row = this.db.prepare('SELECT key FROM cache WHERE revision_id=? ORDER BY updated_at DESC LIMIT 1').get(revisionId) as { key: string } | undefined;
    const entry=row?this.get(row.key):null;
    return row&&entry&&readerAnalysisKey(entry.input,entry.result.analysisDepth)===row.key?entry:null;
  }
  assertPendingCapacity(articles=1) {
    const pending=this.db.prepare('SELECT count(*) n,coalesce(sum(bytes),0) bytes FROM cache WHERE projection_pending=1').get()as{n:number;bytes:number};
    // Reserve the maximum encrypted envelope before paying for inference.
    // Completed canonical projections can be evicted; uncommitted output cannot.
    if(pending.n+articles>128||pending.bytes+articles*241000>20_000_000)throw Error('Retained analysis is waiting for Memory projection. Retry that local work before starting more analysis; no model call was made.');
  }
  put(key: string, entry: AnalysisCacheEntry) {
    const json = JSON.stringify(entry);
    if (Buffer.byteLength(json) > 180000) throw Error('Analysis exceeds the persistent cache limit.');
    const envelope = JSON.stringify(encryptLocalSecret(json, 'reader-analysis:' + key));
    this.db.transaction(() => {
      this.db.prepare('INSERT OR REPLACE INTO cache VALUES(?,?,?,?,?,?,?)').run(key, entry.projectionId || null, entry.revisionId || null, envelope, Buffer.byteLength(envelope), new Date().toISOString(),Number(Boolean(entry.result.entityProjectionError)));
      for(;;){
        const usage=this.db.prepare('SELECT count(*) n,coalesce(sum(bytes),0) bytes FROM cache').get()as{n:number;bytes:number};
        if(usage.n<=128&&usage.bytes<=20_000_000)break;
        const removed=this.db.prepare('DELETE FROM cache WHERE key=(SELECT key FROM cache WHERE projection_pending=0 AND key<>? ORDER BY updated_at LIMIT 1)').run(key);
        if(!removed.changes)throw Error('Analysis retention capacity is full; pending paid results were preserved.');
      }
    })();
  }
  enqueue(id: string, revisionId: string, title: string) {
    if ((this.db.prepare('SELECT count(*) n FROM jobs').get() as { n: number }).n >= 512) {
      // Failed and interrupted jobs are kept first (Retry reads them), but they count towards the 384 that stay. When they were
      // never removed, 128 of them beside 384 finished ones filled the list for good, and no article could be queued (21 Dec 2026).
      this.db.exec("DELETE FROM jobs WHERE id IN (SELECT id FROM jobs WHERE state NOT IN ('queued','running','projection-pending') ORDER BY state IN ('failed','interrupted') DESC, updated_at DESC LIMIT -1 OFFSET 384)");
      if ((this.db.prepare('SELECT count(*) n FROM jobs').get() as { n: number }).n >= 512) return;
    }
    this.db.prepare("INSERT INTO jobs VALUES(?,?,?,'queued',NULL,?) ON CONFLICT(id) DO UPDATE SET state='queued',error=NULL,updated_at=excluded.updated_at WHERE jobs.state='excluded'").run(id, revisionId, title.slice(0, 600), new Date().toISOString());
  }
  queued(limit=8):AnalysisJob[]{return this.db.prepare("SELECT id,revision_id revisionId,title,state FROM jobs WHERE state='queued' ORDER BY rowid LIMIT ?").all(Math.min(512,Math.max(1,limit)))as AnalysisJob[];}
  jobsByIds(ids:string[]):AnalysisJob[]{if(!ids.length)return [];return this.db.prepare(`SELECT id,revision_id revisionId,title,state FROM jobs WHERE id IN (${ids.map(()=>'?').join(',')}) ORDER BY rowid`).all(...ids.slice(0,512))as AnalysisJob[];}
  excludeQueued(){this.db.exec("UPDATE jobs SET state='excluded',error='Selection changed' WHERE state='queued'");}
  finish(id: string, state: string, error?: string) { this.db.prepare('UPDATE jobs SET state=?,error=?,updated_at=? WHERE id=?').run(state, error?.slice(0, 400) || null, new Date().toISOString(), id); }
  retry() { this.db.exec("UPDATE jobs SET state='queued',error=NULL WHERE state IN ('interrupted','failed')"); }
  pendingProjection() { return (this.db.prepare('SELECT key FROM cache WHERE projection_pending=1 ORDER BY updated_at DESC LIMIT 8').all() as Array<{key:string}>).flatMap(row=>{const entry=this.get(row.key);return entry?[{key:row.key,entry}]:[];}); }
  usage(day = new Date().toISOString().slice(0, 10)) {
    const row = this.db.prepare('SELECT calls,input_chars inputCharacters,output_chars outputCharacters,elapsed_ms elapsedMs,articles,input_tokens inputTokens,cached_input_tokens cachedInputTokens,output_tokens outputTokens,reasoning_output_tokens reasoningOutputTokens,measured_batches measuredBatches FROM usage WHERE day=?').get(day);
    return (row || { calls: 0, inputCharacters: 0, outputCharacters: 0, elapsedMs: 0 }) as { calls: number; inputCharacters: number; outputCharacters: number; elapsedMs: number;articles?:number;inputTokens?:number;cachedInputTokens?:number;outputTokens?:number;reasoningOutputTokens?:number;measuredBatches?:number };
  }
  reserve(limit: number, chars: number, articles=1, articleLimit=4000) {
    const day = new Date().toISOString().slice(0, 10);
    return this.db.transaction(() => {
      if (this.usage(day).calls >= limit || (this.usage(day).articles||0)+articles>articleLimit) return false;
      this.db.prepare('INSERT INTO usage(day,calls,input_chars,output_chars,elapsed_ms,articles) VALUES(?,1,?,0,0,?) ON CONFLICT(day) DO UPDATE SET calls=calls+1,input_chars=input_chars+excluded.input_chars,articles=articles+excluded.articles').run(day, chars, articles);
      this.db.prepare('DELETE FROM usage WHERE day<?').run(new Date(Date.now() - 35 * 86400000).toISOString().slice(0, 10));
      return true;
    })();
  }
  recordBatch(output:number,elapsed:number,usage?:{inputTokens:number;cachedInputTokens:number;outputTokens:number;reasoningOutputTokens:number}) { this.db.prepare('UPDATE usage SET output_chars=output_chars+?,elapsed_ms=elapsed_ms+?,input_tokens=input_tokens+?,cached_input_tokens=cached_input_tokens+?,output_tokens=output_tokens+?,reasoning_output_tokens=reasoning_output_tokens+?,measured_batches=measured_batches+? WHERE day=?').run(output,elapsed,usage?.inputTokens||0,usage?.cachedInputTokens||0,usage?.outputTokens||0,usage?.reasoningOutputTokens||0,Number(Boolean(usage)),new Date().toISOString().slice(0,10)); }
  allowance(snapshot:{resetAt:number;usedPercent:number},reserve=false) {
    return this.db.transaction(()=>{
      this.db.prepare('INSERT OR IGNORE INTO allowance VALUES(?,?,?,0)').run(snapshot.resetAt,snapshot.usedPercent,snapshot.usedPercent);
      this.db.prepare('UPDATE allowance SET last_used=max(last_used,?) WHERE reset_at=?').run(snapshot.usedPercent,snapshot.resetAt);
      this.db.prepare('DELETE FROM allowance WHERE reset_at<?').run(snapshot.resetAt-35*86400);
      const row=this.db.prepare('SELECT baseline,last_used,calls FROM allowance WHERE reset_at=?').get(snapshot.resetAt) as {baseline:number;last_used:number;calls:number};
      // Both the configured call ceiling and account-wide movement apply.
      // Account movement from other work also consumes the two-point headroom.
      const allowed=row.last_used-row.baseline<2 && (!reserve || row.calls<(this.settings().windowCalls||50));
      if(allowed && reserve)this.db.prepare('UPDATE allowance SET calls=calls+1 WHERE reset_at=?').run(snapshot.resetAt);
      return allowed;
    })();
  }
  allowanceWindow() {
    return this.db.prepare('SELECT reset_at resetAt,baseline,last_used lastUsed,calls FROM allowance WHERE reset_at>? ORDER BY reset_at DESC LIMIT 1').get(Math.floor(Date.now()/1000)) as {resetAt:number;baseline:number;lastUsed:number;calls:number}|undefined;
  }
  snapshot() {
    return { today: this.usage(), counts: Object.fromEntries((this.db.prepare('SELECT state,count(*) n FROM jobs GROUP BY state').all() as Array<{ state: string; n: number }>).map(row => [row.state, row.n])),
      recent: this.db.prepare('SELECT id,title,state,error,updated_at updatedAt FROM jobs ORDER BY updated_at DESC LIMIT 8').all() as Array<{id:string;title:string;state:string;error?:string;updatedAt:string}> };
  }
  close() { this.db.close(); }
}
