import type Database from 'better-sqlite3';
import type {ReviewBoard,ReviewDecision,ReviewItem,ReviewSide,ReviewSource} from '../../../../shared/reviewDecisions';
import type {WorldMemoryIdentityCandidate} from '../../../../types/worldMemory';
import {resolveNewsPublisher} from '../../../../features/global-feed/runtime/sources-review/newsPublisher';
import {ensureRecordActions,latestDecisions,type RecordActionRow} from './recordActions';
import {waitingSuggestedLinks} from './relationCandidates';

/** Memory Review as decisions (22 Dec 2026). The attention rules (memoryAttention.ts) list single records; here the same
 * records are grouped into what a person decides at once, with the evidence for it: the article's own sentence, its
 * photo and its publisher. A read over canonical tables, bounded per kind and on the rules' own indexes; it runs on the
 * background reader's connection and stores nothing. */
const LIVE="o.deleted_at IS NULL AND COALESCE(o.quarantine_status,'clear')='clear'";
/** Records read per kind. The board is read again as decisions are made, so the rest follows. */
const STATEMENTS=200,COMPANIES=100,ARTICLES=200,FAILED=60,PAIRS=40,COUNT_TO=5000;
const parse=<T>(value:unknown,fallback:T):T=>{try{return typeof value==='string'&&value?JSON.parse(value) as T:fallback;}catch{return fallback;}};
const text=(value:unknown)=>typeof value==='string'?value.trim():'';
const hasTable=(db:Database.Database,name:string)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));

export const reviewKeys={record:(id:string)=>`review-required:${id}`,company:(id:string)=>`identity-review:${id}`,
 pair:(id:string)=>`identity-pair:${id}`,link:(id:string)=>`relation-candidate:${id}`,article:(id:string)=>`news-article:${id}`};
/** Shows what still waits: not put off to a later date (counted, and shown when asked for), not answered at the revision it has now. */
class Waiting{
 later=0;
 constructor(readonly now:number,private readonly showLater:boolean){}
 private putOff(decision:RecordActionRow|undefined){return decision?.action==='deferred'&&Boolean(decision.until&&Date.parse(decision.until)>this.now);}
 open(decision:RecordActionRow|undefined,fingerprint:string,group?:RecordActionRow){
  if(this.putOff(decision)||this.putOff(group)){this.later++;return this.showLater;}
  return !decision||decision.action==='reopened'||decision.action==='deferred'||decision.fingerprint!==fingerprint;
 }
}

interface ArticleRow{revisionId:string;title:string;publisher:string;named:string|null;publishedAt:string|null;imageUrl:string|null;url:string|null}
const articleSource=(row:ArticleRow,objectId?:string):ReviewSource=>({title:row.title,publisher:row.named||resolveNewsPublisher({source:row.publisher,articleUrl:row.url||undefined}).displayName,
 ...(row.publishedAt?{publishedAt:row.publishedAt}:{}),...(row.url?{url:row.url}:{}),...(row.imageUrl?{imageUrl:row.imageUrl}:{}),...(objectId?{objectId}:{})});
/** The publisher's readable name is kept with the revision; its own column holds a key. */
const ARTICLE="r.id revisionId,r.title,r.publisher,COALESCE(NULLIF(json_extract(cold_text(r.metadata_json),'$.publisherDisplayName'),''),json_extract(cold_text(r.metadata_json),'$.rawSourceLabel')) named,r.published_at publishedAt,r.image_url imageUrl,a.normalized_url url";
function articlesOf(db:Database.Database,revisionIds:string[]):Map<string,ArticleRow>{
 if(!revisionIds.length||!hasTable(db,'intel_news_article_revisions'))return new Map();
 const rows=db.prepare(`SELECT ${ARTICLE} FROM intel_news_article_revisions r JOIN intel_news_articles a ON a.id=r.article_id WHERE r.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...new Set(revisionIds)])) as ArticleRow[];
 return new Map(rows.map(row=>[row.revisionId,row]));
}

const plainPredicate=(label:string)=>label.replace(/(\S)_(?=\S)/g,'$1 ');
function statementNote(metadata:Record<string,unknown>):string|undefined{
 if(text(metadata.polarity).toLowerCase()==='negative')return 'The article says this is not so.';
 const modality=text(metadata.modality).toLowerCase();
 if(modality&&modality!=='asserted')return modality==='predicted'?'The article expects this; it has not happened.':'The article only suggests this.';
 const time=text(metadata.reportedTime);
 return time&&time.toLowerCase()!=='unknown'?time.replace(/^(\d{4}-\d{2}-\d{2})$/,day=>new Date(day+'T12:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'})):undefined;
}

/** Events and claims a model read in an article and nobody confirmed: one decision per article. */
function statements(db:Database.Database,waiting:Waiting,focus?:string):{decisions:ReviewDecision[];behind:number}{
 const waitingRows="FROM intel_world_memory_objects o INDEXED BY idx_wm_objects_review_required WHERE "+LIVE+" AND json_extract(o.metadata_json,'$.reviewRequired')=1 AND o.review_status='unreviewed'";
 const rows=db.prepare(`SELECT o.id,o.kind,o.display_label label,o.metadata_json metadata,o.created_at createdAt,o.revision ${waitingRows} ORDER BY o.created_at LIMIT ${STATEMENTS+1}`)
  .all() as Array<{id:string;kind:string;label:string;metadata:string;createdAt:string;revision:number}>;
 // The one statement an alert or a list asked for comes along even when it is not among the first ones.
 if(focus&&!rows.some(row=>row.id===focus))rows.unshift(...db.prepare(`SELECT o.id,o.kind,o.display_label label,o.metadata_json metadata,o.created_at createdAt,o.revision FROM intel_world_memory_objects o WHERE o.id=? AND ${LIVE} AND json_extract(o.metadata_json,'$.reviewRequired')=1 AND o.review_status='unreviewed'`).all(focus) as typeof rows);
 const behind=rows.length>STATEMENTS?(db.prepare(`SELECT count(*) n FROM (SELECT 1 ${waitingRows} LIMIT ${COUNT_TO})`).get() as {n:number}).n-STATEMENTS:0;
 const shown=rows.slice(0,STATEMENTS),decided=latestDecisions(db,shown.map(row=>reviewKeys.record(row.id)));
 const open=shown.filter(row=>waiting.open(decided.get(reviewKeys.record(row.id)),String(row.revision)));
 const ids=JSON.stringify(open.map(row=>row.id));
 const quotes=new Map<string,string[]>(),articleObject=new Map<string,string>();
 // The link between a statement and its article carries the article's own sentences. "+deleted_at" keeps the end indexes.
 for(const [end,other,type] of [['target_object_id','source_object_id','reports_on'],['source_object_id','target_object_id','derived_from']])
  for(const row of db.prepare(`SELECT ${end} id,${other} article,evidence_json evidence FROM intel_world_memory_relations WHERE ${end} IN (SELECT value FROM json_each(?)) AND +relation_type='${type}' AND +deleted_at IS NULL`).all(ids) as Array<{id:string;article:string;evidence:string}>){
   articleObject.set(row.id,row.article);
   const found=parse<Array<{text?:unknown;quote?:unknown}>>(row.evidence,[]).map(entry=>text(entry?.text)||text(entry?.quote)).filter(Boolean);
   if(found.length)quotes.set(row.id,[...new Set([...(quotes.get(row.id)||[]),...found])].slice(0,2));
  }
 const metadata=new Map(open.map(row=>[row.id,parse<Record<string,unknown>>(row.metadata,{})]));
 const articles=articlesOf(db,open.map(row=>text(metadata.get(row.id)!.canonicalRevisionId)).filter(Boolean));
 const groups=new Map<string,ReviewDecision>();
 for(const row of open){
  const facts=metadata.get(row.id)!,revision=text(facts.canonicalRevisionId),article=articles.get(revision),key='statements:'+(revision||articleObject.get(row.id)||row.id);
  const group=groups.get(key)||{key,kind:'statements' as const,items:[],since:row.createdAt,...(article?{source:articleSource(article,articleObject.get(row.id))}:{})};
  const note=statementNote(facts);
  group.items.push({ref:'record:'+row.id,text:plainPredicate(row.label),objectId:row.id,...(note?{note}:{}),...(quotes.has(row.id)?{quotes:quotes.get(row.id)}:{})});
  groups.set(key,group);
 }
 return {decisions:[...groups.values()].sort((a,b)=>b.items.length-a.items.length||String(a.since).localeCompare(String(b.since))),behind};
}

/** Company names a market data provider gave for a symbol: one decision, because the question is the same for each. */
function companies(db:Database.Database,waiting:Waiting):ReviewDecision[]{
 const rows=db.prepare(`SELECT o.id,o.display_label label,json_extract(o.metadata_json,'$.symbol') symbol,json_extract(o.metadata_json,'$.profileWebsite') website,o.updated_at at,o.revision
  FROM intel_world_memory_objects o INDEXED BY idx_wm_objects_identity_review WHERE ${LIVE} AND json_extract(o.metadata_json,'$.identityReviewRequired')=1 AND o.review_status='unreviewed' ORDER BY o.updated_at LIMIT ${COMPANIES}`)
  .all() as Array<{id:string;label:string;symbol:string|null;website:string|null;at:string;revision:number}>;
 const decided=latestDecisions(db,rows.map(row=>reviewKeys.company(row.id)));
 const open=rows.filter(row=>waiting.open(decided.get(reviewKeys.company(row.id)),String(row.revision))).sort((a,b)=>String(a.symbol||a.label).localeCompare(String(b.symbol||b.label)));
 if(!open.length)return [];
 return [{key:'companies',kind:'companies',since:open.reduce((first,row)=>row.at<first?row.at:first,open[0].at),
  items:open.map(row=>({ref:'record:'+row.id,text:row.label,objectId:row.id,...(row.symbol?{note:row.symbol}:{}),...(row.website&&/^https?:\/\//.test(row.website)?{url:row.website}:{})}))}];
}

/** Links a producer proposed that failed a check: one decision per record; those that can never be added are one. */
function links(db:Database.Database,waiting:Waiting):ReviewDecision[]{
 const rows=waitingSuggestedLinks(db),decided=latestDecisions(db,rows.flatMap(row=>[reviewKeys.link(row.id),reviewKeys.link(row.groupId)]));
 const open=rows.filter(row=>waiting.open(decided.get(reviewKeys.link(row.id)),row.id,decided.get(reviewKeys.link(row.groupId))));
 const item=(row:(typeof rows)[number]):ReviewItem=>({ref:'link:'+row.id,text:`${row.source.label} ${row.relationLabel} ${row.target.label}`,objectId:row.source.id,...(row.evidence.length?{quotes:row.evidence.slice(0,2)}:{}),...(row.acceptable?{}:{note:row.reason})});
 const groups=new Map<string,ReviewDecision>();
 for(const row of open.filter(entry=>entry.acceptable)){
  const key='links:'+row.source.id,group=groups.get(key)||{key,kind:'links' as const,items:[],about:row.source.label,since:row.createdAt};
  group.items.push(item(row));groups.set(key,group);
 }
 const impossible=open.filter(row=>!row.acceptable);
 return [...groups.values(),...(impossible.length?[{key:'impossible-links',kind:'impossible-links' as const,items:impossible.map(item),since:impossible[0].createdAt}]:[])];
}

/** Articles the feed holds back from Memory, one decision per publisher; articles that could not be saved, per error. */
function articles(db:Database.Database,waiting:Waiting,focus?:string):{decisions:ReviewDecision[];behind:number}{
 if(!hasTable(db,'intel_news_memory_projections'))return {decisions:[],behind:0};
 const from='FROM intel_news_memory_projections p';
 const joined=`JOIN intel_news_article_revisions r ON r.id=p.revision_id JOIN intel_news_articles a ON a.id=r.article_id`;
 type Row=ArticleRow&{id:string;summary:string;since:string;error:string|null;status:string};
 const read=(where:string,limit:number,...values:unknown[])=>db.prepare(`SELECT p.id,p.status,p.error,p.created_at since,r.summary,${ARTICLE} ${from} ${where.startsWith('INDEXED')?where.replace(' WHERE',` ${joined.replace(/^JOIN/,'CROSS JOIN').replace(' JOIN',' CROSS JOIN')} WHERE`):`${joined} ${where}`} LIMIT ${limit}`).all(...values) as Row[];
 const pending=read("INDEXED BY idx_news_projections_waiting_since WHERE p.status='pending' AND p.review_status='pending' ORDER BY p.created_at DESC",ARTICLES+1);
 const failed=read("WHERE p.status='failed' ORDER BY p.updated_at DESC",FAILED);
 // The one article a card or a link asked for comes along even when it is not among the first ones.
 if(focus&&![...pending,...failed].some(row=>row.id===focus))pending.unshift(...read("WHERE p.id=? AND p.status IN ('pending','failed')",1,focus));
 const behind=pending.length>ARTICLES?Math.max(0,(db.prepare("SELECT count(*) n FROM intel_news_memory_projections WHERE status='pending' AND review_status='pending'").get() as {n:number}).n-ARTICLES):0;
 const rows=[...pending.slice(0,ARTICLES),...failed],decided=latestDecisions(db,['news-review:pending','news-review:failed',...rows.map(row=>reviewKeys.article(row.id))]);
 const groups=new Map<string,ReviewDecision>();
 for(const row of rows){
  if(row.id!==focus&&!waiting.open(decided.get(reviewKeys.article(row.id)),'',decided.get(row.status==='failed'?'news-review:failed':'news-review:pending')))continue;
  const source=articleSource(row),broken=row.status==='failed',about=broken?(text(row.error)||'The save stopped without a message.').slice(0,300):source.publisher,key=(broken?'failed:':'articles:')+about;
  const group=groups.get(key)||{key,kind:broken?'failed' as const:'articles' as const,items:[],about,since:row.since};
  group.items.push({ref:'article:'+row.id,text:row.title,...(row.summary?{quotes:[row.summary]}:{}),...(broken?{note:source.publisher}:{}),...(source.imageUrl?{imageUrl:source.imageUrl}:{}),...(source.url?{url:source.url}:{}),...(source.publishedAt?{publishedAt:source.publishedAt}:{})});
  if(row.since<group.since!)group.since=row.since;
  groups.set(key,group);
 }
 return {decisions:[...groups.values()].sort((a,b)=>Number(b.kind==='failed')-Number(a.kind==='failed')||b.items.length-a.items.length),behind};
}

/** What Memory knows about each side of a pair, so that a person can tell them apart: where it was named and how often. */
function side(db:Database.Database,objectId:string,label:string,type:string,summary?:string):ReviewSide{
 const near=db.prepare(`SELECT o.canonical_key key,o.display_label label,o.id FROM intel_world_memory_relations r JOIN intel_world_memory_objects o ON o.id=r.source_object_id AND o.deleted_at IS NULL
  WHERE r.target_object_id=? AND +r.deleted_at IS NULL AND +r.relation_type='mentions' AND o.kind='evidence' ORDER BY o.created_at DESC LIMIT 3`).all(objectId) as Array<{key:string;label:string;id:string}>;
 const links=(db.prepare(`SELECT (SELECT count(*) FROM (SELECT 1 FROM intel_world_memory_relations WHERE source_object_id=@id AND +deleted_at IS NULL LIMIT 1000))+(SELECT count(*) FROM (SELECT 1 FROM intel_world_memory_relations WHERE target_object_id=@id AND +deleted_at IS NULL LIMIT 1000)) n`).get({id:objectId}) as {n:number}).n;
 const article=hasTable(db,'intel_news_articles')?db.prepare(`SELECT ${ARTICLE} FROM intel_news_articles a JOIN intel_news_article_revisions r ON r.id=a.current_revision_id WHERE a.id=?`):null;
 const idOf=(key:string)=>key.match(/canonical-news-article:(.+)$/)?.[1];
 const own=(db.prepare('SELECT canonical_key key FROM intel_world_memory_objects WHERE id=?').get(objectId) as {key:string}|undefined)?.key||'';
 const seen=[...(idOf(own)?[{key:own,label,id:objectId}]:[]),...near].slice(0,3);
 return {objectId,label,type,links,...(summary?{summary}:{}),sources:seen.map(entry=>{const row=idOf(entry.key)&&article?.get(idOf(entry.key)) as ArticleRow|undefined;return row?articleSource(row,entry.id):{title:entry.label,publisher:'',objectId:entry.id};})};
}

const pairReasons=(candidate:WorldMemoryIdentityCandidate):string[]=>{
 const features=candidate.features||{},shared=Array.isArray(features.sharedIdentifiers)?features.sharedIdentifiers.map(String):[];
 return [...shared.slice(0,2).map(value=>{const [scheme,...rest]=value.split(':');return `Both have the ${scheme} code ${rest.join(':')}`;}),
  ...(features.exactNormalizedName===true?['Both have the same name']:[]),...(features.normalizedVariant===true?['The names differ only in spelling, accents or a company ending']:[]),
  ...(features.aliasMatch===true?['One name is a known other name of the second']:[])].slice(0,3);
};

/** Two entries that may be one. Decided pair by pair, because a shared name proves nothing. */
function pairs(db:Database.Database,candidates:WorldMemoryIdentityCandidate[],waiting:Waiting):ReviewDecision[]{
 const decided=latestDecisions(db,['identity-review:candidates',...candidates.map(row=>reviewKeys.pair(row.id))]);
 return candidates.filter(row=>waiting.open(decided.get(reviewKeys.pair(row.id)),'',decided.get('identity-review:candidates'))).sort((a,b)=>b.candidateScore-a.candidateScore).slice(0,PAIRS)
  .map(row=>({key:reviewKeys.pair(row.id),kind:'pair' as const,since:row.createdAt,reasons:pairReasons(row),items:[{ref:'pair:'+row.id,text:row.leftLabel}],
   sides:[side(db,row.leftObjectId,row.leftLabel,row.leftType,row.leftSummary),side(db,row.rightObjectId,row.rightLabel,row.rightType,row.rightSummary)] as [ReviewSide,ReviewSide]}));
}

export interface ReviewBoardInput{now?:number;/** An item to bring along: `article:<id>` of a card, `record:<id>` of an alert. */focus?:string;/** Show what the person put off, too. */later?:boolean}
export function readReviewBoard(db:Database.Database,candidates:WorldMemoryIdentityCandidate[],input:ReviewBoardInput={}):ReviewBoard{
 ensureRecordActions(db);
 const now=input.now||Date.now(),waiting=new Waiting(now,input.later===true);
 const said=statements(db,waiting,input.focus?.startsWith('record:')?input.focus.slice(7):undefined),news=articles(db,waiting,input.focus?.startsWith('article:')?input.focus.slice(8):undefined);
 const decisions=[...news.decisions.filter(item=>item.kind==='failed'),...said.decisions,...companies(db,waiting),...pairs(db,candidates,waiting),...links(db,waiting),...news.decisions.filter(item=>item.kind!=='failed')];
 return {decisions,records:decisions.reduce((sum,item)=>sum+item.items.length,0),behind:{statements:said.behind,articles:news.behind},later:waiting.later,checkedAt:new Date(now).toISOString()};
}
