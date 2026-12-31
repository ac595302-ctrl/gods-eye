import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {graphHandoffVerification,type GraphHandoffRequest} from '../src/shared/graphHandoff';
import {TRANSFER_BLOCK_TEXT} from '../src/features/neural-map/ui/graph-transfer/graphTransferModel';
import type {WorldMemoryObject,WorldMemoryRelation} from '../src/types/worldMemory';

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-transfer-evidence-'));
Object.assign(process.env,{
  GODS_EYE_DATA_DIR:dir,
  GODS_EYE_WORKSPACE_DB:path.join(dir,'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'memory'),
  GODS_EYE_WORLD_MEMORY_KEY:'disposable-transfer-evidence-fixture',
});
const {IntelRuntimeStore} = await import('../src/platform/memory/server/intelRuntimeStore');
const {resolveGraphHandoff} = await import('../src/platform/memory/server/graphHandoff');
const store = new IntelRuntimeStore(path.join(dir,'workspace.sqlite'));
const record = (object:WorldMemoryObject) => ({objectId:object.id,expectedRevision:object.revision});
const relationship = (relation:WorldMemoryRelation) => ({relationId:relation.id,expectedRevision:relation.revision,
  sourceObjectId:relation.sourceObjectId,targetObjectId:relation.targetObjectId,status:relation.status,
  direction:relation.direction,relationType:relation.relationType});
const selection = (objects:WorldMemoryObject[],relations:WorldMemoryRelation[]) => ({version:2,purpose:'display',stage:'prepare',
  scope:'investigative',origin:'neural-map',destination:'report-studio',consumer:'report',
  records:objects.map(record),relations:relations.map(relationship)} as GraphHandoffRequest);

try {
  const metadata = {sourceUrl:'https://example.invalid/fixture'};
  const event = store.upsertWorldMemoryObject({kind:'entity',subtype:'event',displayLabel:'Fixture mission Alpha',sensitivity:'internal',metadata});
  const person = store.upsertWorldMemoryObject({kind:'entity',subtype:'person',displayLabel:'Fixture participant Beta',sensitivity:'internal',metadata});
  const link = store.upsertWorldMemoryRelation({sourceObjectId:event.id,targetObjectId:person.id,relationType:'linked_to',label:'Participant',epistemicStatus:'asserted'});
  const initial = selection([event,person],[link]);
  const unavailable = resolveGraphHandoff(store,initial);
  assert.equal(unavailable.ok,false,'A URL attached to a record is insufficient evidence for a cross-app handoff.');
  if (unavailable.ok === false) assert.equal(unavailable.status,409);
  assert.match(TRANSFER_BLOCK_TEXT.stale,/may have changed.*lack retained source evidence.*current access/);
  assert.match(TRANSFER_BLOCK_TEXT.stale,/reviewing the scope/);

  const sourceText = 'Synthetic offline fixture: Fixture participant Beta participated in Fixture mission Alpha.';
  const retained = store.retainSourceCapture({schemaVersion:2,idempotencyKey:'fixture-source-intake',producerId:'legacy-client-bridge',
    originClass:'app_snapshot',requestedProjectionPolicy:'observations_only',packet:{id:'fixture-mission-source',
      title:'Fixture mission source text',sourceApp:'manual',sourceKind:'file_import',sensitivity:'internal',text:sourceText,
      policy:{allowedApplications:['manual','neural-map','report-studio'],retention:'indefinite',exportPolicy:'prohibited',modelProcessing:'prohibited'}}});
  assert.ok(retained.result);
  const source = retained.result.source;
  const promoted = store.commitWorldMemoryPromotionBatch({idempotencyKey:'fixture-source-admission',producerId:'entity-staging-review',
    originSourceId:source.id,objects:[event,person].map(object=>({clientRef:object.id,object:{id:object.id,kind:object.kind,
      subtype:object.subtype,displayLabel:object.displayLabel,sensitivity:'internal',epistemicClass:'asserted_claim',
      description:sourceText,metadata:{originSourceId:source.id}}})),relations:[{clientRef:'participant-link',sourceRef:event.id,
        targetRef:person.id,relation:{relationType:'linked_to',label:'Participant',epistemicStatus:'asserted',evidence:[{text:sourceText,sourceId:source.id}]}}]});
  const records = promoted.objects.map(item=>item.object);
  const relations = promoted.relations.map(item=>item.relation);
  assert.deepEqual(records.map(item=>item.id),[event.id,person.id],'Admission attaches evidence to the existing identities.');
  assert.deepEqual(relations.map(item=>item.id),[link.id]);
  const prepared = resolveGraphHandoff(store,selection(records,relations));
  assert.ok(prepared.ok);
  const pin = [{sourceId:source.id,version:source.contentHash}];
  assert.deepEqual(prepared.value.items.map(item=>[item.subtype,item.reviewStatus,item.epistemicClass,item.sourceIds]),
    [['event','unreviewed','asserted_claim',pin],['person','unreviewed','asserted_claim',pin]]);
  assert.deepEqual(prepared.value.relations.map(item=>[item.status,item.epistemicStatus,item.basis,item.sourceIds]),[['draft','asserted','source',pin]]);
  const verify = graphHandoffVerification(prepared.value);
  assert.ok(resolveGraphHandoff(store,verify).ok);
  assert.equal(resolveGraphHandoff(store,initial).ok,false,'The pre-admission revisions cannot be reused.');
  assert.equal(resolveGraphHandoff(store,{...selection(records,relations),scope:'factual-default'}).ok,false);
  store.deleteWorldMemorySource(source.id,{reason:'fixture withdrawal'});
  assert.equal(resolveGraphHandoff(store,verify).ok,false,'Source withdrawal retires the report handoff.');
  console.log('Graph transfer evidence admission preserves typed identities, source editions and review state.');
} finally {
  store.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
