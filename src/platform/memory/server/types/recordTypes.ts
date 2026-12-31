import type Database from 'better-sqlite3';
import type {RecordTypeDescriptor,RecordFacts,TypeCoverage,CoverageGapPage,RequirementNeed} from '../../../../shared/recordTypeContract';

/** Record type contracts (22 Nov 2026): for each kind of canonical record, the facts it should carry and the links
 * it should have, with units and how strongly each is required. One definition serves three reads, so they cannot
 * disagree: the Facts section of a record, coverage counts per type, and the gap rules of the attention list. Each
 * requirement is one SQL expression over the record row `o`; nothing here writes, and nothing is a score. */

interface FieldSpec{key:string;label:string;need:RequirementNeed;unit?:string;note?:string;value:string;present?:string;missing?:string}
interface JoinSpec{key:string;label:string;need:RequirementNeed;note?:string;types?:string[];dir?:'out'|'in'|'any';peerKinds?:string[];present?:string;count?:string;missing?:string}
interface RecordTypeSpec{id:string;label:string;plural:string;description:string;kinds:string[];subtypes?:string[];fields:FieldSpec[];joins:JoinSpec[];separate?:string}

const LIVE="o.deleted_at IS NULL AND COALESCE(o.quarantine_status,'clear')='clear'";
const md=(path:string)=>`json_extract(o.metadata_json,'$.${path}')`;
const id=(path:string)=>`json_extract(o.identifiers_json,'$.${path}')`;
/** A fact the record's own origin source carries (an article's date and link live on its receipt). */
const originPaths=new Set<string>(),originFact=(path:string)=>`(SELECT json_extract(s.metadata_json,'$.${path}') FROM intel_world_memory_sources s WHERE s.id=${md('originSourceId')} AND s.deleted_at IS NULL)`;
const origin=(path:string)=>{originPaths.add(path);return originFact(path);};
/** A written date with a year. "Monday" or "at the end of the trip" is reported time, not a date. */
const dated=(expr:string)=>`(${expr}) GLOB '*[0-9][0-9][0-9][0-9]*'`;
const filled=(expr:string)=>`NULLIF(trim(CAST((${expr}) AS TEXT)),'') IS NOT NULL`;
/** Whether a source is live is read from the index of live sources alone: `deleted_at` lies behind a source's metadata, so
 * its row costs several pages of a cold store, and a pass over the records asked for it two or three times a record. */
const LIVE_SOURCE='intel_world_memory_sources s INDEXED BY idx_world_memory_sources_live_id';
const RECEIPT=`(EXISTS(SELECT 1 FROM intel_world_memory_object_sources os CROSS JOIN ${LIVE_SOURCE} ON s.id=os.source_id AND s.deleted_at IS NULL WHERE os.object_id=o.id)
 OR EXISTS(SELECT 1 FROM ${LIVE_SOURCE} WHERE s.id=${md('originSourceId')} AND s.deleted_at IS NULL)
 OR EXISTS(SELECT 1 FROM intel_world_memory_promotion_decisions d WHERE d.canonical_target_id=o.id AND d.candidate_type='object'))`;
const RECEIPT_JOIN:JoinSpec={key:'source',label:'Source',need:'required',note:'At least one saved source, or a decision you reviewed',present:RECEIPT};

/** Live, non-rejected links of these types to live records, in one direction or either. */
function linkSql(join:JoinSpec,select:'exists'|'count'){
 const types=(join.types||[]).map(type=>`'${type.replace(/'/g,"''")}'`).join(',');
 const side=(self:string,peer:string)=>`SELECT ${select==='exists'?'1':'count(*)'} FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_${self==='source_object_id'?'source':'target'} CROSS JOIN intel_world_memory_objects p ON p.id=r.${peer} AND p.deleted_at IS NULL
  WHERE r.${self}=o.id AND r.deleted_at IS NULL AND r.status<>'rejected'${types?` AND r.relation_type IN (${types})`:''}${join.peerKinds?.length?` AND p.kind IN (${join.peerKinds.map(kind=>`'${kind}'`).join(',')})`:''}`;
 const out=side('source_object_id','target_object_id'),into=side('target_object_id','source_object_id');
 if(select==='exists')return join.dir==='out'?`EXISTS(${out})`:join.dir==='in'?`EXISTS(${into})`:`(EXISTS(${out}) OR EXISTS(${into}))`;
 return join.dir==='out'?`(${out})`:join.dir==='in'?`(${into})`:`((${out})+(${into}))`;
}
const joinPresent=(join:JoinSpec)=>join.present||linkSql(join,'exists');
const joinCount=(join:JoinSpec)=>join.count||(join.present?`(CASE WHEN ${join.present} THEN 1 ELSE 0 END)`:linkSql(join,'count'));
const fieldPresent=(field:FieldSpec)=>field.present||filled(field.value);

const NAME:FieldSpec={key:'name',label:'Name',need:'required',value:'o.display_label'};
const SAVED_WORK=['market_workspace_snapshot','node_construct','node_timelapse','geo_layer_snapshot','map_capture','report','app_snapshot','evidence_bundle','activity_record','research_source_receipt','note','dataset_import'];

export const RECORD_TYPES:RecordTypeSpec[]=[
 {id:'article',label:'Article',plural:'articles',kinds:['evidence'],subtypes:['news_article'],
  description:'One publication, with every received version as a receipt.',
  fields:[{key:'headline',label:'Headline',need:'required',value:'o.display_label'},
   {key:'publisher',label:'Publisher',need:'expected',value:`COALESCE(${origin('publisherDisplayName')},${origin('publisher')})`},
   {key:'published',label:'Published',need:'required',unit:'date and time',missing:'publication date',value:origin('publishedAt'),present:dated(origin('publishedAt'))},
   {key:'link',label:'Link',need:'required',value:`COALESCE(${origin('normalizedUrl')},${origin('url')},${origin('sourceUrl')})`},
   {key:'version',label:'Version',need:'optional',value:md('canonicalRevisionNumber')},
   {key:'image',label:'Source image',need:'optional',value:`COALESCE(${origin('imageUrl')},${md('imageUrl')})`}],
  joins:[RECEIPT_JOIN,{key:'topic',label:'Topics',need:'expected',types:['tagged_with'],dir:'out'},
   {key:'named',label:'People and organisations named',need:'optional',types:['mentions'],dir:'out',peerKinds:['entity']}]},
 {id:'publisher',label:'Publisher',plural:'publishers',kinds:['source'],
  description:'A news publisher or other source that articles credit.',
  fields:[NAME,{key:'domain',label:'Web domain',need:'expected',value:md('publisherDomain')}],
  joins:[RECEIPT_JOIN,{key:'articles',label:'Articles credited',need:'expected',types:['mentions'],dir:'in'}]},
 {id:'event',label:'Event',plural:'events',kinds:['event'],
  description:'Something that happened or is planned, as reported by its sources.',
  fields:[NAME,
   {key:'date',label:'Date',need:'required',unit:'written date (year, month or day)',note:'A reported time like “Monday” is kept as written; it is not a date.',
    value:`COALESCE(${md('eventTime')},${md('occurredAt')},${md('reportedTime')})`,present:`(${dated(md('eventTime'))} OR ${dated(md('occurredAt'))} OR ${dated(md('reportedTime'))})`},
   {key:'status',label:'Status',need:'optional',value:md('eventStatus')}],
  joins:[RECEIPT_JOIN,{key:'participants',label:'Participants',need:'expected',types:['participates_in','involves','mentions'],dir:'any',peerKinds:['entity']},
   {key:'place',label:'Place',need:'expected',types:['located_in','occurred_in','occurs_at','mentions'],dir:'any',peerKinds:['location','place']},
   {key:'reported',label:'Reported in',need:'expected',types:['reports_on','derived_from'],dir:'any'},
   {key:'causes',label:'Causes and effects',need:'optional',types:['contributes_to','causes'],dir:'any'}]},
 {id:'person',label:'Person',plural:'people',kinds:['entity'],subtypes:['person'],
  description:'One person, with every name variant resolved to this record.',
  fields:[NAME,{key:'aliases',label:'Other names',need:'optional',value:`NULLIF(o.aliases_json,'[]')`}],
  joins:[RECEIPT_JOIN,{key:'named',label:'Named in',need:'expected',types:['mentions'],dir:'in'},
   {key:'affiliation',label:'Organizations',need:'optional',types:['member_of','works_for','employed_by','affiliated_with','leads'],dir:'out',peerKinds:['entity']}]},
 {id:'organization',label:'Organization',plural:'organizations',kinds:['entity'],subtypes:['organization','company'],
  description:'A company, agency or group.',
  separate:'Its traded instruments are separate linked records, never the same record.',
  fields:[NAME,{key:'identifier',label:'Registry identifier or website',need:'optional',value:`COALESCE(${id('cik')},${id('lei')},${md('profileWebsite')})`}],
  joins:[RECEIPT_JOIN,{key:'named',label:'Named in',need:'expected',types:['mentions'],dir:'in'},
   {key:'instruments',label:'Instruments',need:'optional',types:['issued_by'],dir:'in'}]},
 {id:'instrument',label:'Instrument',plural:'instruments',kinds:['entity'],subtypes:['market_instrument'],
  description:'A traded security in one provider namespace.',
  separate:'Its issuer is a separate linked organisation record.',
  fields:[{key:'symbol',label:'Symbol',need:'required',value:`COALESCE(${id('symbol')},${md('symbol')})`},
   {key:'listing',label:'Listing (MIC)',need:'expected',missing:'resolved listing',note:'“Unresolved” until a provider or review names the exchange.',value:`NULLIF(COALESCE(${md('listing.mic')},${md('mic')},${md('listing')}),'unresolved')`},
   {key:'namespace',label:'Provider namespace',need:'required',value:`COALESCE(${id('namespace')},${md('providerNamespace')})`},
   {key:'name',label:'Reported name',need:'optional',value:md('providerReportedName')}],
  joins:[RECEIPT_JOIN,{key:'issuer',label:'Issuer',need:'expected',types:['issued_by'],dir:'out'}]},
 {id:'place',label:'Place',plural:'places',kinds:['location','place'],
  description:'A place named by sources. Coordinates only when a source supports them.',
  fields:[NAME,{key:'coordinates',label:'Coordinates',need:'optional',unit:'degrees',value:`CASE WHEN ${md('latitude')} IS NOT NULL OR ${md('lat')} IS NOT NULL THEN printf('%.4f, %.4f',COALESCE(${md('latitude')},${md('lat')}),COALESCE(${md('longitude')},${md('lon')},${md('lng')})) END`}],
  joins:[RECEIPT_JOIN,{key:'referenced',label:'Referenced by',need:'expected',dir:'in'}]},
 {id:'infrastructure',label:'Infrastructure',plural:'infrastructure',kinds:['entity'],subtypes:['submarine_cable'],
  description:'A built network asset, such as a submarine cable, as its publisher lists it.',
  separate:'Owners are kept as the publisher wrote them; a name is not an organisation record.',
  fields:[NAME,{key:'length',label:'Length',need:'expected',unit:'km',value:md('lengthKm'),missing:'length in km'},
   {key:'ready',label:'Ready for service',need:'expected',value:md('readyForService')},
   {key:'owners',label:'Owners as listed',need:'optional',value:md('ownersAsListed')},
   {key:'status',label:'Status',need:'optional',value:`CASE ${md('planned')} WHEN 1 THEN 'Planned' WHEN 0 THEN 'In service' END`}],
  joins:[RECEIPT_JOIN,{key:'landings',label:'Landing stations',need:'expected',types:['lands_at'],dir:'out',peerKinds:['location']}]},
 {id:'topic',label:'Topic',plural:'topics',kinds:['entity'],subtypes:['topic','hashtag'],
  description:'A subject used to organise sources. A shared topic is context, not proof of one event.',
  fields:[NAME,{key:'taxonomy',label:'Taxonomy entry',need:'optional',value:md('canonicalTopicUri')}],
  joins:[{key:'tagged',label:'Tagged records',need:'expected',types:['tagged_with'],dir:'in'}]},
 {id:'analysis',label:'Analysis',plural:'analyses',kinds:['claim'],
  description:'Model or operator analysis, always tied to the sources it read.',
  fields:[NAME,{key:'model',label:'Model',need:'optional',value:md('modelRoute')},
   {key:'review',label:'Review',need:'expected',value:`NULLIF(o.review_status,'unreviewed')`,note:'Unreviewed until you confirm or reject it.'}],
  joins:[{key:'grounded',label:'Grounded in',need:'required',missing:'source it was drawn from',note:'A saved source, or a link to what it was drawn from',present:`(${RECEIPT} OR ${linkSql({key:'',label:'',need:'required',types:['derived_from'],dir:'out'},'exists')})`}]},
 {id:'saved',label:'Saved work',plural:'saved items',kinds:['evidence','dataset'],subtypes:SAVED_WORK,
  description:'Something saved from a feature: a view, a construct, a layer, a report or a file.',
  fields:[{key:'title',label:'Title',need:'required',value:'o.display_label'}],
  joins:[RECEIPT_JOIN]},
];

const matchSql=(spec:RecordTypeSpec)=>`o.kind IN (${spec.kinds.map(kind=>`'${kind}'`).join(',')})${spec.subtypes?` AND COALESCE(o.subtype,'') IN (${spec.subtypes.map(subtype=>`'${subtype}'`).join(',')})`:''}`;
export function recordTypeOf(object:{kind:string;subtype?:string|null}){
 return RECORD_TYPES.find(spec=>spec.kinds.includes(object.kind)&&(!spec.subtypes||spec.subtypes.includes(object.subtype||'')))||null;
}
export function describeRecordTypes():RecordTypeDescriptor[]{
 return RECORD_TYPES.map(spec=>({id:spec.id,label:spec.label,plural:spec.plural,description:spec.description,separate:spec.separate,
  requirements:[...spec.fields.map(field=>({key:field.key,label:field.label,need:field.need,unit:field.unit,note:field.note,kind:'fact' as const})),
   ...spec.joins.map(join=>({key:join.key,label:join.label,need:join.need,note:join.note,kind:'link' as const,relationTypes:join.types}))]}));
}

/** The record's facts against its type contract, by one indexed row read. */
export function evaluateRecordFacts(db:Database.Database,object:{id:string;kind:string;subtype?:string|null}):RecordFacts|null{
 const spec=recordTypeOf(object);
 if(!spec)return null;
 const columns=[...spec.fields.flatMap((field,index)=>[`(${field.value}) AS v${index}`,`(CASE WHEN ${fieldPresent(field)} THEN 1 ELSE 0 END) AS f${index}`]),
  ...spec.joins.map((join,index)=>`${joinCount(join)} AS j${index}`)];
 const row=db.prepare(`SELECT ${columns.join(',')} FROM intel_world_memory_objects o WHERE o.id=?`).get(object.id) as Record<string,unknown>|undefined;
 if(!row)return null;
 const text=(value:unknown)=>value===null||value===undefined?undefined:String(value).slice(0,400);
 const facts=spec.fields.map((field,index)=>({key:field.key,label:field.label,need:field.need,unit:field.unit,note:field.note,kind:'fact' as const,present:row['f'+index]===1,value:text(row['v'+index])}));
 const links=spec.joins.map((join,index)=>({key:join.key,label:join.label,need:join.need,note:join.note,kind:'link' as const,present:Number(row['j'+index])>0,count:Number(row['j'+index])||0}));
 // The operator's needs (if changed) replace the type's own; the type's own stays visible as defaultNeed.
 const overrides=typeOverrides(db);
 for(const item of [...facts,...links] as Array<{key:string;need:RequirementNeed;defaultNeed?:RequirementNeed}>){const need=overrides.get(`${spec.id}:${item.key}`);if(need&&need!==item.need){item.defaultNeed=item.need;item.need=need;}}
 return {type:describeRecordTypes().find(type=>type.id===spec.id)!,requirements:[...facts,...links],
  missingRequired:[...facts,...links].filter(item=>item.need==='required'&&!item.present).length,
  missingExpected:[...facts,...links].filter(item=>item.need==='expected'&&!item.present).length};
}

/** What a record has, as one number (22 Dec 2026): bit 0 "live", bits 1 to 4 its type (its place in RECORD_TYPES plus one),
 * then one bit per requirement of that type, in the order of coverageTypes(). One statement gives it for any set of
 * records. Before, each of the eleven types had its own statement over the same rows, and each fact of an article read
 * the article's source again. `scope` limits the records (`o`); the caller adds its own columns. */
export const REQUIREMENT_BIT=5,MOST_REQUIREMENTS=12;
const requirementsOf=(spec:RecordTypeSpec)=>[...spec.fields.map(field=>({key:field.key,label:field.label,need:field.need,kind:'fact' as const,sql:fieldPresent(field),phrase:field.missing||field.label.toLowerCase()})),
 ...spec.joins.map(join=>({key:join.key,label:join.label,need:join.need,kind:'link' as const,sql:joinPresent(join),phrase:join.missing||join.label.toLowerCase()}))];
export const coverageTypes=()=>RECORD_TYPES.map(spec=>({type:spec.id,label:spec.label,plural:spec.plural,requirements:requirementsOf(spec).map(({sql:_sql,...item})=>item)}));
export function recordStateSql(columns:string,scope:string){
 const types=RECORD_TYPES.map((spec,type)=>`WHEN ${matchSql(spec)} THEN ${(type+1)*2}${requirementsOf(spec).map((item,index)=>`+(CASE WHEN ${item.sql} THEN ${2**(REQUIREMENT_BIT+index)} ELSE 0 END)`).join('')}`);
 // An article's own source is joined once and read once; the facts name its column instead of looking it up each time.
 const joined=[...originPaths].reduce((sql,path)=>sql.split(originFact(path)).join(`json_extract(src.metadata_json,'$.${path}')`),`CASE ${types.join(' ')} ELSE 0 END`);
 const usesOrigin=RECORD_TYPES.filter(spec=>requirementsOf(spec).some(item=>[...originPaths].some(path=>item.sql.includes(originFact(path)))));
 return `SELECT o.rowid objectRow,1+(${joined}) state,${columns} FROM intel_world_memory_objects o NOT INDEXED
  LEFT JOIN intel_world_memory_sources src ON src.id=CASE WHEN ${usesOrigin.map(spec=>`(${matchSql(spec)})`).join(' OR ')} THEN ${md('originSourceId')} END AND src.deleted_at IS NULL
  WHERE ${scope} AND ${LIVE}`;
}
/** The operator's own judgment of what each record type needs (23 Nov 2026). Owner: canonical Unified Memory (this
 * database). Purpose: change a requirement between required, expected and optional, which changes how gaps are judged
 * (Facts, Coverage and the attention list's gap rules) and never a record. Identity: (type, requirement key), both
 * from the built-in contracts; unknown keys are refused. Bounds: one row per requirement. Invalidation: Reset deletes
 * the row; reads apply rows at read time, so no recount is needed. Recovery: travels with the database and its backups.
 * The SQL that decides whether a fact is present is not editable: that would let configuration invent facts. */
const NEEDS:RequirementNeed[]=['required','expected','optional'];
const overrideReady=new WeakSet<Database.Database>();
function ensureTypeOverrides(db:Database.Database){
 if(overrideReady.has(db))return;
 db.exec(`CREATE TABLE IF NOT EXISTS intel_world_memory_type_overrides(type_id TEXT NOT NULL,requirement_key TEXT NOT NULL,
  need TEXT NOT NULL CHECK(need IN ('required','expected','optional')),default_need TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(type_id,requirement_key))`);
 overrideReady.add(db);
}
let overrideCache:{db:Database.Database;revision:string;map:Map<string,RequirementNeed>}|null=null;
/** Changes whenever an override is set or reset; part of the attention list's cache key. */
export function typeOverrideRevision(db:Database.Database){
 ensureTypeOverrides(db);
 const row=db.prepare('SELECT count(*) n,COALESCE(max(updated_at),\'\') at FROM intel_world_memory_type_overrides').get() as {n:number;at:string};
 return `${row.n}:${row.at}`;
}
export function typeOverrides(db:Database.Database):Map<string,RequirementNeed>{
 const revision=typeOverrideRevision(db);
 if(overrideCache&&overrideCache.db===db&&overrideCache.revision===revision)return overrideCache.map;
 const map=new Map((db.prepare('SELECT type_id,requirement_key,need FROM intel_world_memory_type_overrides').all() as Array<{type_id:string;requirement_key:string;need:RequirementNeed}>)
  .map(row=>[`${row.type_id}:${row.requirement_key}`,row.need]));
 overrideCache={db,revision,map};
 return map;
}
/** Sets one requirement's need, or resets it to the type's own when need is null. */
export function setRequirementNeed(db:Database.Database,input:{type:string;key:string;need:RequirementNeed|null;now?:Date}){
 ensureTypeOverrides(db);
 const spec=RECORD_TYPES.find(item=>item.id===input.type);
 const requirement=spec&&([...spec.fields,...spec.joins] as Array<{key:string;need:RequirementNeed}>).find(item=>item.key===input.key);
 if(!spec||!requirement)throw Object.assign(Error('Unknown record type or requirement.'),{statusCode:404});
 if(input.need!==null&&!NEEDS.includes(input.need))throw Object.assign(Error('Choose required, expected or optional.'),{statusCode:400});
 if(input.need===null||input.need===requirement.need)db.prepare('DELETE FROM intel_world_memory_type_overrides WHERE type_id=? AND requirement_key=?').run(input.type,input.key);
 else db.prepare(`INSERT INTO intel_world_memory_type_overrides(type_id,requirement_key,need,default_need,updated_at) VALUES(?,?,?,?,?)
  ON CONFLICT(type_id,requirement_key) DO UPDATE SET need=excluded.need,updated_at=excluded.updated_at`).run(input.type,input.key,input.need,requirement.need,(input.now||new Date()).toISOString());
 overrideCache=null;resetTypeCoverageCache();
 return {type:input.type,key:input.key,need:input.need??requirement.need,defaultNeed:requirement.need,changed:input.need!==null&&input.need!==requirement.need};
}
/** Coverage with the operator's needs applied (the counts themselves do not depend on need). */
export function applyNeedOverrides(db:Database.Database,coverage:TypeCoverage[]):TypeCoverage[]{
 const overrides=typeOverrides(db);
 if(!overrides.size)return coverage;
 return coverage.map(type=>({...type,requirements:type.requirements.map(item=>{const need=overrides.get(`${type.type}:${item.key}`);return need&&need!==item.need?{...item,need,defaultNeed:item.need}:item;})}));
}
let coverageCache:{at:number;db:Database.Database;marker:string;value:TypeCoverage[]}|null=null;
/** Per type, how many live records meet each requirement: one grouped scan per type. Cached for up to 30 s while nothing
 * changes (the marker), because the attention list and the Data health view both read it. */
export function readTypeCoverage(db:Database.Database,marker='',now=Date.now()):TypeCoverage[]{
 if(coverageCache&&coverageCache.db===db&&coverageCache.marker===marker&&now-coverageCache.at<30_000&&now>=coverageCache.at)return applyNeedOverrides(db,coverageCache.value);
 const value=RECORD_TYPES.map(spec=>{
  const requirements=requirementsOf(spec);
  const row=db.prepare(`SELECT count(*) n${requirements.map((item,index)=>`,SUM(CASE WHEN ${item.sql} THEN 1 ELSE 0 END) c${index}`).join('')}
   FROM intel_world_memory_objects o WHERE ${LIVE} AND ${matchSql(spec)}`).get() as Record<string,number>;
  return {type:spec.id,label:spec.label,plural:spec.plural,records:row.n||0,
   requirements:requirements.map((item,index)=>({key:item.key,label:item.label,need:item.need,kind:item.kind,phrase:item.phrase,met:row['c'+index]||0,missing:(row.n||0)-(row['c'+index]||0)}))};
 });
 coverageCache={at:now,db,marker,value};
 return applyNeedOverrides(db,value);
}
export function resetTypeCoverageCache(){coverageCache=null;}

/** Records of one type that lack one requirement, most recently added first, a page at a time (rowid order lets the
 * read stop after a page). */
export function readCoverageGap(db:Database.Database,typeId:string,key:string,offset=0,limit=25):CoverageGapPage|null{
 const spec=RECORD_TYPES.find(item=>item.id===typeId);if(!spec)return null;
 const field=spec.fields.find(item=>item.key===key),join=spec.joins.find(item=>item.key===key);
 if(!field&&!join)return null;
 const present=field?fieldPresent(field):joinPresent(join!);
 const page=Math.max(1,Math.min(100,limit));
 const rows=db.prepare(`SELECT o.id,o.display_label label,o.updated_at updatedAt FROM intel_world_memory_objects o WHERE ${LIVE} AND ${matchSql(spec)} AND NOT COALESCE((${present}),0)
  ORDER BY o.rowid DESC LIMIT ? OFFSET ?`).all(page+1,Math.max(0,offset)) as Array<{id:string;label:string;updatedAt:string}>;
 return {type:spec.id,key,label:(field||join)!.label,records:rows.slice(0,page),hasMore:rows.length>page,offset:Math.max(0,offset)};
}
