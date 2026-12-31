import assert from 'node:assert/strict';
import { setSharedHub, hubMessages } from '../src/features/external-apps/server/hub/sharedHub';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { ConnectorError, type Principal } from '../src/features/external-apps/server/connectors/types';
import { createAppConnector, agentMayReadRecord } from '../src/features/external-apps/server/connectors/drivers/app/appConnectorHost';
import { createAlertEngine } from '../src/features/alerts/server/alertEngine';
import { createMapPictureRequests } from '../src/features/world-map/server/mapPictureRequests';
import { decodeRetainedReport } from '../src/features/report-studio/runtime/reportMemory';
import { readAppApprovalPreview } from '../src/components/connectors/appApprovalPreview';

// The God's Eye connector (news program pass 4) through the real gateway: operator switch, per-key grant, the cloud
// model read rule, agent projection, approval before an alert exists, and audit rows. SYNTHETIC records only.
process.env.GODS_EYE_VAULT_KEY ||= 'godseye-app-connector-test-key-only';
const code = (promise: Promise<unknown>, expected: ConnectorError['code']) => assert.rejects(promise, (error: unknown) => error instanceof ConnectorError && error.code === expected);
const object = (id: string, sensitivity: string, subtype = 'news_article') => ({ id, kind: 'evidence', subtype, displayLabel: `Synthetic ${id}`, description: `Synthetic record ${id}.`, sensitivity, updatedAt: '2026-12-05T06:00:00.000Z', revision: 2, reviewStatus: 'unreviewed' });
const objects = [object('public-1', 'public'), object('internal-local', 'internal', 'note'), object('private-1', 'sensitive'), object('restricted-1', 'restricted'), object('no-model', 'internal'), { ...object('rejected-1', 'public'), reviewStatus: 'rejected' },
  {...object('subject-1','internal'),canonicalKey:'operator-entity:subject-1'},object('desk-1','public')];
const sources: Record<string, Array<{ sensitivity: string; deskScope?:boolean; policy: Record<string, unknown> }>> = {
  'desk-1': [{sensitivity:'public',deskScope:true,policy:{modelProcessing:'allowed',allowedApplications:['global-feed','neural-map']}}],
  'public-1': [{sensitivity:'public',policy:{modelProcessing:'allowed'}}],
  'internal-local': [{ sensitivity: 'internal', policy: { modelProcessing: 'local_only' } }],
  'no-model': [{ sensitivity: 'internal', policy: { modelProcessing: 'prohibited' } }],
};
let lastList: any = null;
const fakeStore = {
  listWorldMemoryObjects(input: any) { lastList = input; return { objects: objects.filter(item => !input.subtypes || input.subtypes.includes(item.subtype)) }; },
  getWorldMemoryObjectIdentity(id: string) { return objects.find(item => item.id === id) || null; },
  parentRecordPolicies(ids: string[]) { return ids.map(id => ({ objectId: id, revision:objects.find(o=>o.id===id)?.revision, live: true, sources: (sources[id] || []).map((s,i)=>({...s,sourceId:id+'-'+i,version:'a'.repeat(16)})) })); },
} as any;

// The read rule: public or internal, and every source readable by a cloud model.
assert.equal(agentMayReadRecord(fakeStore, objects[0] as any), true);
assert.equal(agentMayReadRecord(fakeStore, objects[1] as any), true, 'a local_only source that is not private is readable (owner, 3 Dec)');
assert.equal(agentMayReadRecord(fakeStore, objects[2] as any), false, 'a private record stays out');
assert.equal(agentMayReadRecord(fakeStore, objects[3] as any), false, 'a restricted record stays out');
assert.equal(agentMayReadRecord(fakeStore, objects[4] as any), false, 'a "no model" source stays out');
assert.equal(agentMayReadRecord({ parentRecordPolicies: () => [{ live: true, sources: [{ sensitivity: 'internal', policy: { expiresAt: '2020-01-01T00:00:00Z' } }] }] } as any, objects[0] as any), false, 'an expired grant stays out');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-app-'));
const alerts = createAlertEngine({ file: path.join(dir, 'alerts.json'), writeDelayMs: 0 });
const store = new ConnectorStore(':memory:');
try {
  const pictures = createMapPictureRequests({ file: path.join(dir, 'picture-requests.json') });
  const refusals = new Map<string, string>(), chartCalls: any[] = [];
  let chartReply: any = { s: 'ok', source: 'Synthetic chart', retrievedAt: '2026-12-05T06:00:00.000Z', t: [1, 2, 3], o: [10, 11, 12], h: [11, 12, 13], l: [9, 10, Number.NaN], c: [10.5, 11.5, 12.5], v: [100, 200, 300] };
  // Citation checks: retained text by record, canonical articles by address, and a stubbed link fetcher (no network).
  const retained: Record<string, string> = { 'public-1': 'Workers paused loading at the synthetic harbour on Tuesday morning.', 'private-1': 'The private ledger names the synthetic broker.' };
  const byAddress: Record<string, string> = { 'https://example.com/public': 'public-1', 'https://example.com/private': 'private-1' };
  let workerRevision=2, workerVersion='a'.repeat(16);
  const decidedAlerts: string[] = [], linkCalls: string[] = [];
  const app = createAppConnector({ messages: () => hubMessages, store: () => fakeStore, alerts: () => alerts, mapPictures: () => pictures,
    chart: () => async input => { chartCalls.push(input); if (chartReply instanceof Error) throw chartReply; return chartReply; },
    contributionRefusal: source => refusals.get(source) || null, researchAllowed: () => false,
    alertDecided: id => decidedAlerts.push(id),
    memoryReads: () => ({ record: async id => retained[id] ? { object: { id, revision:workerRevision, description: '' }, selectedSource:id+'-0',selectedSourceRecord:{id:id+'-0',contentHash:workerVersion,metadata:{canonicalRevisionId:'edition'}},readerSource: {revisionId:'edition', text: retained[id] } } : null,
      feedReferences: async inputs => inputs.map(input => byAddress[input.url] ? { status: 'available', objectId: byAddress[input.url] } : { status: 'missing' }) }),
    citationFetch: (async (url: string) => { linkCalls.push(url); return { response: new Response(null, { status: /gone/.test(url) ? 404 : 200 }), finalUrl: url }; }) as any });
  const operatorActor = Object.freeze({ operator: true }), agentActor = Object.freeze({ agent: true }), otherActor = Object.freeze({ other: true });
  const agent: Principal = { kind: 'agent', grantScope: 'agent:research' }, other: Principal = { kind: 'agent', grantScope: 'agent:other' };
  const gateway = new ConnectorGateway({ store, drivers: [app.driver], connection: id => id === 'godseye' ? app.connection() : null,
    authenticate: actor => actor === operatorActor ? { kind: 'operator' } : actor === agentActor ? agent : actor === otherActor ? other : null });

  await code(gateway.invoke(agentActor, 'godseye.memory.search', { query: 'synthetic' }), 'capability_disabled');
  store.setCapabilityEnabled('godseye', 'godseye.memory.read', true);
  await code(gateway.invoke(agentActor, 'godseye.memory.search', { query: 'synthetic' }), 'not_granted');
  store.setGrant(agent.grantScope, 'godseye', 'godseye.memory.read', {});
  const found = await gateway.invoke(agentActor, 'godseye.memory.search', { query: 'synthetic', limit: 10 }) as any;
  assert.equal(found.status, 'completed');
  assert.deepEqual(found.result.records.map((record: any) => record.objectId), ['public-1', 'internal-local']);
  assert.equal(lastList.policyProfile, 'investigative');
  assert.equal(lastList.modelUse,'cloud');
  assert.equal(agentMayReadRecord(fakeStore,{...objects[0],canonicalKey:'operator-entity:public-1'} as any),false);
  assert.equal(agentMayReadRecord({parentRecordPolicies:()=>{throw Object.assign(Error('budget'),{statusCode:422});}} as any,objects[0] as any),false);
  for(const objectId of ['subject-1','desk-1']){
    assert.equal((await gateway.invoke(agentActor,'godseye.memory.record',{objectId}) as any).result.record,null);
  }
  const exact=async(expectedRevision:number)=>(await gateway.invoke(agentActor,'godseye.memory.record',{objectId:'public-1',expectedRevision}) as any).result.record;
  assert.equal((await exact(2)).objectId,'public-1');
  assert.equal(await exact(1),null);
  const reports = await gateway.invoke(agentActor, 'godseye.memory.search', { query: 'x', type: 'note' }) as any;
  assert.deepEqual(lastList.subtypes, ['note']);
  assert.deepEqual(reports.result.records.map((record: any) => record.objectId), ['internal-local']);
  assert.equal((await gateway.invoke(agentActor, 'godseye.memory.record', { objectId: 'private-1' }) as any).result.record, null, 'a private record reads as absent');
  assert.equal((await gateway.invoke(agentActor, 'godseye.memory.record', { objectId: 'public-1' }) as any).result.record.text, 'Synthetic record public-1.');
  assert.equal((await gateway.invoke(agentActor, 'godseye.memory.record', { objectId: 'rejected-1' }) as any).result.record, null, 'a rejected record reads as absent');
  await code(gateway.invoke(otherActor, 'godseye.memory.record', { objectId: 'public-1' }), 'not_granted');
  await code(gateway.invoke(agentActor, 'godseye.memory.search', { query: 'x', limit: 500 }), 'invalid_input');

  // Identical channel IDs and names are not evidence of account continuity.
  let connectionOwner = 'first-session';
  const deliveries: string[] = [];
  setSharedHub({
    subscribe: () => () => undefined,
    state: (app: string) => ({ connected: app === 'discord', owner: connectionOwner }),
    groups: async () => [{ name: 'Synthetic', places: [{ name: 'updates', id: 'c1', kind: 'channel', canSend: true }] }],
    send: async (_app: string, _input: unknown, owner: string) => { deliveries.push(owner); return { id: 'fake-message' }; },
  } as any);
  store.setCapabilityEnabled('godseye', 'godseye.messages.send', true);
  store.setGrant(agent.grantScope, 'godseye', 'godseye.messages.send', {});
  const listPlaces = async () => (await gateway.invoke(agentActor, 'godseye.messages.places', {}) as any).result.places;
  const placeList = await listPlaces();
  assert.deepEqual(placeList, [{ app: 'discord', group: 'Synthetic', place: '#updates', placeId: 'c1' }]);
  const messageInput = { app: 'discord', placeId: 'c1', text: 'Synthetic only' };
  await code(gateway.invoke(agentActor, 'godseye.messages.send', { ...messageInput, destination: {} }, 'message-fake'), 'invalid_input');
  const requestMessage = async (key: string) => {
    const message = await gateway.invoke(agentActor, 'godseye.messages.send', messageInput, key) as any;
    const review = store.getApproval(message.approvalId)!;
    assert(!JSON.stringify(review.preview).includes(connectionOwner));
    return () => gateway.decide(operatorActor, message.approvalId, 'approve', review.previewDigest!);
  };
  const oldApproval = await requestMessage('message-1');
  connectionOwner = 'replacement-session';
  assert.equal(hubMessages.describe(messageInput), null);
  assert.deepEqual(await listPlaces(), placeList);
  await code(oldApproval(), 'approval_stale');
  assert.deepEqual(deliveries, []);
  const currentApproval = await requestMessage('message-2');
  assert.equal((await currentApproval() as any).status, 'approved');
  assert.deepEqual(deliveries, ['replacement-session']);
  setSharedHub(null);

  // Alerts: reading needs its own switch and grant; a proposal creates nothing until the operator approves it.
  store.setCapabilityEnabled('godseye', 'godseye.alerts.write', true);
  store.setGrant(agent.grantScope, 'godseye', 'godseye.alerts.write', {});
  await code(gateway.invoke(agentActor, 'godseye.alerts.matches', {}), 'capability_disabled');
  const proposal = { name: 'Port strikes', keywords: ['port strike'], instructions: 'Summarise what changed.' };
  await code(gateway.invoke(agentActor, 'godseye.alerts.propose', proposal), 'missing_request_key');
  const pending = await gateway.invoke(agentActor, 'godseye.alerts.propose', proposal, 'proposal-1') as any;
  assert.equal(pending.status, 'pending_approval');
  assert.equal(alerts.rules().length, 0, 'nothing exists before approval');
  const decided = await gateway.decide(operatorActor, pending.approvalId, 'approve', store.getApproval(pending.approvalId)!.previewDigest || undefined) as any;
  assert.equal(decided.status, 'approved');
  assert.equal(alerts.rules().length, 1);
  assert.equal(alerts.rules()[0].agent, 'intel-search');
  assert.equal(alerts.rules()[0].notifyAt, 'interrupt', 'an approved agent rule notifies like the operator default');
  assert.deepEqual(alerts.rules()[0].sendTo, [], 'and sends to no target until the operator adds one');
  await code(gateway.invoke(agentActor, 'godseye.alerts.propose', { name: 'Empty' }, 'proposal-2'), 'invalid_input');
  // The agent reads ranked alerts: the tier, the fixed-rule score and its reasons.
  alerts.evaluate({ articleId: 'a-1', revisionId: 'r-1', title: 'Port strike stops loading at the harbour', summary: 'Synthetic.', publisher: 'Synthetic Wire', publishedAt: new Date(Date.now() - 3_600_000).toISOString(), url: 'https://example.com/a-1', topic: null });
  store.setCapabilityEnabled('godseye', 'godseye.alerts.read', true);
  store.setGrant(agent.grantScope, 'godseye', 'godseye.alerts.read', {});
  const ranked = await gateway.invoke(agentActor, 'godseye.alerts.matches', { limit: 5 }) as any;
  assert.equal(ranked.status, 'completed');
  assert.equal(ranked.result.matches.length, 1);
  assert.equal(ranked.result.matches[0].ruleName, 'Port strikes');
  assert.ok(['interrupt', 'digest', 'log'].includes(ranked.result.matches[0].tier));
  assert.ok(ranked.result.matches[0].why.length >= 1, 'each alert says why');

  // Report drafts: an unreadable source refuses the proposal at once; nothing is saved before approval; the approved
  // draft is a Report Studio record in Memory, cited to its sources, which become its parent records.
  const kept: any[] = [];
  fakeStore.retainLibraryCapture = (envelope: any) => { kept.push(envelope); return { objectId: 'memory-report-1' }; };
  store.setCapabilityEnabled('godseye', 'godseye.reports.write', true);
  const draft = { title: 'Harbour strike brief', question: 'What changed at the harbour?', body: 'Synthetic findings. Workers paused loading on Tuesday.', sourceIds: ['public-1', 'internal-local'] };
  await code(gateway.invoke(agentActor, 'godseye.reports.draft', draft, 'report-1'), 'not_granted');
  store.setGrant(agent.grantScope, 'godseye', 'godseye.reports.write', {});
  await code(gateway.invoke(agentActor, 'godseye.reports.draft', { ...draft, sourceIds: ['private-1'] }, 'report-private'), 'invalid_input');
  await code(gateway.invoke(agentActor, 'godseye.reports.draft', { ...draft, sourceIds: ['rejected-1'] }, 'report-rejected'), 'invalid_input');
  await code(gateway.invoke(agentActor,'godseye.reports.draft',{...draft,sourceProof:[]},'report-tampered'),'invalid_input');
  const prior=await gateway.invoke(agentActor,'godseye.reports.draft',draft,'report-edition') as any;
  const proof=store.getApproval(prior.approvalId)!.previewDigest!;
  // A same-title change to a source envelope also invalidates the old review.
  sources['public-1'][0].policy={modelProcessing:'allowed',exportPolicy:'restricted'};
  await code(gateway.decide(operatorActor,prior.approvalId,'approve',proof),'approval_stale');
  assert.equal(kept.length,0);
  sources['public-1'][0].policy={modelProcessing:'allowed'};
  const drafted = await gateway.invoke(agentActor, 'godseye.reports.draft', draft, 'report-1') as any;
  assert.equal(drafted.status, 'pending_approval');
  assert.deepEqual((store.getApproval(drafted.approvalId)!.preview as any).action.sources, ['Synthetic public-1', 'Synthetic internal-local'], 'the operator sees each source by name');
  assert.equal(kept.length, 0, 'nothing is saved before approval');
  const approvedReport = await gateway.decide(operatorActor, drafted.approvalId, 'approve', store.getApproval(drafted.approvalId)!.previewDigest || undefined) as any;
  assert.equal(approvedReport.status, 'approved');
  assert.equal(kept.length, 1);
  const packet = kept[0].packet, report = JSON.parse(packet.text).content;
  assert.equal(report.kind, 'report-studio-report', 'a Report Studio report record');
  assert.deepEqual(packet.labels, ['Report Studio']);
  assert.equal(report.data.title, 'Harbour strike brief');
  assert.equal(report.data.answer, draft.body);
  assert.deepEqual(packet.metadata.parentRecordPins.map((p:any)=>[p.objectId,p.revision,p.sources[0].version]),
    [['public-1',2,'a'.repeat(16)],['internal-local',2,'a'.repeat(16)]]);
  assert.deepEqual(packet.metadata.parentRecordIds, ['public-1', 'internal-local'], 'its sources are its parent records, whose grants apply');
  assert.deepEqual(report.data.citations.map((citation: any) => [citation.provider, citation.remoteId, citation.title]), [['memory', 'public-1', 'Synthetic public-1'], ['memory', 'internal-local', 'Synthetic internal-local']]);
  assert.match(report.data.agents[0].task, /approved by the operator/);
  const readBack = decodeRetainedReport(JSON.parse(packet.text)) as any;
  assert.equal(readBack?.report?.answer, draft.body, 'Report Studio\'s library reads the draft back');
  assert.equal(packet.policy.modelProcessing, 'local_only', 'kept to models on this Mac unless the operator lets research models read reports');
  refusals.set('report-studio', 'Saving to Memory is off for Report Studio.');
  const blocked = await gateway.invoke(agentActor, 'godseye.reports.draft', draft, 'report-2') as any;
  assert.equal((await gateway.decide(operatorActor, blocked.approvalId, 'approve', store.getApproval(blocked.approvalId)!.previewDigest || undefined) as any).status, 'failed_before_send');
  assert.equal(store.getApprovalStatus(blocked.approvalId)!.failureCode, 'capability_disabled');
  assert.equal(kept.length, 1, 'the operator\'s Memory switch still applies after approval');
  refusals.clear();

  // Map pictures: an approved request waits for World Map; the agent reads its state and cannot settle it.
  store.setCapabilityEnabled('godseye', 'godseye.maps.write', true);
  store.setGrant(agent.grantScope, 'godseye', 'godseye.maps.write', {});
  const asked = await gateway.invoke(agentActor, 'godseye.maps.request', { lat: 51.95, lng: 4.14, label: 'Synthetic harbour', reason: 'Check the berths.' }, 'map-1') as any;
  assert.equal(asked.status, 'pending_approval');
  assert.equal(pictures.waiting().length, 0, 'nothing waits before approval');
  await gateway.decide(operatorActor, asked.approvalId, 'approve', store.getApproval(asked.approvalId)!.previewDigest || undefined);
  assert.equal(pictures.waiting().length, 1);
  assert.equal(pictures.waiting()[0].rangeKm, 50, 'the default range');
  const state = await gateway.invoke(agentActor, 'godseye.maps.requests', {}) as any;
  assert.equal(state.result.requests[0].status, 'waiting');
  pictures.settle(pictures.waiting()[0].id, { taken: true, recordId: 'world-map-capture:synthetic-1' });
  assert.equal((await gateway.invoke(agentActor, 'godseye.maps.requests', {}) as any).result.requests[0].recordId, 'world-map-capture:synthetic-1');
  await code(gateway.invoke(agentActor, 'godseye.maps.request', { lat: 91, lng: 0, label: 'Nowhere' }, 'map-2'), 'invalid_input');

  // Candles: Stock Desk's reader on a five-minute window; a gap in a candle drops that candle; intraday without a
  // real-time source is an empty answer with its reason, and any other failure is a provider error.
  await code(gateway.invoke(agentActor, 'godseye.market.candles', { symbol: 'AAPL' }), 'capability_disabled');
  store.setCapabilityEnabled('godseye', 'godseye.market.read', true);
  store.setGrant(agent.grantScope, 'godseye', 'godseye.market.read', {});
  const daily = await gateway.invoke(agentActor, 'godseye.market.candles', { symbol: 'aapl' }) as any;
  assert.deepEqual(daily.result.candles.map((row: any) => row.t), [1, 2], 'the candle with a missing low is left out');
  assert.equal(daily.result.symbol, 'AAPL');
  assert.equal(chartCalls[0].resolution, 'D');
  assert.equal(chartCalls[0].to % 300, 0);
  assert.equal(chartCalls[0].to - chartCalls[0].from, 183 * 86_400);
  chartReply = Object.assign(Error('No real-time source.'), { chart: 'intraday', statusCode: 404 });
  const intraday = await gateway.invoke(agentActor, 'godseye.market.candles', { symbol: 'AAPL', range: '5m' }) as any;
  assert.equal(intraday.result.candles.length, 0);
  assert.match(intraday.result.note, /real-time/i);
  chartReply = Error('socket hang up');
  await code(gateway.invoke(agentActor, 'godseye.market.candles', { symbol: 'AAPL', range: '5Y' }), 'provider_error');
  await code(gateway.invoke(agentActor, 'godseye.market.candles', { symbol: 'AAPL; DROP' }), 'invalid_input');

  // Decisions on alerts: the agent reads each alert's ID, state and latest decisions (never the operator's notes),
  // proposes decisions, and nothing changes until the operator approves; then each is the agent's in the history.
  const alertId = ranked.result.matches[0].alertId;
  assert.equal(ranked.result.matches[0].state, 'open');
  assert.equal(ranked.result.matches[0].decisions[0].actor, 'system', 'the alert\'s creation is its first history entry');
  alerts.act(alertId, 'important', { note: 'Operator note: call the harbour desk.' });
  const withNote = await gateway.invoke(agentActor, 'godseye.alerts.matches', { limit: 5 }) as any;
  assert.equal(withNote.result.matches[0].decisions[0].action, 'important');
  assert.ok(!JSON.stringify(withNote.result).includes('harbour desk'), 'the operator\'s notes stay in the app');
  const decision = { decisions: [{ alertId, action: 'handled', note: 'Same strike as the earlier report.' }] };
  await code(gateway.invoke(agentActor, 'godseye.alerts.decide', decision, 'decide-1'), 'capability_disabled');
  store.setCapabilityEnabled('godseye', 'godseye.alerts.decide', true);
  await code(gateway.invoke(agentActor, 'godseye.alerts.decide', decision, 'decide-1'), 'not_granted');
  store.setGrant(agent.grantScope, 'godseye', 'godseye.alerts.decide', {});
  await code(gateway.invoke(agentActor, 'godseye.alerts.decide', { decisions: [{ alertId: 'no-such-alert', action: 'handled' }] }, 'decide-missing'), 'invalid_input');
  await code(gateway.invoke(agentActor, 'godseye.alerts.decide', { decisions: [{ alertId, action: 'snoozed' }] }, 'decide-snooze'), 'invalid_input');
  await code(gateway.invoke(agentActor, 'godseye.alerts.decide', { decisions: [{ alertId, action: 'seen' }] }, 'decide-seen'), 'invalid_input');
  await code(gateway.invoke(agentActor, 'godseye.alerts.decide', { decisions: [{ alertId, action: 'handled' }, { alertId, action: 'dismissed' }] }, 'decide-twice'), 'invalid_input');
  const proposedDecision = await gateway.invoke(agentActor, 'godseye.alerts.decide', decision, 'decide-1') as any;
  assert.equal(proposedDecision.status, 'pending_approval');
  assert.equal(alerts.alert(alertId)!.state, 'open', 'nothing changes before approval');
  const shown = readAppApprovalPreview('godseye.alerts.decide', store.getApproval(proposedDecision.approvalId)!.preview);
  assert.ok(shown, 'the Approvals inbox can show the proposal');
  assert.equal(shown!.heading, 'Decision on an alert');
  assert.match(shown!.lists[0].items[0], /^Mark handled: Port strike stops loading at the harbour \((Interrupt|Digest|Log), Port strikes\)\. Reason: Same strike as the earlier report\.$/);
  assert.equal(readAppApprovalPreview('godseye.alerts.decide', { action: { kind: 'alert-decisions', recordedAs: 'x', decisions: [{ title: 'T', ruleName: 'R', tier: 'loud', action: 'handled', note: '', until: null }] } }), null, 'an unknown tier is refused, not shown');
  const approvedDecision = await gateway.decide(operatorActor, proposedDecision.approvalId, 'approve', store.getApproval(proposedDecision.approvalId)!.previewDigest || undefined) as any;
  assert.equal(approvedDecision.status, 'approved');
  assert.equal(alerts.alert(alertId)!.state, 'handled');
  const latest = alerts.history(alertId, 1)[0];
  assert.deepEqual([latest.action, latest.actor, latest.detail], ['handled', 'agent', 'Same strike as the earlier report.'], 'recorded as the agent\'s decision, with its reason');
  assert.deepEqual(decidedAlerts, [alertId], 'the alert\'s Memory record is refreshed');
  const pastSnooze = await gateway.invoke(agentActor, 'godseye.alerts.decide', { decisions: [{ alertId, action: 'snoozed', until: '2020-01-01T00:00:00Z' }] }, 'decide-past') as any;
  assert.equal((await gateway.decide(operatorActor, pastSnooze.approvalId, 'approve', store.getApproval(pastSnooze.approvalId)!.previewDigest || undefined) as any).status, 'failed_before_send');
  assert.equal(alerts.alert(alertId)!.state, 'handled', 'a snooze time that has passed changes nothing');

  // Citation checks: verdicts only. A quote is looked up only in records an agent may read; the source text, the place
  // it was found and the site's reason never reach the agent.
  const citationInput = { citations: [
    { url: 'https://example.com/public', quotes: ['paused loading at the synthetic harbour'] },
    { url: 'https://example.com/public', quotes: ['loading stopped for a month at the harbour'] },
    { url: 'https://example.com/private', quotes: ['names the synthetic broker'] },
    { url: 'https://example.com/gone' },
  ] };
  await code(gateway.invoke(agentActor, 'godseye.citations.check', citationInput), 'capability_disabled');
  store.setCapabilityEnabled('godseye', 'godseye.citations.read', true);
  await code(gateway.invoke(agentActor, 'godseye.citations.check', citationInput), 'not_granted');
  store.setGrant(agent.grantScope, 'godseye', 'godseye.citations.read', {});
  workerRevision=1;
  const stale=await gateway.invoke(agentActor,'godseye.citations.check',{citations:[citationInput.citations[0]],links:false}) as any;
  assert.equal(stale.result.checks[0].quote,'no-source-text');
  workerRevision=2; workerVersion='b'.repeat(16);
  const substituted=await gateway.invoke(agentActor,'godseye.citations.check',{citations:[citationInput.citations[0]],links:false}) as any;
  assert.equal(substituted.result.checks[0].quote,'no-source-text');
  workerVersion='a'.repeat(16);
  const checked = await gateway.invoke(agentActor, 'godseye.citations.check', citationInput) as any;
  assert.equal(checked.status, 'completed');
  assert.deepEqual(checked.result.checks.map((check: any) => [check.quote, check.link]), [['exact', 'ok'], ['not-found', 'ok'], ['no-source-text', 'ok'], ['no-quote', 'broken']]);
  assert.equal(checked.result.checks[3].status, 404);
  assert.equal(checked.result.summary.exact, 1);
  const wire = JSON.stringify(checked.result);
  assert.ok(!wire.includes('Tuesday morning') && !wire.includes('ledger') && !wire.includes('context') && !wire.includes('"start"'), 'no source text or position reaches the agent');
  assert.ok(linkCalls.every(url => url.startsWith('https://example.com/')), 'only the cited addresses are asked');
  await code(gateway.invoke(agentActor, 'godseye.citations.check', { citations: [{ url: 'javascript:alert(1)' }] }), 'invalid_input');
  await code(gateway.invoke(agentActor, 'godseye.citations.check', { citations: Array.from({ length: 21 }, (_, index) => ({ url: `https://example.com/${index}` })) }), 'invalid_input');
  await code(gateway.invoke(agentActor, 'godseye.citations.check', { citations: [{ url: 'https://example.com/a', quotes: ['short'] }] }), 'invalid_input');

  const outcomes = store.listAudit().map(row => row.summary);
  assert.ok(outcomes.some(summary => /godseye\.memory\.search · completed/.test(summary)));
  assert.ok(outcomes.some(summary => /godseye\.alerts\.propose · pending_approval/.test(summary)));
  assert.ok(outcomes.some(summary => /godseye\.alerts\.propose · approved/.test(summary)));
} finally { store.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
console.log('godseye app connector: switch, grant, read rule, approvals, alert decisions, report drafts, map pictures, candles, citation checks and audit pass');
