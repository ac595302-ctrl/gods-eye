import type Database from 'better-sqlite3';
import type {WorldMemoryObject} from '../../../../types/worldMemory';
import {FOLLOW_COUNT_CAP,FOLLOW_LIMIT,type FollowChange,type FollowChanges,type FollowReport,type FollowState,type FollowSummary} from '../../../../shared/followContract';
import {recordTypeOf} from '../types/recordTypes';
import type {AttentionContributor,AttentionContribution} from './memoryAttention';

/** Followed records (4 Dec 2026): "follow this company", "track this event".
 * Owner: canonical Unified Memory (this database). Purpose: the records the operator chose to follow (a company,
 * person, place, event or story) and when they last looked, so every host can show what is new since then: records
 * newly linked to it, new reports received about it, and a new revision of the record itself.
 * Identity: one row per canonical object ID. A merged record is followed through its redirect on read, so a follow
 * survives identity repair. The row holds the label shown when it was followed (so a withdrawn record still reads as
 * something) and no research content or copy of a record.
 * Bounds: at most FOLLOW_LIMIT (200) follows, because the attention list reads every follow's changes when Memory changes; a change list reads at most 40 links and 20 reports per record, and counts up
 * to FOLLOW_COUNT_CAP. Invalidation: Unfollow deletes the row; Mark as seen moves the last look to now. A withdrawn
 * record is shown as withdrawn and stays until unfollowed. Recovery: rows travel with the database file and its backups.
 * Reading follows never starts a model run, a provider request or a write. Infrastructure records (sources, datasets)
 * are not "new about" a record: the reports list carries the sources instead. */
export interface FollowOwner{
 db:Database.Database;
 readObject(id:string):WorldMemoryObject|null;
 readObjects(ids:string[]):WorldMemoryObject[];
 /** Changes whenever records or sources change (the attention list's cache key). */
 marker?():string;
}
const LINK_LIMIT=40,REPORT_LIMIT=20;
const INFRASTRUCTURE=new Set(['source','dataset']);
const APP:Record<string,string>={'global-feed':'Global Feed','stock-desk':'Stock Desk','article-reader':'Article Reader','intel-search':'Intel Search','neural-map':'Neural Map',
 'world-map':'World Map','files':'Unified Files','unified-files':'Unified Files','analytics':'Analytics','notepad':'Notepad','report-studio':'Report Studio','predictions':'Predictions'};
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});

const ready=new WeakSet<Database.Database>();
export function ensureFollows(db:Database.Database){
 if(ready.has(db))return;
 db.exec(`CREATE TABLE IF NOT EXISTS intel_world_memory_follows(
  object_id TEXT PRIMARY KEY,label TEXT NOT NULL DEFAULT '',followed_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,
  seen_revision INTEGER NOT NULL DEFAULT 0,actor TEXT NOT NULL DEFAULT 'operator');`);
 ready.add(db);
}
interface FollowRow{object_id:string;label:string;followed_at:string;last_seen_at:string;seen_revision:number}

/** The record a (possibly merged) ID now lives at: redirects are followed, at most 8 steps. */
export function currentRecordId(db:Database.Database,id:string){
 const next=db.prepare('SELECT target_object_id id FROM intel_world_memory_object_redirects WHERE source_object_id=?');
 let current=id;
 for(let step=0;step<8;step++){const row=next.get(current) as {id?:string}|undefined;if(!row?.id||row.id===current)break;current=row.id;}
 return current;
}
/** The record and every record merged into it. */
export function recordMembers(db:Database.Database,id:string){
 return (db.prepare('WITH RECURSIVE m(id) AS (SELECT ? UNION SELECT r.source_object_id FROM intel_world_memory_object_redirects r JOIN m ON r.target_object_id=m.id) SELECT id FROM m LIMIT 256').all(id) as Array<{id:string}>).map(row=>row.id);
}
const rowFor=(db:Database.Database,id:string)=>{
 const ids=recordMembers(db,id);
 return db.prepare('SELECT * FROM intel_world_memory_follows WHERE object_id IN (SELECT value FROM json_each(?)) ORDER BY followed_at LIMIT 1').get(JSON.stringify(ids)) as FollowRow|undefined;
};

/** What is new on a record since `since`: newly linked records, newly received reports, a new revision. */
export function changesSince(owner:FollowOwner,object:WorldMemoryObject,since:string,seenRevision:number):FollowChanges{
 const db=owner.db,members=recordMembers(db,object.id),ids=JSON.stringify(members);
 const links=db.prepare(`SELECT id,type,label,at,peer FROM (
   SELECT id,relation_type type,label,created_at at,target_object_id peer FROM intel_world_memory_relations
    WHERE source_object_id IN (SELECT value FROM json_each(@ids)) AND +deleted_at IS NULL AND status<>'rejected' AND created_at>@since
   UNION ALL
   SELECT id,relation_type,label,created_at,source_object_id FROM intel_world_memory_relations
    WHERE target_object_id IN (SELECT value FROM json_each(@ids)) AND +deleted_at IS NULL AND status<>'rejected' AND created_at>@since)
  ORDER BY at DESC,id DESC LIMIT ${FOLLOW_COUNT_CAP+1}`).all({ids,since}) as Array<{id:string;type:string;label:string;at:string;peer:string}>;
 const firstLink=new Map<string,{type:string;label:string;at:string}>();
 for(const link of links)if(!firstLink.has(link.peer))firstLink.set(link.peer,link);
 const peers=owner.readObjects([...firstLink.keys()].slice(0,LINK_LIMIT*2)).filter(peer=>!INFRASTRUCTURE.has(peer.kind)&&!members.includes(peer.id));
 const changes:FollowChange[]=peers.map(peer=>{const link=firstLink.get(peer.id)!;return {id:peer.id,label:peer.displayLabel,kind:peer.kind,typeLabel:recordTypeOf(peer)?.label||peer.kind,
  link:link.label||link.type.replace(/_/g,' '),at:link.at};}).sort((a,b)=>b.at.localeCompare(a.at)||a.label.localeCompare(b.label));
 const reports=db.prepare(`SELECT s.id,s.title,s.source_app app,s.created_at at FROM intel_world_memory_sources s
  WHERE s.id IN (SELECT source_id FROM intel_world_memory_object_sources WHERE object_id IN (SELECT value FROM json_each(@ids))) AND s.deleted_at IS NULL AND s.created_at>@since
  ORDER BY s.created_at DESC,s.id DESC LIMIT ${FOLLOW_COUNT_CAP+1}`).all({ids,since}) as Array<{id:string;title:string;app:string;at:string}>;
 const reportList:FollowReport[]=reports.slice(0,REPORT_LIMIT).map(row=>({id:row.id,title:row.title||'Untitled report',app:APP[row.app]||row.app.replace(/-/g,' '),at:row.at}));
 const revised=object.revision>seenRevision&&object.updatedAt>since;
 const newestAt=[changes[0]?.at,reportList[0]?.at,revised?object.updatedAt:undefined].filter((value):value is string=>Boolean(value)).sort().pop()||null;
 return {links:changes.slice(0,LINK_LIMIT),reports:reportList,revised,newLinks:Math.min(FOLLOW_COUNT_CAP,changes.length),newReports:Math.min(FOLLOW_COUNT_CAP,reports.length),
  more:links.length>FOLLOW_COUNT_CAP||reports.length>FOLLOW_COUNT_CAP||changes.length>LINK_LIMIT||reports.length>REPORT_LIMIT,newestAt};
}

export function readFollowState(owner:FollowOwner,objectId:string):FollowState{
 ensureFollows(owner.db);
 const row=rowFor(owner.db,objectId);
 if(!row)return {following:false};
 const object=owner.readObject(currentRecordId(owner.db,objectId));
 return {following:true,followedAt:row.followed_at,lastSeenAt:row.last_seen_at,...(object?{changes:changesSince(owner,object,row.last_seen_at,row.seen_revision)}:{})};
}

/** Follow a record. Following an already followed record (or one merged into it) changes nothing. */
export function followRecord(owner:FollowOwner,objectId:string,now=new Date()):FollowState{
 ensureFollows(owner.db);
 const id=currentRecordId(owner.db,objectId),object=owner.readObject(id);
 if(!object)throw fail('Record not found.',404);
 if(!rowFor(owner.db,id)){
  const count=(owner.db.prepare('SELECT count(*) n FROM intel_world_memory_follows').get() as {n:number}).n;
  if(count>=FOLLOW_LIMIT)throw fail(`You follow ${FOLLOW_LIMIT.toLocaleString('en-US')} records, the most this app keeps. Unfollow one first.`,409);
  const at=now.toISOString();
  owner.db.prepare('INSERT INTO intel_world_memory_follows(object_id,label,followed_at,last_seen_at,seen_revision) VALUES(?,?,?,?,?)').run(id,object.displayLabel.slice(0,200),at,at,object.revision);
 }
 return readFollowState(owner,id);
}
export function unfollowRecord(owner:FollowOwner,objectId:string):FollowState{
 ensureFollows(owner.db);
 const ids=recordMembers(owner.db,currentRecordId(owner.db,objectId));
 owner.db.prepare('DELETE FROM intel_world_memory_follows WHERE object_id IN (SELECT value FROM json_each(?))').run(JSON.stringify([...new Set([objectId,...ids])]));
 return {following:false};
}
/** Mark everything on a followed record as seen: the next change list starts now. */
export function markFollowSeen(owner:FollowOwner,objectId:string,now=new Date()):FollowState{
 ensureFollows(owner.db);
 const id=currentRecordId(owner.db,objectId),row=rowFor(owner.db,id);
 if(!row)throw fail('You do not follow this record.',404);
 const object=owner.readObject(id);
 owner.db.prepare('UPDATE intel_world_memory_follows SET last_seen_at=?,seen_revision=? WHERE object_id=?').run(now.toISOString(),object?.revision??row.seen_revision,row.object_id);
 return readFollowState(owner,id);
}

/** Every followed record with what is new on it, newest change first, then the most recently followed. */
export function listFollows(owner:FollowOwner):FollowSummary[]{
 ensureFollows(owner.db);
 const rows=owner.db.prepare(`SELECT * FROM intel_world_memory_follows ORDER BY followed_at DESC LIMIT ${FOLLOW_LIMIT}`).all() as FollowRow[];
 const seen=new Set<string>(),out:FollowSummary[]=[];
 for(const row of rows){
  const id=currentRecordId(owner.db,row.object_id);
  if(seen.has(id))continue;
  seen.add(id);
  const object=owner.readObject(id);
  if(!object){out.push({objectId:id,label:row.label||'Withdrawn record',typeLabel:'Record',kind:'',subtype:'',withdrawn:true,following:true,followedAt:row.followed_at,lastSeenAt:row.last_seen_at});continue;}
  out.push({objectId:object.id,label:object.displayLabel,typeLabel:recordTypeOf(object)?.label||object.kind,kind:object.kind,subtype:object.subtype||'',withdrawn:false,
   following:true,followedAt:row.followed_at,lastSeenAt:row.last_seen_at,changes:changesSince(owner,object,row.last_seen_at,row.seen_revision)});
 }
 return out.sort((a,b)=>(b.changes?.newestAt||'').localeCompare(a.changes?.newestAt||'')||(b.followedAt||'').localeCompare(a.followedAt||''));
}

const plural=(n:number,one:string,many=one+'s',more=false)=>`${n.toLocaleString('en-US')}${more&&n>=FOLLOW_COUNT_CAP?'+':''} ${n===1?one:many}`;
/** Followed records with something new join the one attention list ("Changed"). Dismissing an item hides it until
 * something newer arrives; Mark as seen on the record clears it. */
export function followAttention(owner:()=>FollowOwner):AttentionContributor{
 return {id:'follows',rules:['followed'],
  marker:()=>{const current=owner();ensureFollows(current.db);
   const row=current.db.prepare('SELECT count(*) n,COALESCE(max(last_seen_at),\'\') seen,COALESCE(max(followed_at),\'\') followed FROM intel_world_memory_follows').get() as {n:number;seen:string;followed:string};
   return `${row.n}:${row.seen}:${row.followed}:${current.marker?.()||''}`;},
  read:()=>listFollows(owner()).filter(item=>item.changes?.newestAt).slice(0,50).map((item):AttentionContribution=>{
   const changes=item.changes!,facts=[changes.newLinks?plural(changes.newLinks,'new linked record','new linked records',changes.more):'',
    changes.newReports?plural(changes.newReports,'new report','new reports',changes.more):'',changes.revised?'the record itself changed':''].filter(Boolean);
   const score=20+Math.min(30,2*changes.newLinks+changes.newReports)+(changes.revised?5:0);
   return {key:`followed:${item.objectId}`,rule:'followed',group:'changed',objectId:item.objectId,title:item.label,typeLabel:item.typeLabel,
    reason:'New since you last looked at this record you follow.',facts,since:item.lastSeenAt,owner:'You',
    priority:{score,because:['you follow it',...facts]},open:{kind:'record',objectId:item.objectId,focus:'following',label:'See what is new'},
    fingerprint:changes.newestAt||'',reopen:'changed'};
  })};
}
