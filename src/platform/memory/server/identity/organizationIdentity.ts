import type Database from 'better-sqlite3';
import {entityClass,entityIdentityConflict,normalizeEntityAlias,rowIdentity} from './entityIdentity';
import {identityNameKey} from './objectIdentityCandidates';

/** One organization, one record (F-461, 21 Dec 2026).
 *
 * An article analysis names organizations. Until now each analysis kept its own record of every name that had no approved
 * alias and no identifier in the text, so two articles about one company gave two records, each with its own links.
 * A name alone is no identity: "Apple" is also a record company. What decides is what the publishers wrote around the
 * name. Two mentions are one organization when all of this is true:
 *  - both are organizations with the same comparable name (case, accents, punctuation and legal suffix aside; never a
 *    similar name, a part of a name, a product, an instrument or a person);
 *  - in both publications' own words, the same two other named people, organizations or products stand close to the
 *    name. A name that stands in very many articles with other organizations (a head of state, a news agency) says
 *    nothing and does not count, and neither do places, the publishers, or names that contain this name;
 *  - no identifier, project, dataset, review or keep-separate decision speaks against it.
 * The reason (the shared names) is kept with the admission and the link, and a merge of two existing records is an
 * ordinary reversible merge. With less support the records stay apart and Possible duplicates shows the pair. */
export const ORGANIZATION_CONTEXT_BASIS='same_name_shared_context';
const NEAR=260,SUPPORT=2,RECORDS=12,ARTICLES=16,COMPANION_ARTICLES=400;
/** News agencies stand beside every name in the news. */
const AGENCIES=new Set(['reuters','associated press','ap','afp','agence france presse','bloomberg','bloomberg news','dpa','press association','pa media','united press international','upi','cnn','bbc','bbc news','new york times','the new york times','wall street journal','the wall street journal','financial times']);
type Named={name:string;type?:string|null};
type OrganizationRow={id:string;canonical_key:string;display_label:string;created_at:string;review_status:string;aliases_json:string};

export interface OrganizationMention {
  name:string;projectId?:string|null;datasetId?:string|null;
  /** The publisher's text that names it, and the other names the analysis found in that text. */
  text:string;names:Named[];publisher?:string;
}

const words=(text:string)=>' '+normalizeEntityAlias(text)+' ';
/** Normalized text around each occurrence of a name. */
function passages(texts:readonly string[],names:readonly string[]):string[]{
 const found:string[]=[];
 for(const raw of texts){
  const text=words(raw);
  for(const name of names)for(let at=text.indexOf(' '+name+' ');at>=0&&found.length<48;at=text.indexOf(' '+name+' ',at+name.length))found.push(text.slice(Math.max(0,at-NEAR),at+name.length+NEAR));
 }
 return found;
}
const comparable=(row:Pick<OrganizationRow,'display_label'|'aliases_json'>)=>[row.display_label,...(JSON.parse(row.aliases_json||'[]')as unknown[]).slice(0,32).map(String)];
const surfaces=(names:readonly string[])=>[...new Set(names.flatMap(name=>[normalizeEntityAlias(name),identityNameKey(name,'organization')]).filter(name=>name.length>1))];
/** Names that can support an identity: people with a full name, organizations and products; not this name again. */
function companions(names:readonly Named[],own:readonly string[],publishers:ReadonlySet<string>):Map<string,string>{
 const out=new Map<string,string>();
 for(const item of names){
  const name=normalizeEntityAlias(item.name),type=String(item.type||'');
  if(name.length<3||!/^(person|organization|organisation|company|product|asset)$/.test(type)||(type==='person'&&!name.includes(' '))||AGENCIES.has(name)||publishers.has(name))continue;
  if(own.some(value=>(' '+name+' ').includes(' '+value+' ')||(' '+value+' ').includes(' '+name+' ')))continue;
  out.set(name,item.name);
 }
 return out;
}

/** What Memory already holds around one organization record: the text near its name and the names beside it. */
function knownContext(db:Database.Database,id:string){
 const links=db.prepare(`SELECT r.source_object_id article,r.evidence_json evidence FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_target
   WHERE r.target_object_id=? AND r.relation_type='mentions' AND +r.deleted_at IS NULL ORDER BY r.updated_at DESC LIMIT ${ARTICLES}`).all(id)as Array<{article:string;evidence:string}>;
 const beside=db.prepare(`SELECT o.display_label name,o.subtype type FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_source JOIN intel_world_memory_objects o ON o.id=r.target_object_id
   WHERE r.source_object_id=? AND r.relation_type='mentions' AND +r.deleted_at IS NULL AND o.kind='entity' AND +o.deleted_at IS NULL LIMIT 60`);
 const revision=db.prepare('SELECT title,summary,substr(content,1,12000) content,publisher FROM intel_news_article_revisions WHERE id=?');
 const texts:string[]=[],publishers=new Set<string>(),revisions=new Set<string>(),articles=new Set<string>();
 for(const link of links){
  for(const item of (JSON.parse(link.evidence||'[]')as Array<{text?:string;canonicalRevisionId?:string}>).slice(0,8)){if(item.text)texts.push(String(item.text));if(item.canonicalRevisionId&&revisions.size<8)revisions.add(String(item.canonicalRevisionId));}
  articles.add(link.article);
 }
 for(const key of revisions){const row=revision.get(key)as{title:string;summary:string;content:string|null;publisher:string}|undefined;if(row){texts.push(`${row.title}. ${row.summary}`,row.content||'');publishers.add(normalizeEntityAlias(row.publisher||''));}}
 let names:Named[]|undefined;
 return {texts,publishers,get names(){return names??=[...articles].flatMap(article=>beside.all(article)as Named[]);}};
}

/** True when a name says something about this organization: few articles name it, or a tenth of those that do also name
 * the organization. Counts the distinct sources of the records with that name, up to a limit. */
function distinctive(db:Database.Database,name:string,organizationId:string):boolean{
 const row=db.prepare(`WITH named(id) AS (SELECT object_id FROM intel_world_memory_identity_anchors INDEXED BY idx_memory_identity_anchor_lookup WHERE scheme='search_alias' AND value=@name LIMIT ${COMPANION_ARTICLES}),
   seen(source_id) AS (SELECT DISTINCT os.source_id FROM named CROSS JOIN intel_world_memory_objects o ON o.id=named.id AND o.normalized_label=@label AND o.deleted_at IS NULL CROSS JOIN intel_world_memory_object_sources os ON os.object_id=o.id LIMIT ${COMPANION_ARTICLES})
   SELECT COUNT(*) n,COALESCE(SUM(EXISTS(SELECT 1 FROM intel_world_memory_object_sources own WHERE own.object_id=@id AND own.source_id=seen.source_id)),0) both FROM seen`)
  .get({name:normalizeEntityAlias(name),label:name.toLowerCase(),id:organizationId})as{n:number;both:number};
 return row.n<=8||row.both*10>=row.n;
}

/** The names both sides have close to this organization's name. */
type Context={texts:readonly string[];readonly names:readonly Named[];publishers:ReadonlySet<string>};
function sharedContext(db:Database.Database,own:readonly string[],left:Context,right:Context,organizationId:string):string[]{
 const near=[passages(left.texts,own),passages(right.texts,own)],publishers=new Set([...left.publishers,...right.publishers]),seen=new Set<string>(),shared:string[]=[];
 if(near.some(side=>!side.length))return [];
 // The left side's names are often enough; the names beside a record that Memory holds are read only when they are not.
 for(const side of [left,right]){
  for(const [name,label]of companions(side.names,own,publishers)){
   if(seen.has(name))continue;
   seen.add(name);
   if(near.every(texts=>texts.some(text=>text.includes(' '+name+' ')))&&distinctive(db,label,organizationId))shared.push(label);
  }
  if(shared.length>=SUPPORT)break;
 }
 return shared;
}

/** The oldest live organization records with this comparable name in the same scope, oldest first; one more than are looked
 * at, because the record that asks may be among them. The steps are pinned: the name's entries in the anchor index, their
 * places from the id index, and then one record after the other. The planner's own choice was to open every entity in the
 * store and ask each one for its name (0.1 s for each organization in 6,000 records, 22 Dec 2026). */
function sameNameOrganizations(db:Database.Database,input:{name:string;projectId?:string|null;datasetId?:string|null}):OrganizationRow[]{
 const key=identityNameKey(input.name,'organization');
 if(key.length<2)return [];
 const values=surfaces([input.name]),found:OrganizationRow[]=[];
 const rows=db.prepare(`WITH named(id) AS MATERIALIZED (SELECT DISTINCT a.object_id FROM intel_world_memory_identity_anchors a INDEXED BY idx_memory_identity_anchor_lookup
    WHERE a.scheme IN ('search_alias','approved_alias') AND a.value IN (${values.map(()=>'?').join(',')}) LIMIT 1000),
   oldest(place) AS MATERIALIZED (SELECT o.rowid FROM named CROSS JOIN intel_world_memory_objects o ON o.id=named.id ORDER BY o.rowid LIMIT 200)
   SELECT o.id,o.canonical_key,o.kind,o.subtype,o.display_label,o.aliases_json,o.identifiers_json,o.metadata_json,o.project_id,o.dataset_id,o.review_status,o.created_at
   FROM oldest CROSS JOIN intel_world_memory_objects o ON o.rowid=oldest.place
   WHERE o.kind='entity' AND o.subtype IN ('organization','organisation','company') AND o.deleted_at IS NULL
   AND o.review_status!='rejected' AND o.quarantine_status='clear' AND o.sensitivity IN ('public','internal') AND coalesce(o.project_id,'')=? AND coalesce(o.dataset_id,'')=?`)
  .iterate(...values,input.projectId||'',input.datasetId||'')as IterableIterator<OrganizationRow>;
 for(const row of rows){
  if(comparable(row).some(name=>identityNameKey(name,'organization')===key)&&found.push(row)>RECORDS)break;
 }
 return found.sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
}
const keptSeparate=(db:Database.Database,left:string,right:string)=>Boolean(db.prepare('SELECT 1 FROM intel_world_memory_identity_exclusions WHERE left_id=? AND right_id=?').get(...[left,right].sort()));

/** The one record that this mention names, with the reason, or null when Memory cannot say. */
export function findOrganizationByContext(db:Database.Database,mention:OrganizationMention):{id:string;display_label:string;shared:string[]}|null{
 const rows=sameNameOrganizations(db,mention).slice(0,RECORDS);
 if(!rows.length)return null;
 const incoming={texts:[mention.text.slice(0,40_000)],names:mention.names,publishers:new Set([normalizeEntityAlias(mention.publisher||'')])};
 const supported=rows.flatMap(row=>{
  if(entityIdentityConflict(rowIdentity(row),{kind:'entity',subtype:'organization',displayLabel:mention.name,projectId:mention.projectId,datasetId:mention.datasetId}))return [];
  const shared=sharedContext(db,surfaces([mention.name,...comparable(row)]),incoming,knownContext(db,row.id),row.id);
  return shared.length>=SUPPORT?[{id:row.id,display_label:row.display_label,shared:shared.slice(0,6)}]:[];
 });
 // Two supported records that a person decided to keep apart: the mention could be either, so it stays by itself.
 for(const left of supported)for(const right of supported)if(left.id<right.id&&keptSeparate(db,left.id,right.id))return null;
 return supported[0]??null;
}

export interface OrganizationRepair {looked:number;merged:number;longestMs:number;complete:boolean;cursor:number}
/** Records that earlier analyses split: a bounded, restartable pass over the organization records in the order they were
 * made. A record made automatically joins the oldest record of the same name when the same rule supports it, as an
 * ordinary merge with its reason: Undo separates them again and keeps them apart. Reviewed records are never the ones that move. */
export async function repairSplitOrganizations(db:Database.Database,merge:(input:{primaryObjectId:string;secondaryObjectId:string;actor:string;reason:string})=>unknown,options:{after?:number;deadline?:number;signal?:AbortSignal;pauseMs?:number;limit?:number}={}):Promise<OrganizationRepair>{
 const result:OrganizationRepair={looked:0,merged:0,longestMs:0,complete:false,cursor:options.after??0};
 // Records made by an article analysis, from the unique key index alone; then one row at a time by its row number.
 const waiting=(db.prepare("SELECT rowid AS place FROM intel_world_memory_objects WHERE canonical_key>='reader-mention:' AND canonical_key<'reader-mention;' AND +rowid>?").all(result.cursor)as Array<{place:number}>).map(row=>row.place).sort((a,b)=>a-b);
 const read=db.prepare("SELECT rowid AS place,* FROM intel_world_memory_objects WHERE rowid=? AND kind='entity' AND subtype IN ('organization','company') AND deleted_at IS NULL AND review_status='unreviewed'");
 for(const place of waiting.slice(0,options.limit??20_000)){
   if(options.signal?.aborted||(options.deadline!==undefined&&Date.now()>=options.deadline))return result;
   const started=performance.now(),row=read.get(place)as (OrganizationRow&{place:number;project_id:string|null;dataset_id:string|null})|undefined;
   result.looked++;result.cursor=place;
   if(!row)continue;
   const others=sameNameOrganizations(db,{name:row.display_label,projectId:row.project_id,datasetId:row.dataset_id}).filter(other=>other.id!==row.id&&other.created_at<=row.created_at).slice(0,RECORDS);
   if(others.length){
    const own=knownContext(db,row.id);
    for(const other of others){
     if(entityClass(rowIdentity(other))!=='organization'||entityIdentityConflict(rowIdentity(other),rowIdentity(row))||keptSeparate(db,row.id,other.id))continue;
     const shared=sharedContext(db,surfaces([...comparable(row),...comparable(other)]),own,knownContext(db,other.id),other.id);
     if(shared.length<SUPPORT)continue;
     try{merge({primaryObjectId:other.id,secondaryObjectId:row.id,actor:'system:organization-identity',reason:`Same organization name; both publications name ${shared.slice(0,4).join(', ')} beside it.`});result.merged++;}
     catch{/* the merge owner refused (a decision or conflict it knows of): the pair stays in Possible duplicates */}
     break;
    }
   }
   result.longestMs=Math.max(result.longestMs,performance.now()-started);
   if(options.pauseMs!==0&&others.length)await new Promise(resolve=>setTimeout(resolve,options.pauseMs??20));
 }
 return {...result,complete:waiting.length<=(options.limit??20_000)};
}
