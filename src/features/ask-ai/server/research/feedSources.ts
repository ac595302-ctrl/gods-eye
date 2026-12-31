import { isPlaceQuery } from '../../../../shared/placePath';
import { editorialFirst } from '../../../../shared/newsPromotion';
import { readFeedIndex, registerNewsPromotion, type FeedIndexRead } from '../../../../platform/memory/server/feedIndexReads';
import { namedBackgroundWork } from '../../../../platform/process/server/backgroundWork';
import {investigationUrlKey} from '../../../../shared/investigationLensMatch';
import { researchOutputUrl } from '../../../../shared/researchOutputUrl';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import * as cheerio from 'cheerio';
import { readerParseService } from '../../../article-reader/server/ReaderParseService';
import { smallPageCache } from '../../../../platform/process/server/pageCaches';
import { getIntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import {memoryReadsFor} from '../../../../platform/memory/server/sharedMemoryReads';
import { safeExternalFetch } from '../../../../platform/network/server/safeExternalFetch';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import type {RetainedFeedPresentation} from '../../../global-feed/runtime/canonical-news/retainedFeedPresentation';
import type {CanonicalFeedReference, FeedReferenceSearch} from '../../../../platform/memory/server/canonicalFeedReferences';

export interface FeedResearchSource {
  id: string;
  title: string;
  publisher: string;
  url: string;
  date: string;
  summary: string;
  image?: string;
  story?: string;
  canonicalArticleId?:string;
  canonicalRevisionId?:string;
  retention?:'canonical-news'|'legacy-index-only';
  presentation?:RetainedFeedPresentation;
  topicSnippet?:string;
  /** Present only for the protected map invalidation read, not ordinary Feed responses. */
  worldMemorySourceId?:string|null;
}

export function fromCanonicalReference(current:Extract<CanonicalFeedReference,{status:'available'}>,id=current.articleId):FeedResearchSource {
  return {id,title:current.title,publisher:current.publisher,url:current.url,date:current.date,
    summary:current.summary,image:current.image,canonicalArticleId:current.articleId,
    canonicalRevisionId:current.revisionId,retention:'canonical-news',
    presentation:current.presentation,topicSnippet:current.topicSnippet,
    ...('worldMemorySourceId' in current?{worldMemorySourceId:current.worldMemorySourceId}: {})};
}

/** Reuse Article Reader's identity-matched extraction and DOM disposal rather
 * than maintaining a second, less capable publisher parser. No media fetch. The page is read in the Reader's worker
 * (22 Dec 2026): here it held the server's thread for about 0.4 s and left the page library and its garbage in the server. */
export async function feedPublisherExcerpt(html: string, url: string, summary: string, signal?: AbortSignal): Promise<{ text: string; coverage: string; image?: string; imageDescription?: string }> {
  const parsed = await readerParseService.parse(html, url, signal);
  const body = parsed?.textContent?.replace(/\s+/g, ' ').trim() || '';
  if (body.length < 200) return { text: summary, coverage: 'feed_excerpt_only' };
  const content = cheerio.load(parsed?.content || '', null, false), first = content('img[src]').first(), image = first.length ? first : null;
  const media = image && researchOutputUrl(image.attr('src') || '');
  const description = image && [image.attr('alt'),image.closest('figure').find('figcaption').first().text()].filter(Boolean).join(' · ').replace(/\s+/g,' ').trim().slice(0,400);
  return { text: body.slice(0,7500), coverage:'publisher_page_excerpt', ...(media && media.length <= 2048 ? {image:media,...(description?{imageDescription:description}:{})} : {}) };
}

// These words can narrow a strict query, but cannot by themselves justify an
// OR-expanded result. Keep the original AND search intact, including numbers.
const broadSearchNoise = new Set('a an the and or of to in on for with from by as is are was were be it its this that these those about what how when where why who latest new news world global update updates model models story stories article articles source sources coverage report reports research information'.split(' '));
const normalizeAnchor = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const sourceWords=(value:string):string[]=>normalizeAnchor(value).match(/[\p{L}\p{N}]+/gu)||[];

/** Index writes: a few articles, then a pause for the server's other work. An unchanged article is marked as seen again
 * after ten minutes, not on each read of its feed. */
const WRITE_SLICE = 6, WRITE_GAP_MS = 12, SEEN_AGAIN_MS = 10 * 60_000;

/** Server-owned feed references. The browser sends IDs, never article text or URLs. */
export class FeedResearchSourceIndex {
  private readonly lifetime=new AbortController();
  private readonly recent = new Map<string, { source: FeedResearchSource; expires: number }>();
  private readonly file: Database.Database;
  /** Articles the last feeds brought that are not in the search index yet, by ID. */
  private readonly waiting = new Map<string, FeedResearchSource>();
  private writer?: ReturnType<typeof setTimeout>;
  /** Every read of the index sees what was registered before it: a waiting article is written first. */
  private get db() { this.flush(); return this.file; }
  private readonly statements: Record<'upsert' | 'rowById' | 'removeFts' | 'insertFts', Database.Statement>;

  private readonly path: string;

  constructor(databasePath = godsEyeDataPath('feed-research.sqlite'),private readonly canonical=()=>getIntelRuntimeStore(),private readonly publisherRead=readPublisherSource) {
    if (databasePath !== ':memory:') fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.path = databasePath;
    this.file = smallPageCache(new Database(databasePath), 4);
    this.file.pragma('journal_mode = WAL');
    // The index is made again from the feeds, so a commit does not wait for the disk.
    this.file.pragma('synchronous = NORMAL');
    registerNewsPromotion(this.file);
    this.file.exec(`CREATE TABLE IF NOT EXISTS feed_research_articles (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, publisher TEXT NOT NULL, url TEXT NOT NULL,
      date TEXT NOT NULL, summary TEXT NOT NULL, image TEXT NOT NULL, seen_at INTEGER NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS feed_research_fts USING fts5(id UNINDEXED, title, publisher, summary, tokenize='unicode61');`);
    this.file.exec('CREATE TABLE IF NOT EXISTS feed_research_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
    const migrated=this.file.prepare('SELECT value FROM feed_research_metadata WHERE key=?').get('publication-v1');
    if(!migrated)this.file.transaction(()=>{
      const columns=this.file.prepare('PRAGMA table_info(feed_research_articles)').all() as {name:string}[];
      if(!columns.some(column=>column.name==='published_at'))this.file.exec('ALTER TABLE feed_research_articles ADD COLUMN published_at INTEGER');
      const update=this.file.prepare('UPDATE feed_research_articles SET published_at=? WHERE rowid=?');let cursor=0;
      for(;;){const rows=this.file.prepare('SELECT rowid,date FROM feed_research_articles WHERE rowid>? ORDER BY rowid LIMIT 500').all(cursor) as {rowid:number;date:string}[];if(!rows.length)break;
        for(const row of rows){const time=Date.parse(row.date);update.run(Number.isFinite(time)?time:null,row.rowid);}cursor=rows.at(-1)!.rowid;
      }
      this.file.prepare('INSERT INTO feed_research_metadata(key,value) VALUES(?,?)').run('publication-v1','complete');
    })();
    this.file.exec('CREATE INDEX IF NOT EXISTS feed_research_publication ON feed_research_articles(published_at)');
    this.file.exec('CREATE INDEX IF NOT EXISTS feed_research_url ON feed_research_articles(url)');
    this.statements = {
      upsert: this.file.prepare(`INSERT INTO feed_research_articles(id,title,publisher,url,date,summary,image,seen_at,published_at)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,publisher=excluded.publisher,
        url=excluded.url,date=excluded.date,summary=excluded.summary,image=excluded.image,seen_at=excluded.seen_at,published_at=excluded.published_at`),
      rowById: this.file.prepare('SELECT rowid,* FROM feed_research_articles WHERE id = ?'),
      removeFts: this.file.prepare('DELETE FROM feed_research_fts WHERE rowid = ?'),
      insertFts: this.file.prepare('INSERT INTO feed_research_fts(rowid,id,title,publisher,summary) VALUES(?,?,?,?,?)'),
    };
  }

  register(articles: Array<Record<string, unknown>>) {
    const now = Date.now();
    for (const article of articles) {
      const id = String(article.id || '').slice(0, 256);
      const url = String(article.link || article.url || '');
      if (!id || !/^https?:\/\//i.test(url)) continue;
      this.recent.set(id, { source: {
        id, title: String(article.title || '').slice(0, 400), publisher: String(article.source || '').slice(0, 160),
        url, date: String(article.pubDate || '').slice(0, 80), summary: String(article.contentSnippet || '').slice(0, 3000),
        image: String(article.image || '').slice(0, 2048),
      }, expires: now + 60 * 60_000 });
      this.waiting.set(id, this.recent.get(id)!.source);
    }
    for (const [id, entry] of this.recent) if (entry.expires < now) this.recent.delete(id);
    while (this.recent.size > 12_000) this.recent.delete(this.recent.keys().next().value!);
    this.writeSoon();
  }

  /** A page of 60 articles is several hundred small reads of the index file (173 MB on the operator's Mac). In one go they
   * ran inside the feed's reply, and the first feed after a quiet period ended in a pause of 1.5 to 2.5 s with little
   * processor time (log of 19 Dec 2026). They are written a few at a time, after the reply; a search in between writes the
   * rest first. The pause log names this work 'feed-index'. */
  private writeSoon() {
    if (this.writer || !this.waiting.size) return;
    this.writer = setTimeout(() => {
      this.writer = undefined;
      if (!this.file.open) return;
      void namedBackgroundWork('feed-index', () => this.write(WRITE_SLICE)).catch(error => { console.warn('Feed search index: an article was not added.', error); });
      this.writeSoon();
    }, WRITE_GAP_MS);
    this.writer.unref?.();
  }
  /** The waiting articles, a few at a time: a read that follows sees them, and the server answers others in between. */
  private async settle() {
    while (this.waiting.size && this.file.open) {
      await namedBackgroundWork('feed-index', () => this.write(WRITE_SLICE));
      if (this.waiting.size) await new Promise<void>(resolve => setImmediate(resolve));
    }
  }
  /** One read of the index. The file is read by the background reader; an index or a store in memory is read here. */
  private async rows(read: FeedIndexRead['read'], params: unknown[], signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    if (this.path === ':memory:' || !this.readOwner().separate) return readFeedIndex(this.db, read, params);
    await this.settle();
    return this.readOwner().feedIndex({ path: this.path, read, params }, this.readSignal(signal));
  }
  private flush() { if (this.waiting.size) this.write(Infinity); }
  private write(most: number) {
    const now = Date.now(), accepted: FeedResearchSource[] = [];
    for (const [id, source] of this.waiting) { if (accepted.length >= most) break; accepted.push(source); this.waiting.delete(id); }
    const { upsert, rowById, removeFts, insertFts } = this.statements;
    this.file.transaction(() => { for (const source of accepted) {
      const previous = rowById.get(source.id) as Record<string, unknown> | undefined;
      const textChanged = !previous || previous.title !== source.title || previous.publisher !== source.publisher || previous.summary !== source.summary;
      const changed = textChanged || previous!.url !== source.url || previous!.date !== source.date || previous!.image !== (source.image || '');
      if (!changed && now - Number(previous!.seen_at) < SEEN_AGAIN_MS) continue;
      upsert.run(source.id, source.title, source.publisher, source.url, source.date, source.summary, source.image || '', now,Number.isFinite(Date.parse(source.date))?Date.parse(source.date):null);
      if (textChanged) {
        const row = previous || rowById.get(source.id) as { rowid: number };
        removeFts.run(row.rowid);
        insertFts.run(row.rowid, source.id, source.title, source.publisher, source.summary);
      }
    } })();
  }

  async get(id: string,signal?:AbortSignal): Promise<FeedResearchSource | null> {
    const entry = this.recent.get(id);
    if (entry && entry.expires > Date.now()) return (await this.canonicalise([entry.source],signal))[0]||null;
    const stored = this.db.prepare('SELECT * FROM feed_research_articles WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (stored) return (await this.canonicalise([this.fromIndexed(stored)],signal))[0]||null;
    const resolved=(await this.resolveReferences([{id,url:''}],signal))[0];
    return resolved.status==='available'?fromCanonicalReference(resolved,id):null;
  }

  async search(query: string, limit = 12, includeCanonical = true, broaden = true, signal?: AbortSignal,
    fallbackPlan?: FeedReferenceSearch['plan']): Promise<FeedResearchSource[]> {
    limit=Math.max(1,Math.min(100,Math.trunc(limit)||12));
    if (isPlaceQuery(query)) {
      // Only the current revision carries a place path. The Feed text cache
      // cannot qualify a geographic scope or widen it through broad matches.
      if (!includeCanonical) return [];
      const references = await this.readOwner().feedSearch({query,limit:Math.min(limit,50)},this.readSignal(signal));
      this.readSignal(signal).throwIfAborted();
      return references.flatMap(item=>item.status==='available'?[fromCanonicalReference(item)]:[]);
    }
    const terms = [...new Set((query.match(/[\p{L}\p{N}]+/gu) || []).map(term => term.slice(0, 60)))].slice(0, 8);
    if (!terms.length) return [];
    const tokens = terms.map(term => `"${term.replaceAll('"', '')}"*`);
    const exact = await this.rows('search', [tokens.join(' AND '), Math.min(limit, 100)], signal);
    // A strict match is most useful first, but broad questions should still surface
    // related articles when their headlines use different wording.
    const anchors = terms.map(normalizeAnchor).filter(term => /\p{L}/u.test(term) && term.length > 1 && !broadSearchNoise.has(term));
    const related = broaden && exact.length < limit && tokens.length > 1 && anchors.length
      ? (await this.rows('search', [anchors.map(term => `"${term}"*`).join(' OR '), Math.min(limit * 4, 100)], signal)).filter(row => {
        // A publication's name is not evidence that the article covers the topic.
        const words: string[] = normalizeAnchor(`${row.title} ${row.summary}`).match(/[\p{L}\p{N}]+/gu) || [];
        return anchors.some(anchor => words.some(word => word.startsWith(anchor)));
      }) : [];
    const indexed = [...exact, ...related].map(row => this.fromIndexed(row));
    const recent = [...this.recent.values()].filter(item => item.expires > Date.now() && terms.every(term =>
      `${item.source.title} ${item.source.publisher} ${item.source.summary}`.toLowerCase().includes(term.toLowerCase()))).slice(0,100).map(item => item.source);
    const seen = new Set<string>();
    // An old FTS hit is only a candidate. Current text controls relevance and
    // canonical identity controls deduplication across provider cache aliases.
    const eligible=(items:FeedResearchSource[])=>editorialFirst(items).filter(item=>{
      const words=sourceWords(item.title+' '+item.publisher+' '+item.summary);
      return terms.every(term=>words.some(word=>word.startsWith(normalizeAnchor(term))))
        ||broaden&&anchors.some(anchor=>sourceWords(item.title+' '+item.summary).some(word=>word.startsWith(anchor)));
    }).filter(item=>{
      const key=item.canonicalArticleId||investigationUrlKey(item.url)||item.id;
      if(seen.has(key))return false;seen.add(key);return true;
    });
    const result=eligible(await this.canonicalise([...indexed,...recent],signal));
    // Validate before deciding whether discovery is needed: stale or withdrawn
    // FTS hits must not occupy the result budget and hide current publications.
    if(includeCanonical&&result.length<limit){
      const search: FeedReferenceSearch = { query, limit: Math.min(limit - result.length, 50) };
      if (fallbackPlan) search.plan = fallbackPlan;
      const references = await this.readOwner().feedSearch(search, this.readSignal(signal));
      const sources=references.flatMap(item=>item.status==='available'?[fromCanonicalReference(item)]:[]);
      result.push(...eligible(sources));
    }
    return result.slice(0,limit);
  }

  /** Bounded local candidate retrieval. Shared client matching remains the
   * final authority; no provider request or broad OR query runs here. */
  async scope(input:{queries:string[];urls:string[];limit:number},signal?:AbortSignal){
    const found=new Map<string,FeedResearchSource>();let truncated=false;
    const add=(source:FeedResearchSource)=>{const key=investigationUrlKey(source.url)||source.id;if(found.has(key))return;if(found.size>=input.limit){truncated=true;return;}found.set(key,source);};
    for(const raw of input.urls){
      const key=investigationUrlKey(raw);if(!key)continue;let url:URL;try{url=new URL(key);}catch{continue;}
      for(const host of [url.hostname,url.hostname.startsWith('www.')?url.hostname.slice(4):'www.'+url.hostname])for(const protocol of ['https:','http:']){
        const prefix=protocol+'//'+host+(url.pathname==='/'?'':url.pathname);
        const rows=await this.rows('url',[prefix.replace(/[?*\[]/g,c=>'['+c+']')+'*'],signal);
        if(rows.length>20)truncated=true;
        (await this.canonicalise(rows.slice(0,20).map(row=>this.fromIndexed(row)),signal)).forEach(source=>{if(investigationUrlKey(source.url)===key)add(source);});
      }
    }
    for(const query of input.queries){const candidates=await this.search(query,40,false,false,signal);if(candidates.length===40)truncated=true;candidates.forEach(add);}
    return {sources:[...found.values()],truncated};
  }

  /** Browse the persisted public Feed by publication time. Diverse publishers
   * receive a first slot before a second; this is not an importance score. */
  async overview(from:number,to:number,offset=0,limit=24,query='',now=Date.now(),signal?:AbortSignal){
    const terms=[...new Set((query.match(/[\p{L}\p{N}]+/gu)||[]).slice(0,8))];
    const params:unknown[]=[from,to,now];if(terms.length)params.push(terms.map(term=>'"'+term.replaceAll('"','')+'"*').join(' AND '));
    const countCandidates=async()=>Number((await this.rows(terms.length?'overviewCountWords':'overviewCount',params,signal))[0].n);
    const readPage=()=>this.rows(terms.length?'overviewWords':'overview',[...params,Math.max(1,Math.min(100,limit)),offset],signal);
    // Refresh changed locator rows and evict withheld candidates before one
    // bounded refill. This is not a whole-corpus validation scan.
    await this.canonicalise((await readPage()).map(row=>this.fromIndexed(row)),signal);
    const rows=await readPage(),sources=(await this.canonicalise(rows.map(row=>this.fromIndexed(row)),signal)).filter(source=>{const at=Date.parse(source.date);return Number.isFinite(at)&&at>=from&&at<to&&at<=now;});
    const count=await countCandidates();
    const stats=(await this.rows('totals',[],signal))[0] as {indexedArticles:number;unknownPublicationDates:number|null;lastRegisteredAt:number|null};
    const next=offset+(sources.length||rows.length);
    return {sources,matchedArticles:count,indexedArticles:stats.indexedArticles,unknownPublicationDates:stats.unknownPublicationDates||0,lastRegisteredAt:stats.lastRegisteredAt?new Date(stats.lastRegisteredAt).toISOString():null,nextOffset:next>offset&&next<count?next:null,from:new Date(from).toISOString(),to:new Date(to).toISOString(),asOf:new Date(now).toISOString(),selection:'Publisher-diverse indexed candidates, not importance ranking. Counts describe indexed candidates, not validated whole-Feed coverage. Returned known publications use canonical revisions and source liveness. Publication time is not event time; missing/future publication times are excluded. Last registration is a cache operation, not a new provider observation.'};
  }

  /** Bounded candidates for regional coverage. The map must still check each exact Memory revision. */
  publicationCandidates(from: number, to: number, limit: number, signal: AbortSignal) {
    return this.rows('published', [from, to, Math.min(121, Math.max(1, Math.trunc(limit))), 0], signal);
  }

  /** The Feed "as of" a date (7 Dec 2026): retained articles published in [from, to), newest first, once per link. One
   * bounded read on the publication-date index (no count over the table); withdrawn articles leave through the canonical
   * check. No provider call. */
  async publishedBetween(from:number,to:number,offset=0,limit=60,signal?:AbortSignal,includeMemorySources=false){
    const size=Math.max(1,Math.min(120,limit));
    const rows=await this.rows('published',[from,to,size+1,offset],signal);
    const seen=new Set<string>(),page=rows.slice(0,size).filter(row=>{const key=String(row.url||row.id);if(seen.has(key))return false;seen.add(key);return true;});
    const sources=(await this.canonicalise(page.map(row=>this.fromIndexed(row)),signal,includeMemorySources)).filter(source=>{const at=Date.parse(source.date);return Number.isFinite(at)&&at>=from&&at<to;});
    return {sources,nextOffset:rows.length>size?offset+size:null};
  }

  /** Feed topics (4 Dec 2026): the newest retained articles whose title or summary uses any of the keywords, published
   * at or after `since` (ms). One bounded FTS query over what the app has already read; no provider call. The caller's
   * whole-word matcher has the final say, and withdrawn articles leave through the canonical check. */
  async keywordScan(keywords:string[],since:number,limit=120,signal?:AbortSignal):Promise<FeedResearchSource[]>{
    const phrases=[...new Set(keywords.map(keyword=>(keyword.match(/[\p{L}\p{N}]+/gu)||[]).slice(0,6).join(' ')).filter(Boolean))].slice(0,40);
    if(!phrases.length)return [];
    const match=phrases.map(phrase=>`{title summary} : "${phrase.replaceAll('"','')}"`).join(' OR ');
    // The publication-date index bounds the read; the FTS match is the same subquery form as overview().
    const rows=await this.rows('keywords',[Math.trunc(since),Math.trunc(since),match,Math.max(1,Math.min(200,Math.trunc(limit)||120))],signal);
    return this.canonicalise(rows.map(row=>this.fromIndexed(row)),signal);
  }

  private fromIndexed(row: Record<string, unknown>): FeedResearchSource {
    return { id: String(row.id), title: String(row.title), publisher: String(row.publisher), url: String(row.url),
      date: String(row.date), summary: String(row.summary), image: String(row.image || '') };
  }

  close() { this.lifetime.abort();clearTimeout(this.writer);try{this.flush();}finally{this.file.close();} }

  async retainImage(source:FeedResearchSource,image:string,signal?:AbortSignal){
    const current=(await this.canonicalise([source],signal))[0];
    this.readSignal(signal).throwIfAborted();
    if(!current)return '';
    const retained=current.canonicalArticleId&&current.canonicalRevisionId
      ? this.canonical().retainCanonicalNewsImage({articleId:current.canonicalArticleId,revisionId:source.canonicalRevisionId||current.canonicalRevisionId,sourceUrl:current.url,imageUrl:image}) : image;
    if(!retained)return '';
    this.register([{id:current.id,title:current.title,source:current.publisher,link:current.url,pubDate:current.date,contentSnippet:current.summary,image:retained}]);
    return retained;
  }

  private resolveReferences(sources:Array<{id:string;url:string;includeMemorySource?:boolean}>,signal?:AbortSignal){
    // One bounded lazy reader for this index, independent of its FTS writer.
    // Canonical validation cannot occupy Express's main event loop. It reads
    // the same database and never constructs another runtime writer/store.
    return this.readOwner().feedReferences(sources,this.readSignal(signal));
  }

  private async canonicalise(sources:FeedResearchSource[],signal?:AbortSignal,includeMemorySources=false):Promise<FeedResearchSource[]>{
    const result:FeedResearchSource[]=[];
    for(let start=0;start<sources.length;start+=200){
      const page=sources.slice(start,start+200),resolved=await this.resolveReferences(includeMemorySources?page.map(({id,url})=>({id,url,includeMemorySource:true})):page,signal);
      this.readSignal(signal).throwIfAborted();
      for(const [index,source]of page.entries()){
        const current=resolved[index];
        if(current.status==='withdrawn'){
          // Evict only rebuildable locator/FTS cache data. Canonical history,
          // source bytes, identity decisions and originals remain untouched.
          this.waiting.delete(source.id);
          const db=this.db,cached=this.statements.rowById.get(source.id)as{rowid:number}|undefined;
          db.transaction(()=>{if(cached)this.statements.removeFts.run(cached.rowid);db.prepare('DELETE FROM feed_research_articles WHERE id=?').run(source.id);})();
          this.recent.delete(source.id);continue;
        }
        if(current.status==='unknown'){result.push({...source,presentation:undefined,topicSnippet:undefined,retention:'legacy-index-only'});continue;}
        const refreshed=fromCanonicalReference(current,source.id);
        if(['title','publisher','url','date','summary','image'].some(key=>source[key]!==refreshed[key]))this.register([{id:source.id,title:current.title,source:current.publisher,link:current.url,pubDate:current.date,contentSnippet:current.summary,image:current.image}]);
        result.push(refreshed);
      }
    }
    return result;
  }

  private readOwner(){return memoryReadsFor(this.canonical());}
  private readSignal(signal?:AbortSignal){return signal?AbortSignal.any([signal,this.lifetime.signal]):this.lifetime.signal;}

  async read(source: FeedResearchSource, signal: AbortSignal) {
    const current=(await this.canonicalise([source],signal))[0];
    if(!current)throw Object.assign(Error('This source is unavailable under its current canonical review or access policy. Refresh the retained Feed selection.'),{statusCode:410});
    if(source.canonicalRevisionId&&source.canonicalRevisionId!==current.canonicalRevisionId)
      throw Object.assign(Error('This publication changed after selection. Refresh the retained Feed selection.'),{statusCode:409});
    const result=await this.publisherRead(current,signal);
    signal.throwIfAborted();
    // Acquisition may outlive a review/revision change. Never attach the old
    // response to a new publication revision or return withdrawn evidence.
    const after=(await this.canonicalise([current],signal))[0];
    if(!after||after.canonicalRevisionId!==current.canonicalRevisionId||after.url!==current.url)
      throw Object.assign(Error('This publication changed during acquisition. Refresh the retained Feed selection.'),{statusCode:409});
    if(result.image&&!current.image){
      const retained=await this.retainImage(current,result.image,signal);
      if(!retained)throw Object.assign(Error('This publication changed during media retention. Refresh the retained Feed selection.'),{statusCode:409});
      return {...result,image:retained};
    }
    return result;
  }
}

export async function readPublisherSource(source: FeedResearchSource, signal: AbortSignal): Promise<{ text: string; coverage: string; image?: string; imageDescription?: string }>{
    if (!/^https:\/\//i.test(source.url)) return { text: source.summary, coverage: 'feed_excerpt_only' };
    try {
      const { response, finalUrl } = await safeExternalFetch(source.url, { headers: { Accept: 'text/html,application/xhtml+xml' } }, { timeoutMs: 7_000, maxRedirects: 3, signal });
      if (!response.ok || !String(response.headers.get('content-type') || '').includes('html')) throw new Error('Publisher did not return HTML.');
      const reader = response.body?.getReader();
      if (!reader) throw new Error('No readable publisher body.');
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (size < 900_000) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > 900_000) break;
          chunks.push(next.value);
        }
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      const html = Buffer.concat(chunks).toString('utf8');
      return await feedPublisherExcerpt(html,finalUrl,source.summary,signal);
    } catch {
      signal.throwIfAborted();
      return { text: source.summary, coverage: 'feed_excerpt_only_publisher_unavailable' };
    }
}
