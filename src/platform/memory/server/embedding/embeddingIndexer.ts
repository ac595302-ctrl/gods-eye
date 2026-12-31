import {pdfText} from './pdfText';
import {audioWindows,videoWindows,normalizeImage} from './mediaDecode';
import {EMBEDDING_LIMITS,chunkText,embeddingPipelineFor,sha256,leadText,type EmbeddingModality} from './embeddingSpace';
import type {EmbeddingIndexStore,EmbeddingHit,EmbeddingSearchOptions,SourceProgress} from './embeddingIndexStore';
import type {EmbeddingInput,EmbeddingProvider} from './embeddingProvider';
import type {ChangeCursor,CanonicalMemoryPort,EligibleRecordLead} from './canonicalMemoryPort';
import {yieldToForeground} from '../../../../server/foregroundPriority';
/** Sources read per slice. 100 held the server for seconds on a 68,000-source store (24 Nov 2026); views come first between slices. */
const SCAN_SLICE=25;
/** Sources looked at per step of a scan, while at most SCAN_SLICE of them are read in full. */
const SCAN_STEP=100;
/** Record lead reads check each candidate's source grants. Keep cold SQLite slices small. */
const LEAD_SLICE=10;

/** `partial`: sources that reached this run's bounded budget and resume next run.
 * `removed`: sources swept from the index because they are no longer eligible. */
/** `passEnded`: this run reached the last source (3 Dec 2026). The automatic indexer ends its full pass on it. */
export interface IndexRunReport{sources:number;checked:number;indexed:number;skipped:number;failed:number;partial:number;removed:number;errors:string[];stoppedEarly:boolean;passEnded?:boolean}
export interface SearchResult{objectId:string|null;sourceId:string;score:number;matches:Array<Pick<EmbeddingHit,'modality'|'locator'|'score'>>}

/** One bounded indexing run at a time; explicit start, cancellable, never automatic on view open. */
export class EmbeddingIndexer{
 private running:AbortController|null=null;
 /** `nearest` finds the nearest vectors on the background reader; without it (tests, an in-memory store) they are found here. */
 constructor(private store:EmbeddingIndexStore,private provider:EmbeddingProvider,private memory:CanonicalMemoryPort,private nearest?:(query:Float32Array,options:EmbeddingSearchOptions,signal?:AbortSignal)=>Promise<EmbeddingHit[]|null>){}

 get enabled(){return this.store.setting('enabled')==='true';}
 setEnabled(enabled:boolean){this.store.setSetting('enabled',String(enabled));if(!enabled)this.cancel();}
 get busy(){return Boolean(this.running);}
 cancel(){this.running?.abort(Error('Indexing stopped.'));}

 /** Lead-first coverage (21 Nov 2026): one short vector per eligible record from its plaintext title and
  * summary, six per request. Full-body passages of long articles take seconds each on CPU, so 5,078 sources
  * would take hours; leads give every record meaning-search coverage in minutes, and run() fills in body
  * passages afterwards. A changed title or summary gets a new lead. */
 /** For name senses in search: one vector per record, and how many records contain an exact phrase. */
 recordVectors(objectIds:string[]){
  if(!this.enabled)return new Map<string,Float32Array>();
  const checkedSources=new Map<string,string|undefined>();
  return this.store.recordVectors(objectIds,(objectId,row)=>{
   if(row.lead&&this.memory.eligibleRecordLead)return this.currentRecordLead(objectId,row.sourceId,row.contentSha256);
   if(!checkedSources.has(row.sourceId)){
    const current=this.memory.sourceVersions([row.sourceId]).get(row.sourceId),state=this.store.sourceState(row.sourceId);
    checkedSources.set(row.sourceId,current&&((state?.status==='complete'||state?.status==='partial')&&state.revision===current||row.lead)?current:undefined);
   }
   return checkedSources.get(row.sourceId)===row.sourceRevision;
  });
 }
 nameCount(phrase:string){return this.memory.phraseRecordCount?.(phrase)??0;}

 /** The next sources that may need work, and how far the scan got. A source that was finished after its last change is
  * passed over without reading its records (about 70 pages each: a pass over 160,000 sources read 48 GB, 1 Dec 2026). What
  * changes only in a record bound to a source is seen by the changed pass. A scan for titles also passes over sources
  * whose title was indexed after their last change. */
 private nextSources(cursor:string,limit:number,scope:'all'|'news',titles=false):{sources:ReturnType<CanonicalMemoryPort['eligibleSources']>;cursor:string;checked:number;end:boolean}{
  if(scope!=='all'||!this.memory.sourcesAfter||!this.memory.eligibleSourcesByIds){
   const sources=this.memory.eligibleSources(limit,cursor,scope);
   return {sources,cursor:sources.at(-1)?.sourceId??cursor,checked:sources.length,end:!sources.length};
  }
  const rows=this.memory.sourcesAfter(cursor,SCAN_STEP),finished=this.store.completedAt(rows.map(row=>row.id)),open:string[]=[];
  if(titles)for(const [id,at] of this.store.leadsAt(rows.map(row=>row.id).filter(id=>!finished.has(id))))finished.set(id,at);
  let seen=0;
  for(const row of rows){
   const at=finished.get(row.id);
   // The same millisecond is not after it: an edit right behind a finished run is still looked at.
   if(at===undefined||at<=row.updatedAt){if(open.length===limit)break;open.push(row.id);}
   seen++;
  }
  return {sources:open.length?this.memory.eligibleSourcesByIds(open):[],cursor:rows[seen-1]?.id??cursor,checked:seen,end:!rows.length};
 }

 /** Titles found by a scan that waits for enough of them: starting the model costs more than a handful is worth (the
  * installed app started it every 45 s for a few titles each, 1 Dec 2026). Lost on a restart: the scan then goes back to
  * where the last written titles ended. */
 private leadScan?:{cursor:string;pending:Array<[Parameters<EmbeddingIndexStore['upsert']>[0],EmbeddingInput]>};
 private recordLeadScan?:{cursor:string;pending:string[]};

 // Record text is revision-owned by the record, not by an arbitrary source's first 100 bindings.
 private leadItem(record:EligibleRecordLead):Parameters<EmbeddingIndexStore['upsert']>[0]{
  return {sourceId:record.sourceId,sourceRevision:'record-lead/v2:'+record.contentSha256,objectIds:[record.id],targetKind:'lead',targetId:record.id+'#lead',modality:'text',locator:{lead:true},contentSha256:record.contentSha256};
 }

 private async writeRecordLeads(records:EligibleRecordLead[],report:IndexRunReport,signal:AbortSignal){
  const items:Array<[Parameters<EmbeddingIndexStore['upsert']>[0],EmbeddingInput]>=[];
  for(const record of records){
   signal.throwIfAborted();
   const item=this.leadItem(record),stored=this.store.itemOwner(item);
   // An unchanged legacy lead remains usable after upgrade. Advance its revision without
   // allocating another vector slot; a different eligible owner can reuse the same vector.
   if(stored?.sourceId===record.sourceId){
    if(stored.revision!==item.sourceRevision)this.store.moveRevision(item);
    continue;
   }
   items.push([item,{modality:'text',role:'document',title:record.label,text:leadText(record.description)||record.label}]);
  }
  await this.writeMany(items,report,signal);
 }

 private async scanRecordLeads(limit:number,report:IndexRunReport,signal:AbortSignal){
  const key='recordLeadCursor/v2:'+this.store.spaceId;
  const saved=()=>{
   const raw=this.store.setting(key)||'';
   try{
    const value=JSON.parse(raw);
    if(typeof value.cursor==='string'&&Array.isArray(value.pending))return {cursor:value.cursor,pending:value.pending.filter((id:unknown):id is string=>typeof id==='string').slice(0,200)};
   }catch{/* Older checkpoint was a plain ID. */}
   return {cursor:raw,pending:[] as string[]};
  };
  const scan=this.recordLeadScan??=saved();
  let checked=0,exhausted=false;
  while(scan.pending.length<limit&&checked<2000){
   signal.throwIfAborted();
   if(checked)await yieldToForeground();
   signal.throwIfAborted();
   const page=this.memory.leadPage!(scan.cursor,Math.min(LEAD_SLICE,limit-scan.pending.length,2000-checked));
   checked+=page.checked;scan.cursor=page.cursor;
   for(const record of page.records){
    const item=this.leadItem(record),stored=this.store.itemOwner(item);
    if(stored?.sourceId===record.sourceId){
     if(stored.revision!==item.sourceRevision)this.store.moveRevision(item);
    }else scan.pending.push(record.id);
   }
   if(page.end){exhausted=true;break;}
  }
  if(scan.pending.length<limit&&!exhausted){
   // Store only bounded canonical IDs, never the title or summary. A sparse scan resumes even after restart.
   this.store.setSetting(key,JSON.stringify(scan));
   return {leads:0,checked,exhausted};
  }
  // Re-read gathered records before writing, including pending records from previous scan slices.
  const batch=scan.pending.slice(0,limit);
  for(let start=0;start<batch.length;start+=LEAD_SLICE){
   signal.throwIfAborted();
   await yieldToForeground();
   const records=batch.slice(start,start+LEAD_SLICE).flatMap(id=>{const current=this.memory.eligibleRecordLead!(id);return current?[current]:[];});
   await this.writeRecordLeads(records,report,signal);
  }
  signal.throwIfAborted();
  scan.pending.splice(0,batch.length);
  if(scan.pending.length){
   this.store.setSetting(key,JSON.stringify(scan));
   return {leads:report.indexed,checked,exhausted:false};
  }
  this.store.setSetting(key,exhausted?'':scan.cursor);
  if(exhausted)this.store.setSetting('recordLeadPassAt/v2:'+this.store.spaceId,String(Date.now()));
  this.recordLeadScan=undefined;
  return {leads:report.indexed,checked,exhausted};
 }

 async runLeads(limit:number,parent?:AbortSignal):Promise<{leads:number;checked:number;exhausted:boolean}>{
  if(!this.enabled)throw Object.assign(Error('The semantic index is off. Turn it on in Unified Files first.'),{statusCode:409});
  if(this.running)throw Object.assign(Error('An indexing run is already in progress.'),{statusCode:409});
  const owner=new AbortController();this.running=owner;
  const abort=()=>owner.abort(parent?.reason);parent?.addEventListener('abort',abort,{once:true});
  if(parent?.aborted)abort();
  limit=Math.max(1,Math.min(200,Math.floor(limit)||1));
  const cursorKey='leadCursor:'+this.store.spaceId;
  const scan=this.leadScan??={cursor:this.store.setting(cursorKey)||'',pending:[]},pending=scan.pending;
  let cursor=scan.cursor,checked=0,exhausted=false;
  const report:IndexRunReport={sources:0,checked:0,indexed:0,skipped:0,failed:0,partial:0,removed:0,errors:[],stoppedEarly:false};
  try{
   const readiness=await this.provider.availability();
   if(!readiness.available)throw Object.assign(Error(readiness.reason||'The local embedding model is unavailable.'),{statusCode:503});
   owner.signal.throwIfAborted();
   if(this.memory.leadPage&&this.memory.eligibleRecordLead){
    this.ensureChangesFrom(new Date().toISOString());
    return await this.scanRecordLeads(limit,report,owner.signal);
   }
   while(pending.length<limit&&checked<2000&&!owner.signal.aborted){
    // Views are answered between slices, so searches and page reads are not held by a long scan.
    if(checked)await yieldToForeground();
    const step=this.nextSources(cursor,SCAN_SLICE,'all',true);
    if(step.end){exhausted=true;cursor='';break;}
    const {sources}=step;checked+=step.checked;
    const records=new Map((this.memory.recordLeads?.([...new Set(sources.flatMap(source=>source.objectIds))])??[]).map(row=>[row.id,row]));
    for(const source of sources){
     cursor=source.sourceId;
     // Fully indexed sources already carry their title in every passage; leads are for uncovered records.
     const state=this.store.sourceState(source.sourceId);
     if(state?.status==='complete'&&state.revision===source.revision)continue;
     for(const objectId of source.objectIds){
      const record=records.get(objectId);
      const text=(record?.description||'').replace(/\s+/g,' ').trim().slice(0,1200);
      if(!record||!(record.label||text))continue;
      const item={sourceId:source.sourceId,sourceRevision:source.revision,objectIds:[objectId],targetKind:'lead' as const,targetId:objectId+'#lead',modality:'text' as const,locator:{lead:true},contentSha256:sha256(record.label+'\n'+text)};
      const stored=this.store.itemOwner(item);
      if(stored){
       // Same title and summary under a new revision of its source: the vector stays, its revision moves. A record with
       // several sources has one title; it stays with the first of them. Each used to take it to its own revision in
       // turn, so it was written on every pass and search, which compares both, left it out (1 Dec 2026). When that
       // source is withdrawn the sweep removes the title, and the next pass adds it under another.
       if(stored.sourceId===source.sourceId&&stored.revision!==source.revision)this.store.moveRevision(item);
       continue;
      }
      if(pending.some(([waiting])=>waiting.targetId===item.targetId))continue;
      pending.push([item,{modality:'text',role:'document',title:record.label,text:text||record.label}]);
     }
     if(pending.length>=limit)break;
    }
    if(pending.length<limit)cursor=step.cursor;
   }
   scan.cursor=cursor;
   if(pending.length<limit&&!exhausted)return {leads:0,checked,exhausted};
   for(let i=0;i<pending.length;i+=6)await this.writeMany(pending.slice(i,i+6),report,owner.signal);
   this.leadScan=undefined;
   this.store.setSetting(cursorKey,exhausted?'':cursor);
   return {leads:report.indexed,checked,exhausted};
  }catch(error){this.recordLeadScan=undefined;throw error;}finally{parent?.removeEventListener('abort',abort);this.running=null;}
 }

 /** Indexes only the sources changed since the last such pass (their row or a bound record), oldest change first. The
  * first call only records where to start (the full pass covers the past). Between full passes this replaces the scan of
  * every source: on the operator store that scan held the backend in SQLite reads about 30% of an idle minute (native,
  * 28 Nov 2026). `more`: changes remain beyond this pass's bound. */
 /** Changes are read from this instant on (a full pass that started then covered everything before it). */
 markChangesFrom(at:string){this.store.setSetting('changeCursor:'+this.store.spaceId,JSON.stringify({sources:at,objects:at}));}

 leadPassCompletedAt(){return Number(this.store.setting('recordLeadPassAt/v2:'+this.store.spaceId))||0;}
 ensureChangesFrom(at:string){if(this.memory.changedSources&&!this.store.setting('changeCursor:'+this.store.spaceId))this.markChangesFrom(at);}

 async runChanged(limit:number,parent?:AbortSignal):Promise<IndexRunReport&{more:boolean;started:boolean}>{
  const report:IndexRunReport={sources:0,checked:0,indexed:0,skipped:0,failed:0,partial:0,removed:0,errors:[],stoppedEarly:false};
  if(!this.enabled)throw Object.assign(Error('The semantic index is off. Turn it on in Unified Files first.'),{statusCode:409});
  if(!this.memory.changedSources||!this.memory.eligibleSourcesByIds)return {...report,more:false,started:false};
  if(this.running)throw Object.assign(Error('An indexing run is already in progress.'),{statusCode:409});
  if(parent?.aborted)return {...report,stoppedEarly:true,more:true,started:false};
  const key='changeCursor:'+this.store.spaceId,saved=(()=>{try{return JSON.parse(this.store.setting(key)||'null') as ChangeCursor|null;}catch{return null;}})();
  if(!saved){const now=new Date().toISOString();this.store.setSetting(key,JSON.stringify({sources:now,objects:now}));return {...report,more:false,started:true};}
  const owner=new AbortController();this.running=owner;
  const abort=()=>owner.abort(parent?.reason);parent?.addEventListener('abort',abort,{once:true});
  if(parent?.aborted)abort();
  try{
   if(owner.signal.aborted)return {...report,stoppedEarly:true,more:true,started:false};
   const changed=this.memory.changedSources(saved,Math.max(1,Math.min(200,limit)));
   if(!changed.sourceIds.length&&!changed.objectIds?.length){
    if(owner.signal.aborted)return {...report,stoppedEarly:true,more:true,started:false};
    this.store.setSetting(key,JSON.stringify(changed.next));return {...report,more:changed.more,started:false};
   }
   const readiness=await this.provider.availability();
   if(owner.signal.aborted)return {...report,stoppedEarly:true,more:true,started:false};
   if(!readiness.available)throw Object.assign(Error(readiness.reason||'The local embedding model is unavailable.'),{statusCode:503});
   // A record revision may change while its source body's revision and checkpoint remain identical.
   // Process the changed records independently before deciding whether their passages need work.
   if(this.memory.eligibleRecordLead&&changed.objectIds?.length){
    try{
     for(let start=0;start<changed.objectIds.length;start+=LEAD_SLICE){
      owner.signal.throwIfAborted();
      const records=changed.objectIds.slice(start,start+LEAD_SLICE).flatMap(id=>{const current=this.memory.eligibleRecordLead!(id);return current?[current]:[];});
      await this.writeRecordLeads(records,report,owner.signal);
      await yieldToForeground();
     }
    }catch(error){
     report.stoppedEarly=true;
     if(!owner.signal.aborted){report.failed++;report.errors.push(error instanceof Error?error.message:String(error));}
     return {...report,more:true,started:false};
    }
   }
   for(let index=0;index<changed.sourceIds.length&&!owner.signal.aborted&&!report.stoppedEarly;index+=SCAN_SLICE){
    if(index)await yieldToForeground();
    for(const source of this.memory.eligibleSourcesByIds(changed.sourceIds.slice(index,index+SCAN_SLICE))){
     if(owner.signal.aborted){report.stoppedEarly=true;break;}
     report.checked++;
     const prior=this.store.sourceState(source.sourceId);
     if(prior?.status==='complete'&&prior.revision===source.revision)continue;
     const resume=prior?.status==='partial'&&prior.revision===source.revision?prior.progress:undefined;
     report.sources++;
     try{
      const next=await this.indexSource(source,report,owner.signal,resume);
      owner.signal.throwIfAborted();
      const current=this.memory.sourceVersions([source.sourceId]).get(source.sourceId);
      if(current!==source.revision)throw Error('Source changed or was withdrawn during indexing.');
      // A broken source adapter must not keep the same change cursor hot forever.
      if(next&&resume&&next.phase===resume.phase&&next.next===resume.next&&next.original===resume.original)
       throw Error('Indexing could not advance through this source.');
      this.store.finishSource(source.sourceId,source.revision,next?'partial':'complete',next||undefined);
      if(next)report.partial++;
     }catch(error){
      if(owner.signal.aborted){report.stoppedEarly=true;break;}
      this.store.finishSource(source.sourceId,source.revision,'failed');
      report.failed++;report.errors.push(source.sourceId+': '+(error instanceof Error?error.message:String(error)));
      if([429,503,504].includes(Number((error as {statusCode?:number})?.statusCode))){report.stoppedEarly=true;break;}
     }
     await yieldToForeground();
    }
   }
   // Cancellation can arrive between slices (or during readiness), before the loop tests the signal again.
   if(owner.signal.aborted)report.stoppedEarly=true;
   // A stopped or partial pass keeps its saved point. Completed sources are skipped on the next pass, while every
   // partial source resumes from its checkpoint before the change cursor can move past it.
   if(!report.stoppedEarly&&!report.partial)this.store.setSetting(key,JSON.stringify(changed.next));
   return {...report,more:changed.more||report.stoppedEarly||report.partial>0,started:false};
  }finally{parent?.removeEventListener('abort',abort);if(this.running===owner)this.running=null;}
 }

 /** `wrap: false` (the automatic indexer): at the last source the run stops and reports `passEnded`, where a manual
  * "Index next" run goes on from the first. Wrapping inside every automatic run meant a full pass never ended: each run
  * looked at 1,000 sources, reported more work, and three seconds later the next one went on. Measured 3 Dec 2026 on the
  * installed 9cf7c021 with nobody at the Mac: 2 MB read from disk every 3 s, all day, and "up to date" was never saved,
  * so each start began with a scan for titles as well. */
 async run(limit:number,parent?:AbortSignal,scope:'all'|'news'='all',options:{wrap?:boolean}={}):Promise<IndexRunReport>{
  if(!this.enabled)throw Object.assign(Error('The semantic index is off. Turn it on in Unified Files first.'),{statusCode:409});
  if(this.running)throw Object.assign(Error('An indexing run is already in progress.'),{statusCode:409});
  const owner=new AbortController();this.running=owner;
  const abort=()=>owner.abort(parent?.reason);
  parent?.addEventListener('abort',abort,{once:true});
  if(parent?.aborted)abort();
  const report:IndexRunReport={sources:0,checked:0,indexed:0,skipped:0,failed:0,partial:0,removed:0,errors:[],stoppedEarly:false};
  const count=Math.max(1,Math.min(200,limit));
  const cursorKey='sourceCursor:'+this.store.spaceId+(scope==='news'?':news':'');
  let cursor=this.store.setting(cursorKey)||'';
  let wrapped=!cursor;
  // A scan passes over finished sources, so changes of their records are followed from the first scan on.
  if(scope==='all'&&this.memory.changedSources&&!this.store.setting('changeCursor:'+this.store.spaceId))this.markChangesFrom(new Date().toISOString());
  try{
   owner.signal.throwIfAborted();
   // Own cancellation before the first await: Off/Cancel during readiness must
   // not allow a late availability result to start an inference run.
   // Derived vectors are swept without a model when their source is ineligible.
   report.removed=this.sweep(500);
   const readiness=await this.provider.availability();
   owner.signal.throwIfAborted();
   if(!readiness.available)throw Object.assign(Error(readiness.reason||'The local embedding model is unavailable.'),{statusCode:503});
   while(report.sources<count&&report.checked<1000){
    // Yield between batches: already-indexed sources are skipped without awaiting, so a window of 1,000 used to
    // run as one block (up to 22 s with a cold page cache on nov21r).
    if(report.checked)await yieldToForeground();
    const step=this.nextSources(cursor,SCAN_SLICE,scope),candidates=step.sources;report.checked+=step.checked;
    if(step.end){
     if(cursor&&!wrapped&&options.wrap!==false){cursor='';wrapped=true;continue;}
     cursor='';report.passEnded=true;break;
    }
    for(const source of candidates){
    if(owner.signal.aborted){report.stoppedEarly=true;break;}
    const before=cursor;
    cursor=source.sourceId;
    const prior=this.store.sourceState(source.sourceId);
    if(prior?.status==='complete'&&prior.revision===source.revision)continue;
    const resume=prior?.status==='partial'&&prior.revision===source.revision?prior.progress:undefined;
    report.sources++;
    try{
     const next=await this.indexSource(source,report,owner.signal,resume);
     owner.signal.throwIfAborted();
     const current=this.memory.sourceVersions([source.sourceId]).get(source.sourceId);
     if(current!==source.revision)throw Error('Source changed or was withdrawn during indexing.');
     if(next){
      // Budget reached: checkpoint, and end the run so the next one resumes here.
      this.store.finishSource(source.sourceId,source.revision,'partial',next);
      report.partial++;cursor=before;break;
     }
     this.store.finishSource(source.sourceId,source.revision,'complete');
    }
    catch(error){
     if(owner.signal.aborted){report.stoppedEarly=true;break;}
     this.store.finishSource(source.sourceId,source.revision,'failed');
     report.failed++;report.errors.push(source.sourceId+': '+(error instanceof Error?error.message:String(error)));
     if([429,503,504].includes(Number((error as {statusCode?:number})?.statusCode))){report.stoppedEarly=true;break;}
    }
    if(report.sources>=count)break;
    await yieldToForeground();
    }
    if(report.stoppedEarly||report.partial)break;
    if(report.sources<count)cursor=step.cursor;
   }
   this.store.setSetting(cursorKey,cursor);
   return report;
  }finally{parent?.removeEventListener('abort',abort);if(this.running===owner)this.running=null;}
 }

 /** Indexes at most one bounded budget of units (passages or media windows) per
  * source, starting from `resume`. Returns where to continue, or null when the
  * whole source is covered. Longer sources are completed across runs, never cut. */
 private async indexOriginal(base:{sourceId:string;sourceRevision:string;objectIds:string[]},originalId:string,report:IndexRunReport,signal:AbortSignal,resume?:SourceProgress):Promise<SourceProgress|null>{
  const source={sourceId:base.sourceId};
  const budget=EMBEDDING_LIMITS.unitsPerSourceRun;
  const original=this.memory.original(originalId);
   if(!original)throw Error('Original is trashed or unavailable.');
   const contentSha256=sha256(original.bytes),pipeline=embeddingPipelineFor(original.mimeType,original.name);
   const target={...base,targetKind:'original' as const,targetId:source.sourceId+':original:'+originalId};
   const named={originalId:originalId,name:original.name};
   if(original.bytes.byteLength>EMBEDDING_LIMITS.maxMediaBytes||pipeline==='unsupported'){
    this.store.upsert({...target,modality:'text',locator:{...named,mimeType:original.mimeType},contentSha256},null,'skipped',pipeline==='unsupported'?'Format '+original.mimeType+' has no embedding pipeline.':'Original exceeds 32 MiB.');
    report.skipped++;return null;
   }
   if(pipeline==='text'||pipeline==='pdf'){
    const text=pipeline==='pdf'?await pdfText(original.bytes):new TextDecoder().decode(original.bytes);
    const chunks=chunkText(text),from=resume?.phase==='text'?resume.next:0;
    if(!chunks.length){this.store.upsert({...target,modality:'text',locator:{name:original.name},contentSha256},null,'skipped','No extractable text.');report.skipped++;return null;}
    await this.writeMany(chunks.slice(from,from+budget.text).map(chunk=>[{...target,targetId:target.targetId+'#text'+chunk.index,modality:'text',locator:{name:original.name,chunkIndex:chunk.index,start:chunk.start,end:chunk.end},contentSha256:sha256(chunk.text)},{modality:'text',role:'document',text:chunk.text,title:original.name}]),report,signal);
    return from+budget.text<chunks.length?{phase:'text',next:from+budget.text}:null;
   }
   if(pipeline==='image'){
    const image=await normalizeImage(original.bytes,original.mimeType,signal);
    await this.write({...target,modality:'image',locator:{...named,mimeType:original.mimeType},contentSha256},{modality:'image',image:image.bytes,mimeType:image.mimeType},report,signal);return null;
   }
   if(pipeline==='audio'||pipeline==='video'){
    if(!resume||resume.phase==='audio'){
     let taken=0,last:{index:number;full:boolean}|null=null;
     try{
      for await(const window of audioWindows(original.bytes,signal,resume?.next||0)){
       await this.write({...target,targetId:target.targetId+'#audio'+window.index,modality:'audio',locator:{...named,startSeconds:window.startSeconds,endSeconds:window.endSeconds},contentSha256},{modality:'audio',samples:window.samples},report,signal);
       last={index:window.index,full:window.endSeconds-window.startSeconds>=EMBEDDING_LIMITS.audioWindowSeconds-0.01};
       if(++taken>=budget.audio)break;
      }
     }catch(error){
      // A video without an audio track still indexes its frames.
      if(pipeline==='audio'||signal.aborted)throw error;
      last=null;
     }
     if(last?.full&&taken>=budget.audio)return {phase:'audio',next:last.index+1};
    }
    if(pipeline==='video'){
     const from=resume?.phase==='video'?resume.next:0;
     let taken=0,last:{index:number;full:boolean}|null=null;
     for await(const window of videoWindows(original.bytes,signal,from)){
      await this.write({...target,targetId:target.targetId+'#video'+window.index,modality:'video',locator:{...named,startSeconds:window.startSeconds,endSeconds:window.endSeconds},contentSha256},{modality:'video',frames:window.frames,durationSeconds:window.endSeconds-window.startSeconds},report,signal);
      last={index:window.index,full:window.frames.length>=EMBEDDING_LIMITS.videoWindowFrames};
      if(++taken>=budget.video)break;
     }
     if(last?.full&&taken>=budget.video)return {phase:'video',next:last.index+1};
    }
    return null;
   }
  return null;
 }
 private async indexSource(source:{sourceId:string;title:string;objectIds:string[];originalId?:string;originalIds?:string[];revision:string},report:IndexRunReport,signal:AbortSignal,resume?:SourceProgress):Promise<SourceProgress|null>{
  const base={sourceId:source.sourceId,sourceRevision:source.revision,objectIds:source.objectIds};
  const budget=EMBEDDING_LIMITS.unitsPerSourceRun;
  // A record may attach several originals; each is indexed in turn, one per run,
  // and the resume point names which one.
  const originals=source.originalIds?.length?source.originalIds:source.originalId?[source.originalId]:[];
  if(originals.length){
   const at=Math.min(resume?.original??0,originals.length-1);
   // {phase:'text',next:0} marks the start of the next original, not a text resume.
   const fresh=!resume||(resume.phase==='text'&&resume.next===0);
   const progress=await this.indexOriginal(base,originals[at],report,signal,fresh?undefined:resume);
   if(progress)return {...progress,original:at};
   return at+1<originals.length?{phase:'text',next:0,original:at+1}:null;
  }
  const objectId=source.objectIds[0];
  const from=resume?.phase==='text'?resume.next:0;
  const page=objectId?this.memory.sourceText(source.sourceId,objectId,{from,max:budget.text}):{chunks:[],next:0,hasMore:false};
  if(!page.chunks.length&&!page.hasMore&&from===0){this.store.upsert({...base,targetKind:'chunk',targetId:source.sourceId+'#none',modality:'text',locator:{},contentSha256:'empty'},null,'skipped',objectId?'Source has no readable text.':'Source is not linked to a canonical record yet.');report.skipped++;return null;}
  await this.writeMany(page.chunks.map(chunk=>[{...base,targetKind:'chunk',targetId:chunk.chunkId,modality:'text',locator:{chunkIndex:chunk.chunkIndex,...chunk.locator},contentSha256:sha256(chunk.text)},{modality:'text',role:'document',text:chunk.text,title:chunk.title||source.title}]),report,signal);
  return page.hasMore?{phase:'text',next:page.next}:null;
 }

 /** Removes vectors and checkpoints of sources that are no longer eligible, in
  * bounded stable-ID pages that continue on the next run. Returns sources removed. */
 sweep(limit:number){
  const key='sweepCursor:'+this.store.spaceId;
  const ids=this.store.indexedSourceIds(this.store.setting(key)||'',limit);
  const active=this.memory.activeSourceIds(ids);
  let removed=0;
  for(const id of ids)if(!active.has(id)){this.store.removeSource(id);removed++;}
  this.store.setSetting(key,ids.length>=limit?ids[ids.length-1]:'');
  return removed;
 }

 /** Text passages: unchanged ones are reused as before; the rest go to the model six per call (one padded
  * pass; rows equal single-text vectors). Measured 21 Nov: 48 passages 3,483 ms one-per-call vs 3,155 ms. */
 private async writeMany(items:Array<[Parameters<EmbeddingIndexStore['upsert']>[0],EmbeddingInput]>,report:IndexRunReport,signal:AbortSignal){
  let pending:Array<[Parameters<EmbeddingIndexStore['upsert']>[0],EmbeddingInput]>=[];
  const flush=async()=>{
   if(!pending.length)return;
   const batch=pending;pending=[];
   const vectors=await this.provider.embed(batch.map(([,input])=>input),signal);
   signal.throwIfAborted();
   batch.forEach(([item],index)=>{this.store.upsert(item,vectors[index]);report.indexed++;});
  };
  for(const [item,input] of items){
   signal.throwIfAborted();
   if(this.store.has(item)){
    const vector=this.store.reuse(item);
    if(vector){this.store.upsert(item,vector);report.indexed++;continue;}
   }
   pending.push([item,input]);
   if(pending.length>=6)await flush();
  }
  await flush();
 }

 private async write(item:Parameters<EmbeddingIndexStore['upsert']>[0],input:EmbeddingInput,report:IndexRunReport,signal:AbortSignal){
  signal.throwIfAborted();
  if(this.store.has(item)){
   // An unchanged passage can be reused, but its current source revision must
   // still advance before the source checkpoint becomes visible.
   const vector=this.store.reuse(item);
   if(vector){this.store.upsert(item,vector);report.indexed++;return;}
  }
  const [vector]=await this.provider.embed([input],signal);
  signal.throwIfAborted();
  this.store.upsert(item,vector);report.indexed++;
 }

 /** Cross-modal search grouped by canonical record; withdrawn sources never return. */
 async search(input:EmbeddingInput,options:EmbeddingSearchOptions,signal?:AbortSignal):Promise<SearchResult[]>{
  if(!this.enabled)throw Object.assign(Error('The semantic index is off.'),{statusCode:409});
  const [query]=await this.provider.embed([input],signal,{priority:'interactive'});
  return this.searchInBackground(query,options,signal);
 }
 private async searchInBackground(query:Float32Array,options:EmbeddingSearchOptions,signal?:AbortSignal){
  const hits=await this.nearest?.(query,{...options,limit:options.limit*3},signal);
  signal?.throwIfAborted();
  if(!hits)return this.searchVector(query,options);
  const grouped=new Map<string,SearchResult>();
  for(let start=0;start<hits.length;start+=LEAD_SLICE){
   signal?.throwIfAborted();
   if(start)await new Promise<void>(resolve=>setImmediate(resolve));
   this.collectGrouped(hits.slice(start,start+LEAD_SLICE),grouped);
  }
  return this.orderGrouped(grouped,options.limit);
 }

 /** `similar`, with the vectors compared on the background reader. */
 async similarRecords(objectId:string,options:EmbeddingSearchOptions,signal?:AbortSignal):Promise<SearchResult[]>{
  const mean=this.meanVector(objectId,options);
  return mean?(await this.searchInBackground(mean,{...options,limit:options.limit+1},signal)).filter(result=>result.objectId!==objectId).slice(0,options.limit):[];
 }
 /** "Similar records": reuses the record's stored passage vectors (no model call),
  * so it works while the model is unloaded and never returns the seed record. */
 similar(objectId:string,options:EmbeddingSearchOptions):SearchResult[]{
  const mean=this.meanVector(objectId,options);
  return mean?this.searchVector(mean,{...options,limit:options.limit+1}).filter(result=>result.objectId!==objectId).slice(0,options.limit):[];
 }
 private meanVector(objectId:string,options:EmbeddingSearchOptions):Float32Array|null{
  if(!this.enabled)throw Object.assign(Error('The semantic index is off.'),{statusCode:409});
  const stored=this.store.objectVectors(objectId,16,options);
  const active=this.memory.activeSourceIds([...new Set(stored.filter(item=>!item.lead||!this.memory.eligibleRecordLead).map(item=>item.sourceId))]);
  const revisions=this.memory.sourceVersions([...active]);
  const current=stored.filter(item=>item.lead&&this.memory.eligibleRecordLead?
   this.currentRecordLead(objectId,item.sourceId,item.contentSha256):
   active.has(item.sourceId)&&revisions.get(item.sourceId)===item.sourceRevision);
  // A dataset's shared passage is not a substitute for an individual record's own lead.
  const leads=current.filter(item=>item.lead),vectors=(leads.length?leads:current).map(item=>item.vector);
  if(!vectors.length)return null;
  const mean=new Float32Array(vectors[0].length);
  for(const vector of vectors)for(let index=0;index<mean.length;index++)mean[index]+=vector[index]/vectors.length;
  return Math.hypot(...mean)<1e-8?null:mean;
 }

 private searchVector(query:Float32Array,options:EmbeddingSearchOptions):SearchResult[]{
  const grouped=new Map<string,SearchResult>();
  this.collectGrouped(this.store.search(query,{...options,limit:options.limit*3}),grouped);
  return this.orderGrouped(grouped,options.limit);
 }
 private currentRecordLead(objectId:string|undefined,sourceId:string,contentSha256:string|undefined):boolean{
  if(!objectId||!contentSha256||!this.memory.eligibleRecordLead)return false;
  return this.memory.eligibleRecordLead(objectId,sourceId)?.contentSha256===contentSha256;
 }
 private collectGrouped(hits:EmbeddingHit[],grouped:Map<string,SearchResult>){
  const active=this.memory.activeSourceIds([...new Set(hits.filter(hit=>hit.locator?.lead!==true||!this.memory.eligibleRecordLead).map(hit=>hit.sourceId))]);
  const revisions=this.memory.sourceVersions([...active]);
  for(const hit of hits){
   // A partially indexed source returns the passages indexed so far; coverage is reported in status.
   // A lead (title and summary) is valid for its record's current revision even before body passages are indexed.
   if(hit.locator?.lead===true){
    const current=this.memory.eligibleRecordLead?this.currentRecordLead(hit.objectIds[0],hit.sourceId,hit.contentSha256):
     active.has(hit.sourceId)&&hit.sourceRevision===revisions.get(hit.sourceId);
    if(!current)continue;
   }else{
    const state=this.store.sourceState(hit.sourceId);
    if(!active.has(hit.sourceId)||(state?.status!=='complete'&&state?.status!=='partial')||state.revision!==revisions.get(hit.sourceId)||hit.sourceRevision!==state.revision)continue;
   }
   const key=hit.objectIds[0]||'source:'+hit.sourceId;
   const current=grouped.get(key)||{objectId:hit.objectIds[0]||null,sourceId:hit.sourceId,score:hit.score,matches:[]};
   current.score=Math.max(current.score,hit.score);
   if(current.matches.length<3)current.matches.push({modality:hit.modality,locator:hit.locator,score:hit.score});
   grouped.set(key,current);
  }
 }
 private orderGrouped(grouped:Map<string,SearchResult>,limit:number){
  return [...grouped.values()].sort((left,right)=>right.score-left.score).slice(0,limit);
 }
}
