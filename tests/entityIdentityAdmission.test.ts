import {findAnchoredEntity} from '../src/platform/memory/server/identity/entityIdentity';
import {findRecordByIdentifier} from '../src/platform/memory/server/hierarchy/admissionLinker';
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IntelRuntimeStore } from "../src/platform/memory/server/intelRuntimeStore";
const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "memory-identity-admission-"),
);
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, "world");
let store = new IntelRuntimeStore(path.join(root, "test.sqlite"));
const person = (key: string, label: string, qid?: string) =>
  store.upsertWorldMemoryObject({
    canonicalKey: key,
    kind: "entity",
    subtype: "person",
    displayLabel: label,
    identifiers: qid ? { wikidata: qid } : {},
    metadata: { fixture: true },
  });
try {
  const full = person("fixture:full", "Donald Trump", "Q22686");
  const short = person("fixture:short", "Trump", "Q22686");
  assert.equal(
    short.id,
    full.id,
    "a shared namespaced identity joins admission from different source keys",
  );
  assert.equal(
    short.displayLabel,
    "Donald Trump",
    "incoming short names cannot replace the canonical label",
  );
  assert.equal(
    short.reviewStatus,
    "unreviewed",
    "identity reuse does not verify the source claim",
  );
  const jr = person("fixture:jr", "Donald Trump Jr.", "Q3713655");
  assert.notEqual(jr.id, full.id);
  const sameName = person("fixture:namesake", "Donald Trump", "Q900000001");
  assert.notEqual(
    sameName.id,
    full.id,
    "equal names with different anchors stay separate",
  );
  assert.throws(
    () =>
      store.mergeWorldMemoryObjects({
        primaryObjectId: full.id,
        secondaryObjectId: sameName.id,
      }),
    /Conflicting wikidata/,
  );
  const bad = person("fixture:bad", "Donald Trump Jr.", "Q22686");
  assert.notEqual(
    bad.id,
    full.id,
    "a contradictory suffix prevents a supplied identifier from swallowing a family member",
  );
  const bare = person("fixture:bare", "Trump");
  assert.notEqual(
    bare.id,
    full.id,
    "bare surname is not global identity proof",
  );
  const modelId = store.upsertWorldMemoryObject({
    canonicalKey: "fixture:model-proposed",
    kind: "entity",
    subtype: "person",
    displayLabel: "A model-proposed person",
    identifiers: { wikidata: "Q22686" },
    metadata: { originClass: "model_extraction" },
  });
  assert.notEqual(
    modelId.id,
    full.id,
    "model-proposed IDs cannot establish their own merge authority",
  );
  assert.equal(modelId.identifiers.wikidata, undefined);
  store.upsertWorldMemoryObject({
    id: modelId.id, kind: "entity", subtype: "person", displayLabel: modelId.displayLabel, description: "An unrelated edit",
  });
  assert.equal(person("fixture:after-edit", "Donald J. Trump", "Q22686").id, full.id,
    "unrelated edits cannot make a new matching QID ambiguous");
  const unrelated = store.upsertWorldMemoryObject({
    kind: "entity", canonicalKey: "model:new", subtype: "organization", displayLabel: "Port Research",
    identifiers: { wikidata: "Q79991", internal: "reader-33" }, metadata: { originClass: "model_extraction" },
  });
  assert.deepEqual(unrelated.identifiers, { internal: "reader-33" });
  store.upsertWorldMemoryObject({ id: unrelated.id, kind: "entity", displayLabel: unrelated.displayLabel, identifiers: { lei: "ABCD1234567890ABCD12" } });
  const legal = store.upsertWorldMemoryObject({ kind:"entity", subtype:"organization", displayLabel:"Official registration", identifiers:{wikidata:"Q79991"} });
  assert.notEqual(legal.id, unrelated.id, "one verified scheme does not approve the other");
  assert.equal(store.upsertWorldMemoryObject({ kind:"entity", subtype:"organization", displayLabel:"A verified LEI", identifiers:{lei:"ABCD1234567890ABCD12"} }).id,unrelated.id);
  store.approveWorldMemoryEntityAlias(full.id, "President Donald J. Trump");
  store.approveWorldMemoryEntityAlias(full.id, "Trump");
  assert.notEqual(
    person("fixture:ambiguous-after-approval", "Trump").id,
    full.id,
    "searchable surnames alone never authorize person admission",
  );
  assert.equal(
    person("fixture:approved", "President Donald J. Trump").id,
    full.id,
  );
  assert.equal(
    store.listWorldMemoryObjects({
      query: "President Donald J. Trump",
      includeExactLabelMatches: true,
      limit: 1,
    }).exactMatches?.[0]?.id,
    full.id,
    "approved alias search reaches the canonical entity",
  );
  const scopedA=store.upsertWorldMemoryObject({id:"scoped-a",kind:"entity",subtype:"person",displayLabel:"Shared fixture name",projectId:"project-a"});
  const scopedB=store.upsertWorldMemoryObject({id:"scoped-b",kind:"entity",subtype:"person",displayLabel:"Shared fixture name",projectId:"project-b"});
  assert.notEqual(scopedA.id,scopedB.id,"equal names cannot collapse project boundaries without identity evidence");
  assert.equal(store.getWorldMemoryObject(scopedA.id)?.projectId,"project-a");
  assert.throws(()=>store.upsertWorldMemoryObject({...scopedA,subtype:"organization"}),/classifications differ/);
  const a = person("fixture:merge-a", "Alice Mercer"),
    b = person("fixture:merge-b", "A. Mercer");
  const event = store.upsertWorldMemoryObject({
    kind: "event",
    displayLabel: "Synthetic event",
  });
  const relation = store.upsertWorldMemoryRelation({
    sourceObjectId: b.id,
    targetObjectId: event.id,
    relationType: "participates_in",
    evidence: [{ text: "Synthetic retained event association." }],
  });
  const merge = store.mergeWorldMemoryObjects({
    primaryObjectId: a.id,
    secondaryObjectId: b.id,
  });
  const mergeId = (merge.report as { mergeId: string }).mergeId;
  assert.ok(mergeId);
  assert.equal(store.getWorldMemoryObject(b.id)?.id, a.id);
  store.close();
  store = new IntelRuntimeStore(path.join(root, "test.sqlite"));
  store.reverseWorldMemoryMerge(mergeId, {
    reason: "Fixture namesake correction",
  });
  assert.equal(
    store.getWorldMemoryObject(b.id)?.id,
    b.id,
    "correction restores the secondary identity after restart",
  );
  assert.equal(
    store.getWorldMemoryRelation(relation.id)?.sourceObjectId,
    b.id,
    "correction restores the original relationship endpoint",
  );
  assert.throws(
    () =>
      store.mergeWorldMemoryObjects({
        primaryObjectId: a.id,
        secondaryObjectId: b.id,
      }),
    /keep-separate/,
    "a corrected false merge cannot silently recur",
  );
  const c = person("fixture:merge-c", "C. Mercer");
  store.mergeWorldMemoryObjects({
    primaryObjectId: a.id,
    secondaryObjectId: c.id,
  });
  assert.throws(
    () =>
      store.mergeWorldMemoryObjects({
        primaryObjectId: c.id,
        secondaryObjectId: b.id,
      }),
    /keep-separate/,
    "negative decisions survive transitive redirects",
  );
  const x = person("fixture:x", "X Example"),
    y = person("fixture:y", "Y Example");
  const changed = store.mergeWorldMemoryObjects({
    primaryObjectId: x.id,
    secondaryObjectId: y.id,
  });
  person("fixture:x", "X Example updated");
  assert.throws(
    () =>
      store.reverseWorldMemoryMerge(
        (changed.report as { mergeId: string }).mergeId,
        { reason: "late correction" },
      ),
    /Evidence changed/,
    "late corrections cannot erase subsequent contributions",
  );
  const db=(store as unknown as {db:import('better-sqlite3').Database}).db;
  const newSource=(id:string)=>store.ingestWorldMemoryPacket({id,title:id,sourceApp:'fixture',sourceKind:'app_data',
    text:'Synthetic '+id,sensitivity:'internal',policy:{allowedApplications:['neural-map'],retention:'indefinite'}},{materializeCanonical:false}).source;
  const anchorSource=newSource('fixture-anchor-source'),otherSource=newSource('fixture-another-source');
  const target=store.upsertWorldMemoryObject({kind:'entity',subtype:'organization',canonicalKey:'fixture-live-org',
     displayLabel:'Harbor Laboratory',identifiers:{wikidata:'Q772233'}},
    {sourceId:anchorSource.id,provenance:{identityAnchorBasis:'source_explicit'}});
  store.upsertWorldMemoryObject({id:target.id,kind:'entity',subtype:'organization',displayLabel:target.displayLabel},
    {sourceId:otherSource.id});
  const match=()=>findAnchoredEntity(db,{kind:'entity',subtype:'organization',displayLabel:'Harbor research',
      identifiers:{wikidata:'Q772233'}})?.id;
  const hierarchy=()=>findRecordByIdentifier({db},'wikidata','Q772233');
  assert.equal(match(),target.id);
  assert.deepEqual(hierarchy(),{objectId:target.id});
  store.deleteWorldMemorySource(anchorSource.id);
  assert.ok(store.getWorldMemoryObject(target.id),'another source keeps the object active');
  assert.equal(match(),undefined,'the other source never asserted this QID');
  assert.equal(hierarchy(),null);
  store.deleteWorldMemorySource(anchorSource.id,{hard:true});
  assert.equal(match(),undefined,'deleting the receipt cannot confer authority');
  assert.equal(hierarchy(),null);
  const withdrawnSource=store.ingestWorldMemoryPacket({id:"withdrawn-merge-fixture",title:"Synthetic withdrawn source",sourceApp:"fixture",sourceKind:"app_data",text:"Synthetic fixture only."},{materializeCanonical:false}).source;
  const withdrawnA=person("fixture:withdraw-a","Withdrawal A"),withdrawnB=person("fixture:withdraw-b","Withdrawal B");
  store.upsertWorldMemoryObject({...withdrawnB},{sourceId:withdrawnSource.id});
  const withdrawalMerge=store.mergeWorldMemoryObjects({primaryObjectId:withdrawnA.id,secondaryObjectId:withdrawnB.id});
  store.deleteWorldMemorySource(withdrawnSource.id,{reason:"Synthetic source withdrawal"});
  assert.throws(()=>store.reverseWorldMemoryMerge((withdrawalMerge.report as {mergeId:string}).mergeId,{reason:"Late withdrawal correction"}),/Evidence changed/,"Undo cannot restore contributions after a source withdrawal; use reviewed split instead");
  console.log(
    "Anchored entity admission, ambiguity guards, alias lookup, reversible merge and negative-decision continuity passed.",
  );
} finally {
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
