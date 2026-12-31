import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright';
import { expect } from '@playwright/test';
import { qualificationEnvironment, qualificationArgs, verifyDesktop, closeDesktop } from './packagedQualification.mjs';

// Upgrade qualification on a disposable profile: data written by the baseline
// build must survive, unchanged, into the candidate build. Never point this at
// an operator profile.
const baseline = process.env.GODS_EYE_DESKTOP_UPGRADE_BASELINE, candidate = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
if (!baseline || !candidate) throw Error('Set GODS_EYE_DESKTOP_UPGRADE_BASELINE and GODS_EYE_DESKTOP_TEST_EXECUTABLE to packaged executables.');
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-upgrade-profile-'));
const env = qualificationEnvironment(profile, '3469');
const origin = 'http://127.0.0.1:3469';
let desktop;
let phase = 'starting';
const deadline = setTimeout(() => {
  console.error('Disposable upgrade deadline exceeded during ' + phase);
  desktop?.process().kill('SIGKILL');
  process.exit(1);
}, 480_000); deadline.unref();
async function open(executablePath) {
  phase='launch '+path.basename(path.dirname(path.dirname(path.dirname(executablePath))));console.error(phase);
  desktop = await _electron.launch({ executablePath, args: qualificationArgs(), env, timeout: 45000 });
  phase='first window';console.error(phase);
  const window = await desktop.firstWindow({ timeout: 35000 });
  await window.waitForLoadState('domcontentloaded');
  await window.getByRole('button', { name: /INITIATE|NEW SESSION/ }).waitFor({ timeout: 35000 });
  const identity = await verifyDesktop(desktop, window, profile, origin);
  console.log(JSON.stringify({ phase, ...identity }));
  return window;
}
async function close() {
  if (desktop) { const owned = desktop; desktop = undefined; await closeDesktop(owned, origin); }
}
const api = (window, route, body, method) => window.evaluate(async ({ route, body, method }) => {
  const response = await fetch(route, { method: method || (body === undefined ? 'GET' : 'POST'), headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json().catch(() => null) };
}, { route, body, method });
async function openNotepad(window) {
  // Wait for the control this test uses, not the page's full load event: the baseline build once took over 30 s to
  // fire "load" on its first page change (stage A, 25 Nov 2026) while its server was still starting. The time is
  // logged so a slow start stays visible.
  const started = Date.now();
  await window.goto(origin + '/dashboard/notepad', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await window.getByPlaceholder('Note title').waitFor({ timeout: 60000 });
  console.error('notepad ready in ' + (Date.now() - started) + ' ms');
}
async function readState(window) {
  const conversations = await api(window, '/api/connectors/research/conversations');
  const chat = conversations.body.conversations.find(item => item.title === 'Upgrade fixture investigation');
  const detail = chat ? await api(window, '/api/connectors/research/conversations/' + chat.id) : null;
  const object = await api(window, '/api/world-memory/objects/by-ids?ids=wmobj_upgrade_fixture_harbor');
  await openNotepad(window);
  await expect(window.getByPlaceholder('Note title')).toHaveValue('Upgrade fixture note', { timeout: 15000 });
  const note = await window.evaluate(() => JSON.parse(localStorage.getItem('gods-eye-notepad-store') || '{}').state?.notes?.find(item => item.title === 'Upgrade fixture note'));
  const health = await api(window, '/api/health');
  return { health: health.body?.status, investigation: detail?.body?.investigation, chatId: chat?.id, object: object.body?.objects?.[0], note: note && { title: note.title, body: note.body } };
}
const summary = {};
try {
  let window = await open(baseline);
  const base = '/api/connectors/research/conversations';
  const project = await api(window, base + '/projects', { name: 'Upgrade fixture', workspace: 'intel-search' });
  assert.equal(project.status, 200, JSON.stringify(project.body));
  const chat = await api(window, base, { projectId: project.body.id, title: 'Upgrade fixture investigation' });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const legacyFocus = { terms: ['Harbor North'], symbol: 'MSFT', publicationRange: { start: '2026-10-01', end: '2026-10-08' }, observationRange: { start: '2026-10-02', end: '2026-10-05' } };
  const saved = await api(window, base + '/' + chat.body.id + '/investigation', { version: 'intel-investigation/v1', revision: 0, focus: legacyFocus, annotations: [{ id: crypto.randomUUID(), kind: 'claim', text: 'Synthetic upgrade claim.', evidence: [], context: { kind: 'article', title: 'Synthetic harbor source', url: 'https://example.com/harbor' } }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const object = await api(window, '/api/world-memory/objects', { id: 'wmobj_upgrade_fixture_harbor', kind: 'entity', displayLabel: 'Upgrade Fixture Harbor Authority', aliases: ['UFHA'], identifiers: { ticker: 'UFHA' }, reviewStatus: 'verified' });
  assert.equal(object.status, 201, JSON.stringify(object.body));
  await openNotepad(window);
  await window.getByPlaceholder('Note title').fill('Upgrade fixture note');
  await window.getByPlaceholder(/Write here, or paste|Paste notes, app context/).fill('Written by the baseline build. Synthetic upgrade evidence only.');
  await expect.poll(() => window.evaluate(() => JSON.parse(localStorage.getItem('gods-eye-notepad-store') || '{}').state?.notes?.some(note => note.title === 'Upgrade fixture note' && note.body.startsWith('Written by the baseline')))).toBe(true);
  const legacySource=await api(window,'/api/analytics/sources',{name:'Upgrade calculation.csv',text:'Region,Amount\nNorth,10\nSouth,20'});assert.equal(legacySource.status,202,JSON.stringify(legacySource.body));
  const legacySourceId=legacySource.body.source.id;await expect.poll(async()=>{const value=await api(window,'/api/analytics/sources/'+legacySourceId);return value.body.source.status;}).toBe('ready');
  const legacyDetail=await api(window,'/api/analytics/sources/'+legacySourceId),legacyRecipe={sourceRevision:legacyDetail.body.source.sourceRevision,column:1,operation:'sum',scope:'all',excludeInvalid:false};
  const legacyCalculation=await api(window,'/api/analytics/sources/'+legacySourceId+'/calculate',legacyRecipe);assert.equal(legacyCalculation.status,200,JSON.stringify(legacyCalculation.body));assert.equal(legacyCalculation.body.calculation.result.value,30);
  const before = await readState(window);
  assert.equal(before.health, 'ok');
  summary.baselineEntityEvidenceStatus = (await api(window, '/api/world-memory/entity-evidence?ids=wmobj_upgrade_fixture_harbor')).status;
  await close();

  window = await open(candidate);
  const after = await readState(window);
  assert.equal(after.health, 'ok');
  assert.deepEqual(after.investigation, before.investigation, 'saved investigation, legacy focus and pins are unchanged');
  assert.deepEqual(after.note, before.note, 'renderer-stored notes survive the upgrade');
  for (const field of ['id', 'displayLabel', 'aliases', 'identifiers', 'revision', 'createdAt']) assert.deepEqual(after.object?.[field], before.object?.[field], 'Memory object ' + field + ' is unchanged');
  const evidence = await api(window, '/api/world-memory/entity-evidence?ids=wmobj_upgrade_fixture_harbor');
  assert.equal(evidence.status, 200, JSON.stringify(evidence.body));
  assert.equal(evidence.body.entities[0].state, 'active');
  assert.equal(evidence.body.entities[0].symbol, 'UFHA');
  const filePacket={id:'wm_app_data_files_native-upgrade-fixture',title:'Upgrade retained source',sourceApp:'files',sourceKind:'app_data',scopeKey:'retained-file:native-upgrade-fixture',sensitivity:'internal',text:JSON.stringify({content:{name:'Upgrade retained source',data:{text:'Exact   spaces\nAnd a second line.',value:0}}}),metadata:{appDataId:'native-upgrade-fixture',timestamp:1},policy:{modelProcessing:'prohibited'}};
  const captureEnvelope={schemaVersion:2,producerId:'legacy-client-bridge',originClass:'app_snapshot',idempotencyKey:'native-upgrade-source-v1',packet:filePacket};
  const capture=await api(window,'/api/world-memory/library/captures',captureEnvelope);assert.equal(capture.status,200,JSON.stringify(capture.body));
  const capturedId=capture.body.objectId;assert.ok(capturedId);
  const captured=await api(window,'/api/world-memory/records/'+capturedId);assert.equal(captured.status,200);assert.equal(captured.body.object.displayLabel,filePacket.title);
  const payloadUrl='/api/world-memory/records/'+capturedId+'/source-data?'+new URLSearchParams({sourceId:filePacket.id,namespace:captured.body.object.metadata.payloadNamespace});
  const exact=await api(window,payloadUrl);assert.equal(exact.status,200);assert.deepEqual(exact.body,JSON.parse(filePacket.text));
  const replay=await api(window,'/api/world-memory/library/captures',captureEnvelope);assert.equal(replay.body.objectId,capturedId,'native replay preserves canonical identity');
  const retained=await api(window,'/api/analytics/sources/'+legacySourceId+'/calculations');assert.deepEqual(retained.body.calculations[0].result,legacyCalculation.body.calculation.result);assert.equal(retained.body.calculations[0].id,legacyCalculation.body.calculation.id);
  const rechecked=await api(window,'/api/analytics/sources/'+legacySourceId+'/calculate',legacyRecipe);assert.equal(rechecked.status,200,JSON.stringify(rechecked.body));assert.equal(rechecked.body.calculation.id,legacyCalculation.body.calculation.id);assert.equal(rechecked.body.calculation.createdAt,legacyCalculation.body.calculation.createdAt);assert.deepEqual(rechecked.body.calculation.result,legacyCalculation.body.calculation.result);
  const output=await api(window,'/api/analytics/sources/'+legacySourceId+'/calculations/'+rechecked.body.calculation.id+'/output',{chart:false});assert.equal(output.status,200,JSON.stringify(output.body));assert.equal(output.body.artifact.receipt.result.value,30);
  summary.legacyCalculation={id:rechecked.body.calculation.id,createdAtPreserved:true,resultPreserved:true,sourceId:legacySourceId,outputId:output.body.artifact.context.artifactId};
  const upgraded = await api(window, base + '/' + after.chatId + '/investigation', { ...after.investigation, focus: { ...after.investigation.focus, entities: [{ objectId: 'wmobj_upgrade_fixture_harbor', label: 'Upgrade Fixture Harbor Authority', kind: 'entity' }] } });
  assert.equal(upgraded.status, 200, 'the candidate extends a baseline investigation with a Memory record');
  await close();
  window = await open(candidate);
  const relaunched = await readState(window);
  const recoveredPayload=await api(window,payloadUrl);assert.equal(recoveredPayload.status,200);assert.deepEqual(recoveredPayload.body,exact.body,'compiled read worker retains exact structured originals after restart');
  summary.canonicalLibrary={objectId:capturedId,sameIdReplay:true,exactPayloadAfterRestart:true};
  assert.deepEqual(relaunched.investigation.focus.entities, [{ objectId: 'wmobj_upgrade_fixture_harbor', label: 'Upgrade Fixture Harbor Authority', kind: 'entity' }]);
  assert.deepEqual(relaunched.note, before.note);
  const persistedOutput=await api(window,'/api/analytics/outputs/'+summary.legacyCalculation.outputId);assert.equal(persistedOutput.status,200);assert.equal(persistedOutput.body.artifact.receipt.result.value,30);
  Object.assign(summary, { baseline, candidate, investigationRevision: { before: before.investigation.revision, afterUpgradeEdit: relaunched.investigation.revision }, memoryObjectRevision: after.object.revision, note: after.note.title, entityEvidence: evidence.body.entities[0].state });
  await close();
  console.log(JSON.stringify(summary, null, 2));
  console.log('Disposable-profile upgrade preserved investigations, Memory and notes; the candidate extended baseline data and relaunched cleanly.');
} finally {
  await close().catch(() => undefined);
  await fs.rm(profile, { recursive: true, force: true });
  clearTimeout(deadline);
}
