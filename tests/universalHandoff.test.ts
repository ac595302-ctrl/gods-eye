import assert from 'node:assert/strict';
import {EventEmitter, once} from 'node:events';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildUniversalHandoffLaunch } from '../src/shared/universalHandoff';
import { studioReportFileItem } from '../src/features/report-studio/runtime/reportMemory';
import { prepareReportContext, reportEvidenceRecordIds } from '../src/features/report-studio/runtime/reportContext';
import { intelHandoff } from '../src/features/intel-search/ui/intelHandoff';
import { investigationReportSchema } from '../src/shared/investigationReport';
import { createWorldMemoryIngressEnvelope } from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import { planAppMemoryWrite } from '../src/platform/memory/adapter/appDataAdapter';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-universal-handoff-'));
const dbPath = path.join(dir, 'workspace.sqlite');
Object.assign(process.env, {
  GODS_EYE_DATA_DIR: dir,
  GODS_EYE_WORKSPACE_DB: dbPath,
  GODS_EYE_VAULT_KEY: 'isolated-universal-handoff-vault-key-32b',
});

const [{ IntelRuntimeStore }, { WorldMemoryReadService }, { registerNewsHandoffRoute }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'),
  import('../src/platform/memory/server/worldMemoryReadService'),
  import('../src/features/global-feed/server/canonical/newsHandoff'),
]);

const store = new IntelRuntimeStore(dbPath);
const reads = new WorldMemoryReadService(store);
const app = express();
app.use(express.json());
registerNewsHandoffRoute(app, (_req, _res, next) => next(), store, reads);
const {registerGraphReferenceRoute}=await import('../src/platform/memory/server/graphReference');
registerGraphReferenceRoute(app,(_q,_s,next)=>next(),(_q,_s,next)=>next(),store,reads);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const port = (server.address() as any).port;

const postHandoff = async (body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}/api/world-memory/handoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
};

try {
  const db = (store as any).db;
  db.exec(
    'CREATE TABLE IF NOT EXISTS workspace_originals (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, metadata TEXT NOT NULL)',
  );

  // 1. Create mixed canonical records:
  // - Placed event with recorded coordinates
  const eventSource = store.ingestWorldMemoryPacket(
    {
      id: 'wm_handoff_port_event',
      title: 'Rotterdam port inspection',
      sourceApp: 'world-map',
      sourceKind: 'geo_location',
      scopeKey: 'rotterdam-event',
      text: 'Port inspection documented two closed berths at Rotterdam terminal.',
      sensitivity: 'public',
      metadata: { lat: 51.9244, lng: 4.4777 },
      policy: {
        retention: 'indefinite',
        exportPolicy: 'allowed',
        modelProcessing: 'allowed',
        piiClassification: 'none',
      },
    } as any,
    { materializeCanonical: false },
  ).source;
  const eventObj = store.upsertWorldMemoryObject(
    {
      canonicalKey: 'handoff:event:rotterdam',
      kind: 'event',
      displayLabel: 'Rotterdam port inspection',
      description: 'Port inspection documented two closed berths at Rotterdam terminal.',
      sensitivity: 'public',
      metadata: { lat: 51.9244, lng: 4.4777 },
    },
    { sourceId: eventSource.id },
  );

  assert.throws(()=>store.parentRecordPolicies([eventObj.id],{liveSourceBudget:0}),/2,000 live source receipts/);
  assert.equal(store.parentRecordPolicies([eventObj.id],{liveSourceBudget:1})[0].live,true);
  // An over-budget selection reports 422, never 500 or a partial handoff.
  const originalPolicyReader=store.parentRecordPolicies;
  try{
    store.parentRecordPolicies=(ids,options)=>{
      assert.equal(options?.liveSourceBudget,2000);
      return originalPolicyReader.call(store,ids,{liveSourceBudget:0});
    };
    const limit=await postHandoff({version:1,origin:'tools',intent:'open',destination:'files',records:[{objectId:eventObj.id}]});
    assert.equal(limit.status,422);
    assert.equal(limit.body.items,undefined);
  }finally{store.parentRecordPolicies=originalPolicyReader;}

  // - Saved file record with an attached workspace original
  db.prepare('INSERT INTO workspace_originals (id, sha256, metadata) VALUES (?, ?, ?)').run(
    'orig_harbor_manifest',
    'a'.repeat(64),
    JSON.stringify({ id: 'orig_harbor_manifest', name: 'harbor-manifest.pdf', mimeType: 'application/pdf', bytes: 4096 }),
  );
  const filePlan = planAppMemoryWrite(
    'files',
    {
      id: 'manifest-1',
      type: 'saved_file',
      timestamp: 1000,
      content: { name: 'Harbor manifest', data: { originalId: 'orig_harbor_manifest', summary: 'Manifest summary text for berth seven.' } },
    },
    { memory: { record: 'saved_file', policy: { modelProcessing: 'local_only', exportPolicy: 'restricted' } } },
  );
  assert.equal(filePlan.mode, 'retained');
  const fileCapture = store.retainLibraryCapture(
    createWorldMemoryIngressEnvelope(filePlan.packet, { sourceRevisionNumber: 1000 }),
  ) as { objectId: string };
  const fileObj = store.getWorldMemoryObject(fileCapture.objectId)!;
  assert.ok(fileObj);

  // - Private plugin-scoped note restricted to ['intel-search']
  const privateScopedSource = store.ingestWorldMemoryPacket(
    {
      id: 'wm_handoff_plugin_private',
      title: 'Private plugin mailbox brief',
      sourceApp: 'intel-search',
      sourceKind: 'intel_run',
      scopeKey: 'private-plugin',
      text: 'Confidential mailbox summary.',
      sensitivity: 'sensitive',
      metadata: {
        privateTurn: true,
        policyEnvelope: {
          sensitivity: 'sensitive',
          retention: '30_days',
          allowedApplications: ['intel-search'],
          exportPolicy: 'prohibited',
          modelProcessing: 'local_only',
          piiClassification: 'possible',
        },
      },
      policy: {
        sensitivity: 'sensitive',
        retention: '30_days',
        allowedApplications: ['intel-search'],
        exportPolicy: 'prohibited',
        modelProcessing: 'local_only',
        piiClassification: 'possible',
      },
    } as any,
    { materializeCanonical: false },
  ).source;
  const privateScopedObj = store.upsertWorldMemoryObject(
    {
      canonicalKey: 'handoff:private:plugin',
      kind: 'claim',
      subtype: 'research_analysis',
      displayLabel: 'Private plugin mailbox brief',
      description: 'Confidential mailbox summary.',
      sensitivity: 'sensitive',
      metadata: { privateTurn: true },
    },
    { sourceId: privateScopedSource.id },
  );

  // Derived copies cannot keep using a grant after an ancestor changes it.
  const derived = store.upsertWorldMemoryObject({
    canonicalKey: 'handoff:derived:private',kind: 'claim',displayLabel: 'Derived private analysis',
    description:'An old copy',sensitivity:'internal',metadata:{parentRecords:[{
      objectId:privateScopedObj.id,revision:privateScopedObj.revision,
      sources:[{sourceId:privateScopedSource.id,version:privateScopedSource.contentHash}],
    }]},
  },{sourceId:eventSource.id});
  const descendant = store.upsertWorldMemoryObject({
    canonicalKey: 'handoff:derived:descendant',kind:'claim',displayLabel:'Derived from the analysis',
    description:'A second copy',sensitivity:'internal',metadata:{parentRecords:[{objectId:derived.id}]},
  },{sourceId:eventSource.id});
  const descendantRequest={version:1,origin:'files',destination:'intel-search',intent:'open',records:[{objectId:descendant.id}]};
  const priorGrant=await postHandoff(descendantRequest);
  assert.equal(priorGrant.status,200,JSON.stringify(priorGrant.body));
  const changeHash = db.prepare('UPDATE intel_world_memory_sources SET content_hash=? WHERE id=?');
  changeHash.run('a'.repeat(64), privateScopedSource.id);
  assert.equal((await postHandoff(descendantRequest)).status, 409, 'a grant does not transfer a newer version of the recorded source');
  for (const records of [
    [{objectId: eventObj.id}, {objectId: descendant.id}],
    [{objectId: descendant.id, expectedRevision: descendant.revision + 1}, {objectId: eventObj.id}],
  ]) {
    const denied = await postHandoff({ ...descendantRequest, records });
    assert.equal(denied.status, 409);
    assert.deepEqual(Object.keys(denied.body), ['error']);
    for (const row of [eventObj, descendant, derived, privateScopedObj]) {
      assert.ok(!denied.body.error.includes(row.displayLabel));
    }
  }
  changeHash.run(privateScopedSource.contentHash, privateScopedSource.id);
  const changeRevision = db.prepare('UPDATE intel_world_memory_objects SET revision=? WHERE id=?');
  changeRevision.run(privateScopedObj.revision + 1, privateScopedObj.id);
  assert.equal((await postHandoff(descendantRequest)).status, 409, 'a pinned grandparent must still match its recorded revision');
  changeRevision.run(privateScopedObj.revision, privateScopedObj.id);
  const changeParents = db.prepare("UPDATE intel_world_memory_objects SET metadata_json=json_set(metadata_json, '$.parentRecords', json(?)) WHERE id=?");
  const parentPin={objectId:privateScopedObj.id,revision:privateScopedObj.revision};
  for (const malformed of [
    [parentPin,{...parentPin,revision:privateScopedObj.revision + 1}],
    [{...parentPin,sources:[{sourceId:eventSource.id,version:eventSource.contentHash}]}],
    [{sources:[{sourceId:privateScopedSource.id,version:''}]}],
    [{sources:[{sourceId:privateScopedSource.id,version:'a'.repeat(64)}]}],
    {parentPin},
  ]) {
    changeParents.run(JSON.stringify(malformed), derived.id);
    assert.equal((await postHandoff(descendantRequest)).status,409, 'no stale or unrelated source can be substituted in nested input');
  }
  changeParents.run(JSON.stringify([{sources:[{sourceId:privateScopedSource.id, version:privateScopedSource.contentHash}]}]),derived.id);
  assert.equal((await postHandoff(descendantRequest)).status,200,'a matching connector receipt works without a record ID');
  changeParents.run(JSON.stringify(derived.metadata.parentRecords),derived.id);
  assert.equal((await postHandoff(descendantRequest)).status,200);
  const updateGrant=db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications',json(?)) WHERE id=?");
  updateGrant.run('["external-apps"]',privateScopedSource.id);
  const revokedGrant=await postHandoff(descendantRequest);
  assert.equal(revokedGrant.status,403,'a changed grandparent grant applies to old copies');
  updateGrant.run('["intel-search"]',privateScopedSource.id);

  // - Model-prohibited sensitive connector record (no app restriction, but modelProcessing: prohibited)
  const noModelSource = store.ingestWorldMemoryPacket(
    {
      id: 'wm_handoff_no_model',
      title: 'Sensitive wire observation',
      sourceApp: 'external-apps',
      sourceKind: 'flash_wire',
      scopeKey: 'no-model',
      text: 'Direct private message observation.',
      sensitivity: 'sensitive',
      metadata: {
        lat: 52.3676,
        lng: 4.9041,
        policyEnvelope: {
          sensitivity: 'sensitive',
          retention: '30_days',
          allowedApplications: ['external-apps', 'neural-map', 'intel-search'],
          exportPolicy: 'prohibited',
          modelProcessing: 'prohibited',
          piiClassification: 'confirmed',
        },
      },
      policy: {
        sensitivity: 'sensitive',
        retention: '30_days',
          allowedApplications: ['external-apps', 'neural-map', 'intel-search'],
        exportPolicy: 'prohibited',
        modelProcessing: 'prohibited',
        piiClassification: 'confirmed',
      },
    } as any,
    { materializeCanonical: false },
  ).source;
  const noModelObj = store.upsertWorldMemoryObject(
    {
      canonicalKey: 'handoff:sensitive:no-model',
      kind: 'entity',
      displayLabel: 'Amsterdam terminal operator',
      description: 'Direct private message observation.',
      sensitivity: 'sensitive',
      metadata: { lat: 52.3676, lng: 4.9041 },
    },
    { sourceId: noModelSource.id },
  );

  // - Restricted biometric record
  const restrictedSource = store.ingestWorldMemoryPacket(
    {
      id: 'wm_handoff_restricted',
      title: 'Restricted biometric session',
      sourceApp: 'biometric-scan',
      sourceKind: 'app_data',
      scopeKey: 'restricted-bio',
      text: 'Restricted observation.',
      sensitivity: 'restricted',
    } as any,
    { materializeCanonical: false },
  ).source;
  const restrictedObj = store.upsertWorldMemoryObject(
    {
      canonicalKey: 'handoff:restricted:bio',
      kind: 'evidence',
      subtype: 'biometric_assessment',
      displayLabel: 'Restricted biometric session',
      sensitivity: 'restricted',
    },
    { sourceId: restrictedSource.id },
  );

  // 2. Mixed multi-record handoff to Intel Search & Report Studio & World Map with verbatim passage.
  const intelRes = await postHandoff({
    version: 1,
    origin: 'files',
    intent: 'send',
    destination: 'intel-search',
    records: [
      { objectId: eventObj.id, expectedRevision: eventObj.revision },
      { objectId: fileObj.id, expectedRevision: fileObj.revision },
    ],
    passage: { objectId: eventObj.id, text: 'two closed berths at Rotterdam terminal.' },
  });
  assert.equal(intelRes.status, 200, JSON.stringify(intelRes.body));
  assert.equal(intelRes.cache, 'no-store');
  assert.equal(intelRes.body.items.length, 2);
  assert.equal(intelRes.body.policyFloor.modelProcessing, 'local_only', 'policy meet narrows allowed + local_only to local_only');
  assert.deepEqual(intelRes.body.items[1].originalIds, ['orig_harbor_manifest']);
  assert.equal(intelRes.body.items[0].passage.text, 'two closed berths at Rotterdam terminal.');
  assert.equal(intelRes.body.items[1].promptReferenceOnly, true);
  assert.doesNotMatch(JSON.stringify(intelRes.body),/Manifest summary text/,'protected source text stays in Memory');
  // A file kept "for local models" is readable by cloud research unless private (owner, 3 Dec 2026): its name shows in the
  // draft; its text still stays in Memory for the policy-checked tool read.
  assert.equal(intelRes.body.items[1].title,'Harbor manifest');
  assert.equal(intelRes.body.items[1].displayTitle,undefined);

  const intelLaunch = buildUniversalHandoffLaunch(intelRes.body, { windowId: 'win-files', appType: 'files', title: 'Unified Files' });
  assert.equal(intelLaunch.type, 'intel-search');
  const prefill = intelHandoff(intelLaunch.data)!;
  assert.deepEqual(prefill.selectedIds, [eventObj.id, fileObj.id], 'Intel handoff carries exact canonical record IDs');
  assert.equal(prefill.universalHandoff?.items?.length, 2);
  assert.doesNotMatch(String(intelLaunch.data.prompt),/Manifest summary text/,'the file text stays in Memory');
  assert.match(String(intelLaunch.data.prompt),/Record: Harbor manifest/,'its name is no secret from a model that may read it');
  assert.equal(prefill.file,undefined,'strict canonical handoffs do not upload their previews as files');
  assert.deepEqual(prefill.memorySelection?.map(item=>item.objectId),[eventObj.id,fileObj.id]);
  assert.equal((intelLaunch.data.returnTo as any).canonicalSelection.length, 2);

  const reportRes = await postHandoff({
    version: 1,
    origin: 'files',
    intent: 'refine',
    destination: 'report-studio',
    records: [{ objectId: eventObj.id }, { objectId: fileObj.id }],
  });
  assert.equal(reportRes.status, 200);
  const reportLaunch = buildUniversalHandoffLaunch(reportRes.body);
  const parsedSnap = investigationReportSchema.parse(reportLaunch.data.investigationSnapshot);
  assert.equal(parsedSnap.investigation.annotations.length, 2);

  assert.deepEqual(reportEvidenceRecordIds(reportLaunch.data), [eventObj.id, fileObj.id]);
  assert.match(String(reportLaunch.data.context), /two closed berths at Rotterdam terminal/);
  assert.deepEqual(prepareReportContext(reportLaunch.data)!.chunks,[],'Report Studio also uses the Memory receiver');
  assert.equal(reportRes.body.items[1].promptReferenceOnly,true);

  // A transformation title is not the evidence. Follow only its recorded
  // canonical parents, including their pinned versions and access rules.
  const bundlePlan = planAppMemoryWrite('tools', {id:'brief-bundle',type:'evidence_bundle',timestamp:1000,content:{title:'Brief preparation',summary:'One input selected.'}}, {memory:{record:'evidence_bundle',parentRecordIds:[eventObj.id]}});
  assert.equal(bundlePlan.mode,'retained');
  if(bundlePlan.mode!=='retained')throw Error('Expected retained bundle');
  const bundle=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(bundlePlan.packet)) as {objectId:string};
  const fromBundle=()=>postHandoff({version:1,origin:'tools',intent:'send',destination:'report-studio',records:[{objectId:bundle.objectId}]});
  const expanded=await fromBundle();
  assert.equal(expanded.status,200,JSON.stringify(expanded.body));
  assert.deepEqual(expanded.body.items.map((item:any)=>item.objectId),[bundle.objectId,eventObj.id]);
  assert.match(expanded.body.items[1].evidenceText,/two closed berths/,'original substance travels with the source ID');
  const expandedLaunch=buildUniversalHandoffLaunch(expanded.body);
  assert.deepEqual(reportEvidenceRecordIds(expandedLaunch.data),[bundle.objectId,eventObj.id]);
  assert.match(String(expandedLaunch.data.context),/two closed berths/);
  assert.deepEqual(reportEvidenceRecordIds({context:'Port inspection',title:eventObj.displayLabel}),[],'a name never becomes source authority');
  assert.throws(()=>reportEvidenceRecordIds({universalHandoff:{version:1,items:Array.from({length:201},(_,i)=>({objectId:'id-'+i}))}}),/200/);

  const reportItem=studioReportFileItem({version:1,id:'821e8629-73b4-4783-a042-53dd7d8599f1',title:'Source-backed chronology',question:'What closed the port?',answer:'Two berths closed.',citations:[],createdAt:1000,updatedAt:1000,investigationSnapshot:expandedLaunch.data.investigationSnapshot as any});
  assert.deepEqual(reportItem.memoryContract?.parentRecordIds,[bundle.objectId,eventObj.id],'a retained report inherits its actual source lineage');

  // World Map handoff places only the located event and counts the unplaced file honestly.
  const mapRes = await postHandoff({
    version: 1,
    origin: 'files',
    intent: 'send',
    destination: 'world-map',
    records: [{ objectId: eventObj.id }, { objectId: fileObj.id }],
  });
  assert.equal(mapRes.status, 200);
  assert.equal(mapRes.body.placedCount, 1);
  assert.equal(mapRes.body.unplacedCount, 1);
  const mapLaunch = buildUniversalHandoffLaunch(mapRes.body);
  assert.equal((mapLaunch.data.memoryLayer as any).placements.length, 1);
  assert.equal((mapLaunch.data.memoryLayer as any).unplaced, 1);

  // Unplaced-only selection to World Map is refused rather than inventing coordinates.
  const unplacedMap = await postHandoff({
    version: 1,
    origin: 'files',
    intent: 'open',
    destination: 'world-map',
    records: [{ objectId: fileObj.id }],
  });
  assert.equal(unplacedMap.status, 422);

  // 3. Invented passage, stale revision, and extra client grant fields are rejected.
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'send',
        destination: 'intel-search',
        records: [{ objectId: eventObj.id }],
        passage: { objectId: eventObj.id, text: 'Invented quote not in source.' },
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'send',
        destination: 'intel-search',
        records: [{ objectId: eventObj.id, expectedRevision: eventObj.revision + 99 }],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'send',
        destination: 'intel-search',
        records: [{ objectId: eventObj.id }],
        sensitivity: 'public',
      })
    ).status,
    400,
    'client cannot nominate sensitivity or grants',
  );
  assert.equal(
    (
      await postHandoff(
        { version: 1, origin: 'files', intent: 'open', destination: 'neural-map', records: [{ objectId: eventObj.id }] },
        { Authorization: 'Bearer gek_v1.agent-token' },
      )
    ).status,
    403,
  );

  // A valid full attachment list repeats its first ID as the primary file.
  {
    const ids = Array.from({length:32}, (_,i) => 'orig_batch_' + i);
    const payload = 'orig_separate_payload';
    const insert = db.prepare('INSERT INTO workspace_originals (id,sha256,metadata) VALUES (?,?,?)');
    for (const [i,id] of [...ids,payload].entries()) insert.run(id, String(i+1).padStart(64,'0'), JSON.stringify({id}));
    const fixture = store.upsertWorldMemoryObject({
      canonicalKey:'handoff:event:attachment-cap',kind:'event',displayLabel:'Attachment test',sensitivity:'public',
      description:'Attachment coverage',metadata:{originalId:ids[0],originalIds:ids,retainedPayloadOriginalId:payload},
    }, {sourceId:eventSource.id});
    const open = () => postHandoff({version:1,origin:'neural-map',intent:'open',destination:'neural-map',records:[{objectId:fixture.id}]});
    const check = () => postHandoff({version:1,origin:'neural-map',intent:'open',destination:'neural-map',
      records:[{objectId:fixture.id,expectedRevision:fixture.revision}]},{'X-Graph-Check':'table-v1'});
    const first=await check();
    assert.equal(first.status,200);
    assert.deepEqual(first.body.items,[{objectId:fixture.id,revision:fixture.revision}]);
    assert.match(first.body.batchVersion,/^[a-f0-9]{64}$/);
    assert.equal((await check()).body.batchVersion,first.body.batchVersion);
    const okay = await open();
    assert.equal(okay.status,200);
    assert.deepEqual(okay.body.items[0].originalIds,ids,'all 32 attachments without the private payload ID');
    const update = db.prepare('UPDATE workspace_originals SET metadata=? WHERE id=?');
    for (const id of [ids[31],payload]) {
      update.run(JSON.stringify({id,trashedAt:'2026-11-10T12:00:00Z'}),id);
      const denied = await open();
      assert.equal(denied.status,409);
      assert.equal(JSON.stringify(denied.body).includes(id),false);
      update.run(JSON.stringify({id}),id);
      assert.notEqual((await check()).body.batchVersion,first.body.batchVersion,'a silent write invalidates earlier batches');
    }
  }
  // 4. Attachment original revocation (Trash) blocks handoff until restored.
  db.prepare('UPDATE workspace_originals SET metadata = ? WHERE id = ?').run(
    JSON.stringify({ id: 'orig_harbor_manifest', name: 'harbor-manifest.pdf', trashedAt: '2026-11-10T12:00:00Z' }),
    'orig_harbor_manifest',
  );
  const trashedHandoff = await postHandoff({
    version: 1,
    origin: 'files',
    intent: 'send',
    destination: 'intel-search',
    records: [{ objectId: eventObj.id }, { objectId: fileObj.id }],
  });
  assert.equal(trashedHandoff.status, 409, 'trashed attachment blocks mixed batch atomically');
  assert.match(trashedHandoff.body.error, /Trash/);

  // Restore original -> handoff succeeds again.
  db.prepare('UPDATE workspace_originals SET metadata = ? WHERE id = ?').run(
    JSON.stringify({ id: 'orig_harbor_manifest', name: 'harbor-manifest.pdf', mimeType: 'application/pdf', bytes: 4096 }),
    'orig_harbor_manifest',
  );
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'send',
        destination: 'intel-search',
        records: [{ objectId: fileObj.id }],
      })
    ).status,
    200,
  );

  // 5. Private plugin allowedApplications & modelProcessing: prohibited & restricted floors.
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'send',
        destination: 'intel-search',
        records: [{ objectId: privateScopedObj.id }],
      })
    ).status,
    200,
    'plugin-scoped private turn is allowed back into intel-search',
  );
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'send',
        destination: 'report-studio',
        records: [{ objectId: privateScopedObj.id }],
      })
    ).status,
    403,
    'plugin-scoped private turn cannot cross into unauthorized app',
  );

  // Model-prohibited record: deterministic Open in Neural Map / World Map succeeds; model-backed Send/Refine refuses.
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'open',
        destination: 'neural-map',
        records: [{ objectId: noModelObj.id }],
      })
    ).status,
    200,
    'deterministic Open in Neural Map does not run a model and is allowed',
  );
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'send',
        destination: 'intel-search',
        records: [{ objectId: noModelObj.id }],
      })
    ).status,
    403,
    'model-backed Send to Intel Search refuses modelProcessing: prohibited',
  );
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'refine',
        destination: 'neural-map',
        records: [{ objectId: noModelObj.id }],
      })
    ).status,
    403,
    'Refine in Neural Map Build refuses modelProcessing: prohibited',
  );

  // Restricted record: cross-app handoff refused, Unified Files inspection allowed.
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'neural-map',
        intent: 'open',
        destination: 'neural-map',
        records: [{ objectId: restrictedObj.id }],
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'neural-map',
        intent: 'open',
        destination: 'files',
        records: [{ objectId: restrictedObj.id }],
      })
    ).status,
    200,
  );

  // A singleton sensitive grant is binding even without a privateTurn UI marker.
  const singleGrantSource = store.ingestWorldMemoryPacket({
    id: 'wm_handoff_single_grant', title: 'Connector grant', sourceApp: 'external-apps',
    sourceKind: 'flash_wire', text: 'Private connector evidence.', sensitivity: 'sensitive',
    policy: { allowedApplications: ['external-apps'], modelProcessing: 'allowed' },
  } as any, {materializeCanonical: false}).source;
  const singleGrant = store.upsertWorldMemoryObject({canonicalKey:'handoff:singleton-grant',kind:'claim',displayLabel:'Connector grant',sensitivity:'sensitive'}, {sourceId:singleGrantSource.id});
  assert.equal((await postHandoff({version:1,origin:'files',intent:'send',destination:'intel-search',records:[{objectId:singleGrant.id}]})).status,403,'singleton source-app grant must not be guessed to be a default');

  const emptyGrantSource = store.ingestWorldMemoryPacket({
    id: 'wm_handoff_empty_grant', title: 'No application grants', sourceApp: 'external-apps',
    sourceKind: 'flash_wire', text: 'Private evidence with no app grant.', sensitivity: 'sensitive',
    policy: { allowedApplications: [] },
  } as any, {materializeCanonical: false}).source;
  const emptyGrant = store.upsertWorldMemoryObject({canonicalKey:'handoff:empty-grant',kind:'claim',displayLabel:'No application grants',sensitivity:'sensitive'}, {sourceId:emptyGrantSource.id});
  assert.equal((await postHandoff({version:1,origin:'files',intent:'open',destination:'neural-map',records:[{objectId:emptyGrant.id}]})).status,403,'empty grant intersection must not grant every app');

  // Source withdrawal revokes handoff immediately.
  store.deleteWorldMemorySource(eventSource.id, { reason: 'operator_withdrawn' });
  assert.equal(
    (
      await postHandoff({
        version: 1,
        origin: 'files',
        intent: 'open',
        destination: 'neural-map',
        records: [{ objectId: eventObj.id }],
      })
    ).status,
    404,
  );

  assert.notEqual((await fromBundle()).status,200,'withdrawing an underlying source also blocks its prepared bundle');

  {
    // v2 display selection stays independent of Reader/Ask passage payloads.
    const {graphHandoffVerification}=await import('../src/shared/graphHandoff');
    const graphSource=(id:string,apps=['neural-map','world-map'],metadata:Record<string,unknown>={})=>
      store.ingestWorldMemoryPacket({id,title:id,sourceApp:'world-map',sourceKind:'geo_location',
        text:'NOT_FOR_DISPLAY '+id,sensitivity:'public',metadata,policy:{retention:'indefinite',
          modelProcessing:'prohibited',exportPolicy:'prohibited',allowedApplications:apps}},{materializeCanonical:false}).source;
    const sha='c'.repeat(64);
    const putOriginal=(hash:string,trashed=false)=>db.prepare('INSERT OR REPLACE INTO workspace_originals(id,sha256,metadata) VALUES(?,?,?)')
      .run('graph-original',hash,JSON.stringify({id:'graph-original',sha256:hash,name:'NOT_FOR_DISPLAY',...(trashed?{trashedAt:new Date().toISOString()}:{})}));
    putOriginal(sha);
    const srcA=graphSource('display-source-a',undefined,{originalId:'graph-original'});
    const srcB=graphSource('display-source-b');
    const srcEdge=graphSource('display-source-edge');
    const a=store.upsertWorldMemoryObject({canonicalKey:'graph-display:a',kind:'location',displayLabel:'Terminal A',
      sensitivity:'public',reviewStatus:'verified',epistemicClass:'reviewed_fact',description:'NOT_FOR_DISPLAY',
      metadata:{lat:30,lng:40,originalId:'graph-original',personal:'NOT_FOR_DISPLAY'}},{sourceId:srcA.id});
    const b=store.upsertWorldMemoryObject({canonicalKey:'graph-display:b',kind:'location',displayLabel:'Pier B',metadata:{x:12,y:9,data:{coordinates:[12,9]}},
      sensitivity:'public',reviewStatus:'verified',epistemicClass:'reviewed_fact'},{sourceId:srcB.id});
    const createDisplayLink=(key:string,source:string,direction:'directed'|'symmetric'='directed')=>
      store.upsertWorldMemoryRelation({relationKey:'display:'+key,sourceObjectId:a.id,targetObjectId:b.id,
        status:'draft',relationType:'related_to',direction,originSourceId:source,description:'NOT_FOR_DISPLAY',
        metadata:{details:'NOT_FOR_DISPLAY'},evidence:[{text:'NOT_FOR_DISPLAY'}]});
    const firstEdge=createDisplayLink('first',srcEdge.id);
    const secondEdge=createDisplayLink('second',srcEdge.id,'symmetric');
    const candidate=(r:typeof firstEdge)=>({relationId:r.id,sourceObjectId:r.sourceObjectId,targetObjectId:r.targetObjectId,
      expectedRevision:r.revision,direction:r.direction,relationType:r.relationType,status:r.status});
    const graphRequest={version:2,purpose:'display',stage:'prepare',scope:'investigative',origin:'neural-map',destination:'world-map',
      records:[a,b].map(o=>({objectId:o.id,expectedRevision:o.revision})),relations:[firstEdge,secondEdge].map(candidate)};
    const deniedGraph=async(body:unknown,status?:number)=>{
      const rejected=await postHandoff(body);
      assert.equal(rejected.cache,'no-store');
      if(status)assert.equal(rejected.status,status);else assert.ok([400,403,409,422].includes(rejected.status));
      assert.doesNotMatch(JSON.stringify(rejected.body),/Terminal A|Pier B|NOT_FOR_DISPLAY|display-source/);
    };
    assert.equal((await postHandoff(graphRequest,{authorization:'Bearer gek_v1.test'})).status,403);
    // A worker snapshot may complete before the owner processes a withdrawal.
    // The isolated fixture changes only source-side state in that gap.
    const afterFirstSnapshot=async<T,>(invalidate:()=>void,call:()=>Promise<T>)=>{
      const read=reads.graphSelection;
      let changed=false;
      reads.graphSelection=async(input,signal)=>{
        const result=await read.call(reads,input,signal);
        if(result.ok&&!changed){changed=true;invalidate();}
        return result;
      };
      try{const result=await call();assert.equal(changed,true);return result;}
      finally{reads.graphSelection=read;}
    };
    try{await afterFirstSnapshot(()=>putOriginal(sha,true),()=>deniedGraph(graphRequest));}
    finally{putOriginal(sha);}
    const preview=await postHandoff(graphRequest);
    assert.equal(preview.status,200);
    assert.ok(!preview.body.items[1].location,'Layout coordinates cannot place the second record on a globe');
    assert.equal(preview.cache,'no-store');
    assert.doesNotMatch(JSON.stringify(preview.body),/NOT_FOR_DISPLAY|evidenceText|description|relationKey|protected_json|metadata/);
    assert.deepEqual(preview.body.items[0].originals,[{originalId:'graph-original',sha256:sha}]);
    assert.deepEqual(preview.body.relations.map((r:typeof firstEdge&{relationId:string})=>[r.relationId,r.direction,r.status]),
      [[firstEdge.id,'directed','draft'],[secondEdge.id,'symmetric','draft']]);
    assert.deepEqual(preview.body.relations[0].sourceIds,[{sourceId:srcEdge.id,version:srcEdge.contentHash}]);
    const {createGraphTransferAuthority}=await import('../src/platform/memory/server/graphTransferAuthority');
    const {resolveGraphTransferRead}=await import('../src/platform/memory/server/graphTransferRead');
    const {graphHandoffRequestSchema}=await import('../src/shared/graphHandoff');
    const exactSource=(id:string,exportPolicy:'allowed'|'restricted'|'prohibited',apps=['neural-map','world-map'])=>{
      const ingress=store.ingestWorldMemoryEnvelopeV2({
        schemaVersion:2,idempotencyKey:'receipt:'+id,producerId:'legacy-client-bridge',originClass:'app_snapshot',
        requestedProjectionPolicy:'observations_only',
        packet:{id,title:id,sourceApp:'world-map',sourceKind:'app_data',sensitivity:'public',text:'PRIVATE_BODY '+id,
          policy:{allowedApplications:apps,retention:'indefinite',exportPolicy,modelProcessing:'prohibited'}}
      },{clientSubmission:false});
      return store.upsertWorldMemoryObject({canonicalKey:'transfer:'+id,kind:'location',displayLabel:'Dock '+id,
        metadata:{lat:20,lng:20},sensitivity:'public',reviewStatus:'verified',epistemicClass:'reviewed_fact'},
        {sourceId:ingress.result!.source.id});
    };
    const good=exactSource('transfer-source','allowed');
    const restricted=exactSource('transfer-restricted','restricted');
    const prohibited=exactSource('transfer-prohibited','prohibited');
    const wrongApp=exactSource('transfer-wrong','allowed',['world-map']);
    const noRecipient=exactSource('transfer-origin-only','allowed',['neural-map']);
    const selectionFor=(row:typeof good,destination='neural-map')=>graphHandoffRequestSchema.parse({...graphRequest,relations:[],
      destination,records:[{objectId:row.id,expectedRevision:row.revision}]});
    // Model and export policy are both prohibited. Only the exact local display
    // under both application grants may succeed.
    {
      const apps=['neural-map','report-studio','intel-search'];
      const left=exactSource('consumer-left','prohibited',apps);
      const right=exactSource('consumer-right','prohibited',apps);
      exactSource('consumer-edge','prohibited',apps);
      const edge=store.upsertWorldMemoryRelation({sourceObjectId:left.id,targetObjectId:right.id,
        status:'draft',relationType:'related_to',direction:'directed',label:'Related',originSourceId:'consumer-edge',
        metadata:{privateText:'PRIVATE_BODY'},evidence:[{text:'PRIVATE_BODY'}]});
      const base={...graphRequest,destination:'report-studio',consumer:'report',
        records:[right,left].map(r=>({objectId:r.id,expectedRevision:r.revision})),relations:[candidate(edge)]};
      const prepared=await postHandoff(base);
      assert.equal(prepared.status,200);assert.equal(prepared.cache,'no-store');
      assert.deepEqual(prepared.body.items.map((r:any)=>r.objectId),[right.id,left.id]);
      assert.deepEqual(prepared.body.relations.map((r:any)=>[r.relationId,r.direction,r.status]),[[edge.id,'directed','draft']]);
      assert.doesNotMatch(JSON.stringify(prepared.body),/PRIVATE_BODY|metadata|policyEnvelope|modelProcessing|exportPolicy/);
      const check=graphHandoffVerification(prepared.body);
      assert.equal(check.consumer,'report');assert.equal((await postHandoff(check)).status,200);
      assert.equal((await postHandoff({...base,consumer:'sheet'})).status,200);
      assert.equal((await postHandoff({...base,destination:'intel-search',consumer:'intel-search'})).status,200);
      await deniedGraph({...base,consumer:undefined},400);
      await deniedGraph({...base,purpose:'model'},400);
      await deniedGraph({...base,destination:'intel-search'},400);
      await deniedGraph({...base,origin:'world-map'},400);
      await deniedGraph({...base,consumer:'report',destination:'world-map'},400);
      await deniedGraph({...check,consumer:'sheet'},409);
      await deniedGraph({...check,destination:'intel-search',consumer:'intel-search'},409);
      await deniedGraph({...check,records:[...check.records].reverse()},409);
      await deniedGraph({...check,relations:[]},409);
      await deniedGraph({...base,relations:[],records:[{objectId:noRecipient.id,expectedRevision:noRecipient.revision}]},403);
      assert.equal(resolveGraphTransferRead(store,{selection:check,target:{kind:'export',format:'csv'}}).ok,false);
      const bad=await postHandoff(check,{authorization:'Bearer gek_v1.agent'});
      assert.equal(bad.status,403);
      db.prepare("UPDATE intel_world_memory_sources SET deleted_at='withdrawn' WHERE id=?").run('consumer-edge');
      await deniedGraph(base);await deniedGraph(check);
      assert.equal((await postHandoff({...base,relations:[]})).status,200);
    }
    const target={kind:'export',format:'json'} as const;
    const query={selection:selectionFor(good),target};
    const trusted=resolveGraphTransferRead(store,query);
    assert.ok(trusted.ok&&trusted.packet);
    assert.equal(trusted.packet.sources.length,1);
    assert.equal(trusted.packet.sources[0].sourceId,'transfer-source');
    assert.doesNotMatch(JSON.stringify(trusted.packet),/PRIVATE_BODY|policyEnvelope|protected_json/);
    for(const row of [restricted,prohibited,wrongApp])assert.equal(resolveGraphTransferRead(store,{selection:selectionFor(row),target}).ok,false);
    assert.equal(resolveGraphTransferRead(store,{selection:selectionFor(noRecipient,'world-map'),
      target:{kind:'display',destination:'world-map'}}).ok,false);
    const worker=await reads.graphTransfer(query);
    assert.ok(worker.ok&&worker.packet);
    assert.equal(worker.selection.proofDigest,trusted.selection.proofDigest);
    assert.deepEqual(worker.packet.sources,trusted.packet.sources);
    {
      const postRef=async(body:unknown,key?:string)=>{
        const res=await fetch('http://127.0.0.1:'+port+'/api/world-memory/graph-reference',{
          method:'POST',headers:{'Content-Type':'application/json',...(key?{authorization:key}:{})},body:JSON.stringify(body)});
        assert.match(res.headers.get('cache-control')||'',/no-store/);
        return {status:res.status,body:await res.json()};
      };
      const obj=exactSource('sealed-reference-only','prohibited',['neural-map','report-studio','intel-search']);
      for(const kind of ['report','sheet'] as const){
        const binding={kind,documentId:'doc-fixture',elementId:'element-'+kind};
        const raw={...graphRequest,consumer:kind,destination:'report-studio',relations:[],
          records:[{objectId:obj.id,expectedRevision:obj.revision}]};
        const before=await postHandoff(raw);
        assert.equal(before.status,200);
        const selection=graphHandoffVerification(before.body);
        const request={action:'seal',confirm:true,binding,selection};
        assert.equal((await postRef({...request,confirm:false})).status,400);
        assert.equal((await postRef({...request,selection:raw})).status,403);
        assert.equal((await postRef(request,'Bearer gek_v1.tenant')).status,403);
        const answer=await postRef(request);
        assert.equal(answer.status,200);
        const reference=answer.body;
        assert.deepEqual(Object.keys(reference).sort(),['documentId','elementId','kind','sealed','version']);
        assert.doesNotMatch(JSON.stringify(reference),/PRIVATE_BODY|sealed-reference-only|expectedRevision|wmobj_/);
        const open={action:'open',binding,reference};
        const reopened=await postRef(open);
        assert.equal(reopened.status,200);assert.equal(reopened.body.stage,'verify');
        assert.equal(reopened.body.consumer,kind);assert.equal(reopened.body.proofDigest,selection.proofDigest);
        assert.equal((await postRef(open,'Bearer gek_v1.tenant')).status,403);
        for(const changed of [{kind:kind==='report'?'sheet':'report'},{documentId:'copy'},{elementId:'elsewhere'}]){
          const target={...binding,...changed};
          assert.equal((await postRef({...open,binding:target})).status,403);
          assert.equal((await postRef({...open,binding:target,reference:{...reference,...changed}})).status,409);
        }
        const edited=(reference.sealed[0]==='a'?'b':'a')+reference.sealed.slice(1);
        assert.equal((await postRef({...open,reference:{...reference,sealed:edited}})).status,409);
        assert.equal((await postRef({...open,reference:{...reference,sealed:'x'.repeat(96*1024+1)}})).status,400);
        const savedKey=process.env.GODS_EYE_VAULT_KEY!;
        if(kind==='sheet'){
          // Intentionally lose only this disposable fixture's configured key
          // after a successful availability check. Neither operation creates one.
          const {hasLocalVaultKey,encryptLocalBytes,decryptLocalBytes,LocalVaultUnavailable}=
            await import('../src/platform/workspace/server/workspaceStore');
          const keyFile=path.join(dir,'workspace-vault.key');
          assert.equal(fs.existsSync(keyFile),false);
          assert.equal(hasLocalVaultKey(),true);
          const sealed=encryptLocalBytes(Buffer.from('fixture'),'fixture','existing-only');
          try{
            delete process.env.GODS_EYE_VAULT_KEY;
            assert.throws(()=>encryptLocalBytes(Buffer.from('fixture'),'fixture','existing-only'),LocalVaultUnavailable);
            assert.throws(()=>decryptLocalBytes(sealed,'fixture','existing-only'),LocalVaultUnavailable);
            assert.equal(fs.existsSync(keyFile),false);
            assert.equal((await postRef(request)).status,503);
            assert.equal(fs.existsSync(keyFile),false);
          }finally{process.env.GODS_EYE_VAULT_KEY=savedKey;}
        }
        try{
          process.env.GODS_EYE_VAULT_KEY='independent-fixture-vault-key';
          assert.equal((await postRef(open)).status,409);
        }finally{process.env.GODS_EYE_VAULT_KEY=savedKey;}
        if(kind==='sheet'){
          const denied=await afterFirstSnapshot(()=>{
            db.prepare("UPDATE intel_world_memory_source_lifecycle SET generation=generation+1 WHERE source_id=?").run('sealed-reference-only');
          },()=>postRef(open));
          assert.equal(denied.status,409);
          assert.doesNotMatch(JSON.stringify(denied.body),/PRIVATE_BODY|sealed-reference-only|wmobj_/);
          assert.equal((await postRef(request)).status,409);
        }
      }
    }
    const cancelled=new AbortController();
    cancelled.abort();
    await assert.rejects(reads.graphTransfer(query,cancelled.signal));
    const exact=graphHandoffVerification(trusted.selection);
    assert.equal(resolveGraphTransferRead(store,{selection:exact,target:{kind:'export',format:'csv'}}).ok,false);
    await deniedGraph(exact,409);
    {
      const {installGraphWriter}=await import('../src/platform/export/graph/nativeGraphWriter');
      const {randomUUID}=await import('node:crypto');
      const events=new EventEmitter();
      installGraphWriter(store,true,{postMessage:value=>{events.emit('reply',value);},on:(_,receive)=>{events.on('request',receive);}});
      const folder=fs.realpathSync.native(dir),{dev,ino}=fs.statSync(folder,{bigint:true});
      const destination={location:path.join(folder,'verified.json'),dev:String(dev),ino:String(ino)};
      const id=randomUUID(),type='graph-local-file';
      const send=async(op:string,fields:Record<string,unknown>={})=>{
        const response=once(events,'reply',{signal:AbortSignal.timeout(15000)});
        events.emit('request',{data:{type,id,op,...fields}});
        return (await response)[0];
      };
      {
        const row=exactSource('transfer-revoked-after-staging','allowed');
        const stagedQuery={selection:selectionFor(row),target};
        const staged=await send('prepare',{body:JSON.stringify(stagedQuery)});
        assert.equal(staged.op,'ready');
        const barrier=await send('save',{receipt:staged.preview.receipt,destination});
        assert.equal(barrier.op,'release');
        assert.ok(!fs.existsSync(destination.location));
        const withdrawn=db.prepare("UPDATE intel_world_memory_source_lifecycle SET generation=generation+1 WHERE source_id=?")
          .run('transfer-revoked-after-staging');
        assert.equal(withdrawn.changes,1);
        const refused=await send('publish');
        assert.equal(refused.result.state,'blocked');
        assert.ok(!fs.existsSync(destination.location));
        assert.ok(!fs.readdirSync(folder).some(name=>name.startsWith('.graph-')));
      }
      const preview=await send('prepare',{body:JSON.stringify(query)});
      assert.equal(preview.op,'ready');
      assert.equal(preview.extension,'json');
      const ready=await send('save',{receipt:preview.preview.receipt,destination});
      assert.equal(ready.op,'release');
      assert.ok(!fs.existsSync(destination.location));
      const published=await send('publish');
      assert.equal(published.result.result,'file-saved');
      const actual=JSON.parse(fs.readFileSync(destination.location,'utf8'));
      assert.equal(actual.receipt.proofDigest,trusted.packet.receipt.proofDigest);
      assert.doesNotMatch(JSON.stringify(actual),/PRIVATE_BODY|policyEnvelope|protected_json/);
    }
    const owner=Symbol(),signal=new AbortController().signal;
    let confirmation=false,waited=false,writes=0;
    const transfers=createGraphTransferAuthority(store,{
      confirm:async()=>confirmation,
      render:async()=>{
        if(waited)db.prepare('UPDATE intel_world_memory_source_lifecycle SET generation=generation+1 WHERE source_id=?').run('transfer-source');
        return new Uint8Array([1]);
      },
      save:()=>{writes++;return true;},display:()=>false
    });
    const previewFile=()=>transfers.prepare(owner,query.selection,target,signal);
    const approveFile=(receipt:string)=>transfers.deliver(owner,receipt,target,signal);
    const firstFile=await previewFile();
    await assert.rejects(approveFile(firstFile.receipt));
    confirmation=true;
    await assert.rejects(approveFile(firstFile.receipt));
    const secondFile=await previewFile();
    await assert.rejects(transfers.deliver(Symbol(),secondFile.receipt,target,signal));
    await assert.rejects(transfers.deliver(owner,secondFile.receipt,{kind:'export',format:'csv'},signal));
    assert.equal(writes,0);
    assert.ok(await approveFile((await previewFile()).receipt));
    waited=true;
    await assert.rejects(approveFile((await previewFile()).receipt));
    assert.equal(writes,1,'a late lifecycle change cancels the second release');
    const verify=graphHandoffVerification(preview.body);
    assert.equal((await postHandoff(verify)).status,200);
    const only={...graphRequest,records:[graphRequest.records[0]],relations:[]};
    assert.deepEqual((await postHandoff(only)).body.relations,[]);
    await deniedGraph({...graphRequest,scope:'factual-default'});
    await deniedGraph({...graphRequest,purpose:'local-export'},400);
    await deniedGraph({...graphRequest,destination:'report-studio'},400);
    await deniedGraph({...verify,destination:'neural-map'},409);
    await deniedGraph({...verify,proofDigest:undefined},400);
    await deniedGraph({...verify,records:[...verify.records].reverse()},409);
    await deniedGraph({...verify,relations:verify.relations.slice(1)},409);
    await deniedGraph({...verify,relations:[{...verify.relations[0],expectedSources:[]},verify.relations[1]]},409);
    await deniedGraph({...verify,records:[{...verify.records[0],expectedOriginals:undefined},verify.records[1]]},400);
    await deniedGraph({...graphRequest,relations:[{...candidate(firstEdge),targetObjectId:a.id,sourceObjectId:b.id}]},409);
    await deniedGraph({...graphRequest,relations:[{...candidate(firstEdge),expectedRevision:firstEdge.revision+1}]},409);
    await deniedGraph({...graphRequest,relations:[{...candidate(firstEdge),direction:'symmetric'}]},409);
    await deniedGraph({...graphRequest,relations:[candidate(firstEdge),candidate(firstEdge)]},400);
    await deniedGraph({...graphRequest,records:[graphRequest.records[0]]},400);
    await deniedGraph({...graphRequest,records:Array.from({length:61},(_,i)=>({objectId:'o'+i,expectedRevision:1}))},400);
    await deniedGraph({...graphRequest,relations:Array.from({length:201},(_,i)=>({...candidate(firstEdge),relationId:'e'+i}))},400);
    putOriginal('e'.repeat(64));
    await deniedGraph(verify,409);
    putOriginal(sha,true);
    await deniedGraph(verify);
    putOriginal(sha);
    const deniedSource=graphSource('display-source-private',['neural-map']);
    const deniedEdge=createDisplayLink('denied',deniedSource.id);
    await deniedGraph({...graphRequest,relations:[candidate(deniedEdge)]},403);
    // Policy-only changes and content replacement are independent of endpoint and edge revisions.
    const raw=db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(srcEdge.id).metadata_json;
    const policy=JSON.parse(raw);
    const set=db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?');
    policy.policyEnvelope.allowedApplications=['world-map'];
    set.run(JSON.stringify(policy),srcEdge.id);
    await deniedGraph(verify,403);
    policy.policyEnvelope.allowedApplications=['neural-map','world-map'];
    policy.policyEnvelope.expiresAt='2000-01-01T00:00:00Z';
    set.run(JSON.stringify(policy),srcEdge.id);
    await deniedGraph(verify,403);
    set.run(raw,srcEdge.id);
    const updateHash=db.prepare('UPDATE intel_world_memory_sources SET content_hash=? WHERE id=?');
    updateHash.run('f'.repeat(64),srcEdge.id);
    await deniedGraph(verify,409);
    updateHash.run(srcEdge.contentHash,srcEdge.id);
    const status=db.prepare('UPDATE intel_world_memory_relations SET status=? WHERE id=?');
    status.run('rejected',firstEdge.id);
    await deniedGraph(verify);
    status.run('draft',firstEdge.id);
    store.deleteWorldMemorySource(srcEdge.id);
    await deniedGraph(verify);
    assert.equal((await postHandoff({...graphRequest,relations:[]})).status,200,'source denial on the edge leaves independently granted nodes available');

  }
  console.log('Universal canonical handoffs: Open in / Send to / Refine with, ID+revision reconciliation, attachment Trash blocking, private grant floors, and withdrawal passed.');
} finally {
  reads.close();
  store.close();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
}
