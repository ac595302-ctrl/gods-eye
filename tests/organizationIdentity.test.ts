import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import type {ResearchEngine,ResearchEngineStatus} from '../src/shared/externalResearch';

// F-461: two analyses that name one company give one record with both sources and links. A name alone never joins two
// records: a namesake, a product, a name in a scope of its own and a pair a person kept apart stay separate; earlier splits
// join by a reversible merge. Synthetic articles; a mock engine; no provider or model calls.
const root=await mkdtemp(path.join(os.tmpdir(),'gods-eye-organization-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {summarizeReader}=await import('../src/features/article-reader/server/readerSummary');
const {repairSplitOrganizations}=await import('../src/platform/memory/server/identity/organizationIdentity');
const memory=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
const db=(memory as any).db;
type Entity={name:string;type:'person'|'organization'|'product'|'location';quote:string};
const status={id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna',efforts:['low']}]} as unknown as ResearchEngineStatus;
const engineFor=(entities:Entity[])=>({id:'codex',status:async()=>status,dispose:async()=>{},run:async()=>JSON.stringify({strategicImpact:['Synthetic impact; inference.'],entityRadar:[],chronology:[],
 threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed.',secondaryRisks:[],mitigation:'Verify.'},
 knowledge:{synopsis:'Synthetic synopsis.',entities:entities.map((entity,index)=>({localRef:'e'+index,name:entity.name,type:entity.type,role:'Named in the article',evidenceRefs:['q'+index]})),events:[],connections:[],
  evidence:entities.map((entity,index)=>({localRef:'q'+index,quote:entity.quote,sourceField:'body',supports:['e'+index]}))}})}) as unknown as ResearchEngine;
let n=0;
/** One article through admission and Reader analysis. Each sentence is the quote of the names it holds. */
async function analyse(title:string,sentences:string[],names:Array<[string,Entity['type']]>,publisher='Synthetic Fixture News'){
 const url=`https://example.com/organization/${++n}`,content=[...sentences,'The statement described the schedule, the participants and the next public briefing in detail.'.repeat(4)].join(' ');
 const observed=memory.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-organization',url,title,summary:title,content,publisher,topic:'TECHNOLOGY'});
 memory.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic identity qualification.'});
 memory.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Exercise the real admission path.'});
 const again=async()=>{
  const source=memory.readerAnalysisSources({projectionId:observed.projection.id})[0];
  const input={model:'gpt-6-luna',effort:'low',title:source.title,url,publisher,content};
  const summary=await summarizeReader(input,engineFor(names.map(([name,type])=>({name,type,quote:sentences.find(sentence=>sentence.includes(name))!}))),status,new AbortController().signal,{background:true});
  memory.projectReaderEntities(source,input as any,summary);
  return source;
 };
 return {source:await again(),again};
}
const records=(label:string,kind='organization')=>db.prepare("SELECT id,canonical_key FROM intel_world_memory_objects WHERE kind='entity' AND display_label=? AND subtype=? AND deleted_at IS NULL ORDER BY created_at").all(label,kind)as Array<{id:string}>;
const mention=(articleId:string,id:string)=>db.prepare("SELECT evidence_json,metadata_json FROM intel_world_memory_relations WHERE source_object_id=? AND target_object_id=? AND relation_type='mentions' AND deleted_at IS NULL").get(articleId,id)as{evidence_json:string;metadata_json:string}|undefined;
const sourcesOf=(id:string)=>Number(db.prepare('SELECT COUNT(DISTINCT source_id) n FROM intel_world_memory_object_sources WHERE object_id=?').get(id).n);
try{
 // 1. Two publications about one release: one record for each company, with both sources, both links and their own spans.
 const lab=['Halden Labs released the Meridian 6 model on Tuesday, chief executive Oda Ferrant said.','Rival Tessera AI said Halden Labs had copied its safety test.','Oda Ferrant spoke in Oslo.'];
 const names:Array<[string,Entity['type']]>=[['Halden Labs','organization'],['Tessera AI','organization'],['Meridian 6','product'],['Oda Ferrant','person'],['Oslo','location']];
 const one=await analyse('Halden Labs releases Meridian 6',lab,names,'First Fixture Daily');
 const two=await analyse('Meridian 6 arrives as rivals object',['Halden Labs, led by Oda Ferrant, opened Meridian 6 to customers.','Tessera AI and Halden Labs both use the same safety test for Meridian 6.'],[['Halden Labs','organization'],['Tessera AI','organization'],['Meridian 6','product'],['Oda Ferrant','person']],'Second Fixture Post');
 for(const label of ['Halden Labs','Tessera AI']){
  const found=records(label);assert.equal(found.length,1,`${label}: two analyses, one record`);
  const [left,right]=[mention(one.source.articleObjectId,found[0].id),mention(two.source.articleObjectId,found[0].id)];
  assert.ok(left&&right,'both articles link to it');assert.equal(sourcesOf(found[0].id),2,'both sources are on it');
  assert.ok(JSON.parse(right.evidence_json)[0].text.includes(label)&&Number.isInteger(JSON.parse(right.evidence_json)[0].start),'the second mention keeps its words and place');
  const why=JSON.parse(right.metadata_json);assert.equal(why.identityBasis,'same_name_shared_context');assert.ok(why.identitySupport.length>=2,'the link says which shared names support it');
  assert.equal(JSON.parse(left.metadata_json).identityBasis,undefined);
 }
 const lab1=records('Halden Labs')[0].id;
 assert.equal((memory.listWorldMemoryObjects({query:'Halden Labs',limit:50,policyProfile:'operator-catalog'} as any).objects as any[]).filter(object=>object.kind==='entity'&&object.subtype==='organization').length,1,'search and the Library read one record');
 const nodes=(memory.getWorldMemoryGraph({query:'Halden Labs',limit:100,policyProfile:'operator-catalog'} as any).nodes as any[]).filter(node=>node.label==='Halden Labs'&&node.subtype!=='product');
 assert.equal(nodes.length,1,'the Neural Map draws one node');

 // 2. Same name, other company: nothing around the name agrees. Both stay, and Possible duplicates shows the pair.
 const computer=await analyse('Applewood opens a chip plant',['Applewood opened a chip plant for its Orchard Phone in March, chief executive Lena Marsh said.','Suppliers Kestrel Castings and Applewood signed for ten years.'],[['Applewood','organization'],['Orchard Phone','product'],['Lena Marsh','person'],['Kestrel Castings','organization']]);
 const music=await analyse('Applewood reissues a jazz catalogue',['Applewood reissued forty jazz records by the Tomas Reyes Quartet.','Singer Ines Duarte left Applewood for Blue Lantern Records.'],[['Applewood','organization'],['Tomas Reyes Quartet','organization'],['Ines Duarte','person'],['Blue Lantern Records','organization']]);
 const both=records('Applewood');assert.equal(both.length,2,'a namesake stays a record of its own');
 assert.ok(!mention(music.source.articleObjectId,both[0].id)&&mention(computer.source.articleObjectId,both[0].id));
 const pairs=()=>(memory.getWorldMemoryObjectIdentityCandidates(100) as any[]).filter(item=>item.leftLabel==='Applewood');
 assert.equal(pairs().length,1,'the doubtful pair is in Possible duplicates');
 // A third article about the phone company finds its own company, not the record company.
 const phone=await analyse('Orchard Phone sales rise',['Applewood sold more of the Orchard Phone in June, Lena Marsh told investors.'],[['Applewood','organization'],['Orchard Phone','product'],['Lena Marsh','person']]);
 assert.ok(mention(phone.source.articleObjectId,both[0].id));assert.equal(records('Applewood').length,2);

 // 3. Names that stand everywhere say nothing: a head of state and a minister beside two firms with one name.
 for(let i=0;i<12;i++)await analyse('Cabinet notice '+i,[`President Alba Renn and minister Juno Falk answered question ${i} in parliament.`],[['Alba Renn','person'],['Juno Falk','person']]);
 await analyse('Delphine airline adds routes',['President Alba Renn and minister Juno Falk praised Delphine for new routes.'],[['Delphine','organization'],['Alba Renn','person'],['Juno Falk','person']]);
 await analyse('Delphine taps recalled',['President Alba Renn and minister Juno Falk asked Delphine to recall its taps.'],[['Delphine','organization'],['Alba Renn','person'],['Juno Falk','person']]);
 assert.equal(records('Delphine').length,2,'two shared names that stand in every article do not identify a company');

 // 4. A product, a similar name and one shared name are not enough.
 await analyse('Tessera AI ships a tool',['Halden Labs, the tool from Tessera AI for Meridian 6, has the name of a company.'],[['Halden Labs','product'],['Tessera AI','organization'],['Meridian 6','product']]);
 assert.equal(records('Halden Labs').length,1);assert.equal(records('Halden Labs','product').length,1,'a product stays a product');
 await analyse('Halden Laboratory opens',['Halden Laboratory tests Meridian 6 with Oda Ferrant and Tessera AI.'],[['Halden Laboratory','organization'],['Meridian 6','product'],['Oda Ferrant','person'],['Tessera AI','organization']]);
 assert.equal(records('Halden Laboratory').length,1,'a similar name is another record');

 // 5. A split from before this rule: found, joined with its reason, undone, and then left apart.
 const split=(suffix:string,sourceId:string,articleId:string,text:string)=>{
  memory.commitWorldMemoryPromotionBatch({idempotencyKey:'fixture-split:'+suffix,producerId:'reader-entity-project',originSourceId:sourceId,objects:[{clientRef:'e',object:{canonicalKey:'reader-mention:'+suffix,kind:'entity',subtype:'organization',displayLabel:'Halden Labs',sensitivity:'public',epistemicClass:'model_inference'}}],
   relations:[{clientRef:'m',sourceRef:articleId,targetRef:'e',relation:{relationType:'mentions',description:'Fixture mention.',evidence:[{text,start:0,end:text.length}],metadata:{basis:'source_supported_model_mention'}}}]} as any,{clientSubmission:false});
  return db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key=?').get('reader-mention:'+suffix).id as string;};
 const extra=await analyse('Meridian 6 price cut',['Oda Ferrant cut the price of Meridian 6 by half at a partner event.'],[['Meridian 6','product'],['Oda Ferrant','person']]);
 const old=split('earlier',extra.source.sourceId,extra.source.articleObjectId,'Halden Labs and Oda Ferrant cut the price of Meridian 6 by half.');
 assert.equal(records('Halden Labs').length,2);
 const run=await repairSplitOrganizations(db,input=>memory.mergeWorldMemoryObjects(input),{pauseMs:0});
 assert.equal(run.merged,1);assert.equal(run.complete,true);assert.deepEqual(records('Halden Labs').map(row=>row.id),[lab1],'the later record joined the first one');
 assert.equal(memory.getWorldMemoryObject(old)?.id,lab1,'the old ID opens the one record');
 assert.equal(sourcesOf(lab1),3);assert.ok(mention(extra.source.articleObjectId,lab1));
 const audit=db.prepare('SELECT id,actor,reason FROM intel_world_memory_object_merges WHERE secondary_object_id=?').get(old);
 assert.equal(audit.actor,'system:organization-identity');assert.match(audit.reason,/Same organization name; both publications name .*(Oda Ferrant|Meridian 6)/);
 assert.equal((await repairSplitOrganizations(db,input=>memory.mergeWorldMemoryObjects(input),{pauseMs:0,after:run.cursor})).looked,0,'a finished pass has nothing left');
 memory.reverseWorldMemoryMerge(audit.id,{reason:'Fixture: they are two companies.'});
 assert.equal(records('Halden Labs').length,2,'Undo gives both records back');
 assert.equal((await repairSplitOrganizations(db,input=>memory.mergeWorldMemoryObjects(input),{pauseMs:0})).merged,0,'and a person\'s decision is not undone by the repair');
 // The name now means two records that a person kept apart: a new mention of both cannot choose.
 const third=await analyse('Meridian 6 reaches schools',['Halden Labs and Oda Ferrant gave Meridian 6 to schools with Tessera AI.'],[['Halden Labs','organization'],['Oda Ferrant','person'],['Meridian 6','product'],['Tessera AI','organization']]);
 assert.equal(records('Halden Labs').length,3);assert.ok(!mention(third.source.articleObjectId,lab1)&&!mention(third.source.articleObjectId,old));

 // 6. After a merge, a later analysis of the same article adds to the merged record; it is not dropped.
 const own=records('Halden Labs').at(-1)!.id;
 memory.mergeWorldMemoryObjects({primaryObjectId:lab1,secondaryObjectId:own,actor:'operator',reason:'Fixture: same company.'});
 await third.again();
 assert.equal(records('Halden Labs').length,2);assert.ok(mention(third.source.articleObjectId,lab1));
 console.log(`organizationIdentity ok: one record from two analyses, namesakes, products and everywhere-names apart, repair ${run.longestMs.toFixed(1)} ms longest step, undo and kept decisions.`);
}finally{memory.close();await rm(root,{recursive:true,force:true});}
