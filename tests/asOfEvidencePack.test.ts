import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {evidencePackSourceId} from '../src/platform/memory/server/evidence/asOfEvidencePack';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-asof-pack-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const dbPath=path.join(root,'workspace.sqlite');let store=new IntelRuntimeStore(dbPath);
// Synthetic fixture. Ledger times are set directly (test-only) so each case sits exactly
// before or after the cutoff; product code never writes these columns this way.
const db=()=>(store as any).db;
const at=(day:string)=>`2026-${day}T12:00:00.000Z`;
// contentChangedAt moves with them: the fixture's last content change is its updated time.
const setSourceTimes=(id:string,created:string,updated=created)=>db().prepare("UPDATE intel_world_memory_sources SET created_at=?,updated_at=?,metadata_json=json_set(metadata_json,'$.contentChangedAt',?) WHERE id=?").run(created,updated,updated,id);
const bind=(objectId:string,sourceId:string,when:string)=>db().prepare("INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,confidence,extraction_method,provenance_json,created_at,updated_at) VALUES(?,?,'mentioned_in',0.5,'fixture','{}',?,?)").run(objectId,sourceId,when,when);
const plain=(id:string,title:string,metadata:Record<string,unknown>={})=>store.ingestWorldMemoryPacket({id,sourceApp:'global-feed',sourceKind:'article',scopeKey:'fixture',title,text:`${title}. Synthetic fixture text.`,sensitivity:'internal',metadata} as any);
try{
 const capture=(featureId:string,id:string,content:Record<string,unknown>,timestamp:number,sensitivity?:string)=>{
  const plan=planAppMemoryWrite(featureId,{id,type:'fixture_profile',timestamp,content},{memory:{titleFields:['content.title'],...(sensitivity?{sensitivity:sensitivity as any}:{})}});
  if(plan.mode!=='retained')throw Error('not retained');
  return {...(store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any),sourceId:plan.packet.id!};
 };
 // Subject: a confirmed record, known from 1 January.
 const subject=capture('files','company-x',{title:'Company X profile'},1,'sensitive');
 const S=subject.objectId as string;assert.ok(S);
 setSourceTimes(subject.sourceId,at('01-01'));
 db().prepare('UPDATE intel_world_memory_payloads SET created_at=? WHERE source_id=?').run(at('01-01'),subject.sourceId);
 db().prepare('UPDATE intel_world_memory_object_sources SET created_at=? WHERE source_id=?').run(at('01-01'),subject.sourceId);

 plain('wm_fx_report','Report on Company X',{publishedAt:at('01-05')});setSourceTimes('wm_fx_report',at('01-05'));bind(S,'wm_fx_report',at('01-05'));
 // Scheduled for March, announced 10 January: known at the cutoff, so eligible.
 plain('wm_fx_scheduled','Company X results date announced',{publishedAt:at('01-10'),eventTime:at('03-01')});setSourceTimes('wm_fx_scheduled',at('01-10'));bind(S,'wm_fx_scheduled',at('01-10'));
 // Dated 3 January but first received 10 February: backdated, not eligible.
 plain('wm_fx_backdated','Earlier report found later',{publishedAt:at('01-03')});setSourceTimes('wm_fx_backdated',at('02-10'));bind(S,'wm_fx_backdated',at('02-10'));
 // Received 7 January, linked to Company X only on 15 February (later identity work).
 plain('wm_fx_late_link','Unattributed note',{publishedAt:at('01-07')});setSourceTimes('wm_fx_late_link',at('01-07'));bind(S,'wm_fx_late_link',at('02-15'));
 // App data revised after the cutoff: the pack holds the revision known at the cutoff.
 const revA=capture('world-computed-layers','computed-layer:fx',{title:'Company X sites',points:[1]},10);
 const revB=capture('world-computed-layers','computed-layer:fx',{title:'Company X sites',points:[1,2]},20);
 assert.equal(revA.sourceId,revB.sourceId,'one source, two revisions');
 const payloads=db().prepare("SELECT namespace FROM intel_world_memory_payloads WHERE source_id=? ORDER BY created_at,rowid").all(revA.sourceId) as {namespace:string}[];
 assert.equal(payloads.length,2,'both revisions retained');
 db().prepare('UPDATE intel_world_memory_payloads SET created_at=? WHERE source_id=? AND namespace=?').run(at('01-08'),revA.sourceId,payloads[0].namespace);
 db().prepare('UPDATE intel_world_memory_payloads SET created_at=? WHERE source_id=? AND namespace=?').run(at('02-20'),revA.sourceId,payloads[1].namespace);
 setSourceTimes(revA.sourceId,at('01-08'),at('02-20'));bind(S,revA.sourceId,at('01-08'));
 // Withdrawn before the freeze.
 plain('wm_fx_withdrawn','Retracted item');setSourceTimes('wm_fx_withdrawn',at('01-06'));bind(S,'wm_fx_withdrawn',at('01-06'));
 store.deleteWorldMemorySource('wm_fx_withdrawn',{reason:'client_source_removed'});

 assert.throws(()=>store.freezeEvidencePack({subjectIds:[S],cutoff:'2999-01-01T00:00:00Z'}),/future/);
 assert.throws(()=>store.freezeEvidencePack({subjectIds:[],cutoff:at('02-01')}),/subject/);
 assert.throws(()=>store.freezeEvidencePack({subjectIds:[S],cutoff:'not a date'}),/cutoff/);

 const first=store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Will Company X report on schedule?'});
 assert.equal(first.created,true);
 const pack=first.pack;
 const memberIds=pack.members.map(member=>member.sourceId).sort();
 assert.deepEqual(memberIds,[revA.sourceId,subject.sourceId,'wm_fx_report','wm_fx_scheduled'].sort(),'exactly what was known and linked at the cutoff');
 const reasons=Object.fromEntries(pack.exclusions.map(item=>[item.sourceId,item.reason]));
 assert.deepEqual(reasons,{wm_fx_backdated:'learned-after-cutoff',wm_fx_late_link:'bound-after-cutoff',wm_fx_withdrawn:'withdrawn'});
 const scheduled=pack.members.find(member=>member.sourceId==='wm_fx_scheduled')!;
 assert.equal(scheduled.reportedTimes.eventTime,at('03-01'),'a future event time is carried, not used to exclude');
 const layer=pack.members.find(member=>member.sourceId===revA.sourceId)!;
 assert.equal(layer.revision.payloadNamespace,payloads[0].namespace,'the revision held at the cutoff, not the later one');
 assert.equal(layer.knownAt,at('01-08'));
 assert.ok(pack.members.every(member=>!('text' in member)&&!('content' in member)),'members are references, not copied content');

 const packSource=store.getWorldMemorySourceById(evidencePackSourceId(pack.packId))!;
 assert.equal(packSource.sensitivity,'sensitive','the pack inherits its subject’s policy floor');

 const again=store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Will Company X report on schedule?'});
 assert.equal(again.created,false);assert.equal(again.pack.packId,pack.packId,'the same inputs give the same pack');

 // Later enrichment arrives now (after the cutoff). A new freeze sees it; the old pack does not change.
 plain('wm_fx_enrichment','Later analysis of Company X');bind(S,'wm_fx_enrichment',new Date().toISOString());
 const later=store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Will Company X report on schedule?'});
 assert.notEqual(later.pack.packId,pack.packId,'new knowledge makes a new pack');
 assert.equal(later.pack.exclusions.find(item=>item.sourceId==='wm_fx_enrichment')?.reason,'learned-after-cutoff');
 const reread=store.readEvidencePack(pack.packId)!;
 assert.equal(reread.status,'available');
 if(reread.status==='available'){
  assert.deepEqual(reread.pack.members.map(member=>member.sourceId).sort(),memberIds,'old pack membership is unchanged');
  assert.ok(reread.members.every(member=>member.access==='available'));
 }

 // Sources outside the pack neither constrain nor withdraw it.
 store.deleteWorldMemorySource('wm_fx_late_link',{reason:'client_source_removed'});
 assert.equal(store.readEvidencePack(pack.packId)?.status,'available','withdrawing a non-member leaves the pack');
 // Revocation governs: withdrawing a member withdraws the pack (after restart too)...
 store.deleteWorldMemorySource('wm_fx_report',{reason:'client_source_removed'});
 store.close();store=new IntelRuntimeStore(dbPath);
 assert.equal(store.readEvidencePack(pack.packId)?.status,'withdrawn','a pack is unavailable while any member is withdrawn');
 const meanwhile=store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Will Company X report on schedule?'}).pack;
 assert.notEqual(meanwhile.packId,pack.packId,'a freeze now cannot stand in for the withdrawn pack');
 assert.equal(meanwhile.exclusions.find(item=>item.sourceId==='wm_fx_report')?.reason,'withdrawn');
 // ...and restoring the member restores the same pack with unchanged membership.
 store.restoreWorldMemorySource('wm_fx_report');
 const restored=store.readEvidencePack(pack.packId)!;
 assert.equal(restored.status,'available');
 if(restored.status==='available'){
  assert.deepEqual(restored.pack.members.map(member=>member.sourceId).sort(),memberIds,'membership unchanged');
  assert.ok(restored.members.every(member=>member.access==='available'));
  assert.equal(restored.pack.packHash,pack.packHash);
 }
 assert.equal(store.readEvidencePack('evidence-pack:missing'),null);

 // A declared evidence window: revisions learned before knownSince are counted, never listed or silently dropped.
 const windowed=store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Will Company X report on schedule?',knownSince:at('01-06')}).pack;
 // Withdrawal and restore are lifecycle changes, not content revisions: the restored
 // report is still eligible at the earlier cutoff, not 'revision-at-cutoff-not-retained'.
 const afterRestore=store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Will Company X report on schedule?'}).pack;
 assert.ok(afterRestore.members.some(member=>member.sourceId==='wm_fx_report'),'a restored, unchanged source stays a member');
 assert.equal(afterRestore.exclusions.some(item=>item.sourceId==='wm_fx_report'),false);
 // An older source with no marker: withdraw/restore moves updated_at, but its text
 // chunks keep their write time, so it also stays eligible.
 plain('wm_fx_legacy','Older receipt without a marker');setSourceTimes('wm_fx_legacy',at('01-09'));bind(S,'wm_fx_legacy',at('01-09'));
 db().prepare("UPDATE intel_world_memory_sources SET metadata_json=json_remove(metadata_json,'$.contentChangedAt') WHERE id='wm_fx_legacy'").run();
 db().prepare("UPDATE intel_world_memory_chunks SET created_at=? WHERE source_id='wm_fx_legacy'").run(at('01-09'));
 store.deleteWorldMemorySource('wm_fx_legacy',{reason:'client_source_removed'});store.restoreWorldMemorySource('wm_fx_legacy');
 const legacy=store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Legacy check'}).pack;
 assert.ok(legacy.members.some(member=>member.sourceId==='wm_fx_legacy'),'an unmarked restored source stays a member by its chunk time');
 // ...while an unmarked source whose content was rewritten after the cutoff still fails closed.
 db().prepare("UPDATE intel_world_memory_chunks SET created_at=? WHERE source_id='wm_fx_legacy'").run(at('02-15'));
 assert.equal(store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),question:'Legacy rewrite'}).pack.exclusions.find(item=>item.sourceId==='wm_fx_legacy')?.reason,'revision-at-cutoff-not-retained');
 assert.deepEqual(windowed.window,{knownSince:at('01-06'),outsideCount:2},'the subject profile (1 January) and the report (5 January) are outside');
 assert.deepEqual(windowed.members.map(member=>member.sourceId).sort(),[revA.sourceId,'wm_fx_scheduled'].sort());
 assert.notEqual(windowed.packHash,pack.packHash,'the window is part of the pack identity');
 const windowRead=store.readEvidencePack(windowed.packId)!;assert.equal(windowRead.status,'available','a windowed pack passes its integrity check');
 assert.equal(pack.window,undefined,'a pack without a window is unchanged');
 assert.throws(()=>store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),knownSince:at('02-02')}),/window must start before the cutoff/);
 // The member bound counts eligible members, so a window can bring a large subject under it.
 assert.throws(()=>store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),maxMembers:2}),/more than 2 eligible sources\. Choose a later evidence window/);
 assert.equal(store.freezeEvidencePack({subjectIds:[S],cutoff:at('02-01'),maxMembers:2,knownSince:at('01-06')}).pack.members.length,2);
 // Identity as of the cutoff: a merge made after the cutoff does not pull the merged
 // record's evidence into an earlier pack, though the merge copies the original link times.
 const person=(key:string,label:string)=>store.upsertWorldMemoryObject({canonicalKey:key,kind:'entity',subtype:'person',displayLabel:label,metadata:{fixture:true}} as any);
 // The 201st member constrains the whole pack, including after reopening.
 const bulk=person('fixture:large','Large membership').id;
 const ids=Array.from({length:201},(_,i)=>'wm_fx_bulk_'+String(i).padStart(3,'0'));
 db().transaction(()=>{
  for(const sourceId of ids){
   plain(sourceId,'Member '+sourceId);
   setSourceTimes(sourceId,at('01-05'));bind(bulk,sourceId,at('01-05'));
  }
  db().prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.modelProcessing','prohibited') WHERE id=?").run(ids[200]);
 })();
 const observed=store.parentSourcePolicies([...ids,'missing',ids[0]]);
 assert.deepEqual(observed.map(row=>row.sourceId),[...ids,'missing',ids[0]]);
 assert.equal(observed[201].live,false);
 assert.equal(store.parentSourcePolicies(Array(2000).fill(ids[0])).length,2000);
 assert.throws(()=>store.parentSourcePolicies(Array(2001).fill(ids[0])),/2,000/);
 const large=store.freezeEvidencePack({subjectIds:[bulk],cutoff:at('02-01')}).pack;
 assert.equal(large.members[200]?.sourceId,ids[200]);
 const largeOwner=store.getWorldMemorySourceById(evidencePackSourceId(large.packId))!;
 assert.equal((largeOwner.metadata.policyEnvelope as any).modelProcessing,'prohibited');
 assert.ok((largeOwner.metadata.parentRecords as any)[0].sources[200].version);
 const reopened=store.readEvidencePack(large.packId);
 assert.ok(reopened?.status==='available');
 assert.equal(reopened.members[200].modelProcessing,'prohibited');
 db().prepare("UPDATE intel_world_memory_sources SET metadata_json=json_remove(metadata_json,'$.policyEnvelope.modelProcessing') WHERE id=?").run(ids[200]);
 assert.throws(()=>store.freezeEvidencePack({subjectIds:[bulk],cutoff:at('02-01'),question:'No explicit permission'}),/permissions could not be verified/);
 const uncertain=store.readEvidencePack(large.packId);
 assert.ok(uncertain?.status==='available');
 assert.equal(uncertain.members[200].modelProcessing,'prohibited');
 const P1=person('fixture:p1','Dana Reyes').id,P2=person('fixture:p2','D. Reyes').id;
 plain('wm_fx_p1','Dana Reyes statement');setSourceTimes('wm_fx_p1',at('01-05'));bind(P1,'wm_fx_p1',at('01-05'));
 plain('wm_fx_p2','D. Reyes interview');setSourceTimes('wm_fx_p2',at('01-06'));bind(P2,'wm_fx_p2',at('01-06'));
 const merged=store.mergeWorldMemoryObjects({primaryObjectId:P1,secondaryObjectId:P2,reason:'Reviewed: same person.'});
 const early=store.freezeEvidencePack({subjectIds:[P1],cutoff:at('02-01'),question:'Merge check'}).pack;
 assert.deepEqual(early.members.map(member=>member.sourceId),['wm_fx_p1'],'before the merge, only the subject’s own evidence');
 assert.equal(early.exclusions.find(item=>item.sourceId==='wm_fx_p2')?.reason,'bound-after-cutoff','merged evidence is linked from the merge time');
 const nowCutoff=new Date(Date.now()+500).toISOString();await new Promise(resolve=>setTimeout(resolve,600));
 const afterMerge=store.freezeEvidencePack({subjectIds:[P1],cutoff:nowCutoff,question:'Merge check'}).pack;
 assert.deepEqual(afterMerge.members.map(member=>member.sourceId).sort(),['wm_fx_p1','wm_fx_p2'],'after the merge, both');
 assert.ok(Date.parse(afterMerge.members.find(member=>member.sourceId==='wm_fx_p2')!.boundAt)>Date.parse(at('02-01')),'its binding time is the merge time');
 store.reverseWorldMemoryMerge(merged.report.mergeId,{reason:'Reviewed: different people.'});
 const reversedCutoff=new Date(Date.now()+500).toISOString();await new Promise(resolve=>setTimeout(resolve,600));
 assert.deepEqual(store.freezeEvidencePack({subjectIds:[P1],cutoff:reversedCutoff,question:'Merge check'}).pack.members.map(member=>member.sourceId),['wm_fx_p1'],'a reversed merge no longer contributes');
 console.log('As-of pack: known-at not event time, backdated and late-linked sources excluded, scheduled event kept, revision at cutoff, references only, policy floor, idempotent freeze, later enrichment makes a new pack, member withdrawal withdraws and restore returns the same pack across restart; a non-member withdrawal does not. No provider/model calls.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
