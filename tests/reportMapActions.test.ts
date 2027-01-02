
import assert from 'node:assert/strict';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
import { assertShareableText, publicReportLink } from '../src/features/report-studio/contracts/reportLinks';
import { MAP_REPORT_DEVICE_SCOPE, requireLocalStudioAction, retainStudioReport } from '../src/features/report-studio/runtime/reportMemory';
import { requireReportAction } from '../src/features/report-studio/runtime/reportActions';
import { prepareReportContext, reportHandoffRecords } from '../src/features/report-studio/runtime/reportContext';
import { isMapReport, requireIndependentChat, requireIndependentContext } from '../src/features/report-studio/contracts/reportScope';
import { reportForModel } from '../src/features/report-studio/runtime/reportAssist';
import { confirmedCardCode } from '../src/features/report-studio/runtime/reportCard';
import { reportHtml, reportAgentBrief, reportGrokBotText, reportMessageMarkdown, reportPublicSources } from '../src/features/report-studio/runtime/reportPublish';
import { postPictures, postPictureBlob } from '../src/features/report-studio/runtime/reportPost';
import { reportMapPolicy } from '../src/features/report-studio/server/reportMapPolicy';
import type { MemoryRecord } from '../src/platform/memory/server/recordDetail';
import { situationWatchSchema } from '../src/features/world-map/ui/situation';
import { bindWorldMapReport, situationReport } from '../src/features/world-map/ui/situationReport';
import { situationCardScene } from '../src/features/world-map/widgets/situationCardScene';
import { WORLD_SCENE_KEY } from '../src/features/world-map/ui/worldScenes';
import { worldViewChangedAt, worldViewSourceId, worldViewItem, WORLD_VIEWS_FEATURE, SENT_KEY } from '../src/features/world-map/ui/worldViewsMemory';

// One test-only source. Only record and source-data reads are supported.
const stamp = '2026-12-26T14:00:00.000Z', at = Date.parse(stamp);
const scene = {
  version: 2 as const, id: crypto.randomUUID(), name: 'Port report', camera: null, layers: {}, cameras: [], savedAt: stamp,
  watch: situationWatchSchema.parse({ createdAt: stamp, question: 'Did the ferry arrive?', answer: 'no', checkedAt: stamp,
    area: { west: 170, east: -172, north: -15, south: -19 }, words: [], verified: [
      { id: 'ferry', title: 'Ferry delayed', at: stamp, url: 'https://example.org/ferry' },
    ] }),
};
const id = 'wmobj_' + '8'.repeat(24), hash = 'a'.repeat(64), sourceId = worldViewSourceId(scene.id);
const policy = { version: 1, approvedBy: 'server_policy_v1', approvedAt: stamp, retention: 'indefinite',
  sensitivity: 'internal', modelProcessing: 'local_only', exportPolicy: 'restricted', allowedApplications: [WORLD_VIEWS_FEATURE] };
const source = {
  id: sourceId, sourceKind: 'app_data', sourceApp: WORLD_VIEWS_FEATURE, sensitivity: 'internal', contentHash: hash,
  quarantineStatus: 'clear', metadata: { recordType: 'app_snapshot', policyEnvelope: policy },
};
const detail = {
  object: { id, displayLabel: 'Port report', revision: 4, subtype: 'app_snapshot', sensitivity: 'internal', reviewStatus: 'unreviewed',
    quarantineStatus: 'clear', deletedAt: null as string | null,
    metadata: { sourceApp: WORLD_VIEWS_FEATURE, originSourceId: sourceId, librarySourceRevision: hash, payloadNamespace: 'saved-file-' + hash } },
  selectedSource: sourceId, selectedSourceRecord: source, sources: [{ source }], sourceHasMore: false,
};
const payload = { feature: WORLD_VIEWS_FEATURE, ...worldViewItem(scene) };
const previousFetch = globalThis.fetch, storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const store = new Map([
  [WORLD_SCENE_KEY, JSON.stringify([scene])],
  [SENT_KEY, JSON.stringify([scene.id, scene.id + '#' + worldViewChangedAt(scene) + ':' + id, scene.id + '~' + 'e'.repeat(64)])],
]);
let reads = 0;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => store.get(key) ?? null } });
globalThis.fetch = async (value, init) => {
  assert.equal(init?.cache, 'no-store');
  const base = '/api/world-memory/records/' + id, url = String(value);
  if (url === base) return Response.json(detail);
  assert.ok(url.startsWith(base + '/source-data?'), 'No outbound requests are permitted by this fixture');
  reads++;
  return Response.json(payload);
};
try {
  const signal = new AbortController().signal;
  const bound = await bindWorldMapReport(situationReport(scene, [], undefined, new Date(at)), signal);
  const report = studioReportSchema.parse({ version: 1, id: crypto.randomUUID(), title: bound.title, question: bound.question,
    answer: bound.markdown, mapEvidence: bound.mapEvidence, citations: bound.citations, createdAt: at, updatedAt: at });
  // A producer-only source allows an explicitly selected local draft.
  // Staging it first would intersect the grants down to zero readers.
  let writes = 0;
  const transport = {
    readMapSources: globalThis.fetch,
    write: async () => { writes++; throw Error('fixture delivery'); },
    retainOriginal: async () => { throw Error('Unexpected standalone upload'); },
  };
  const saveNew = () => retainStudioReport(report, transport, signal, at, null);
  await assert.rejects(saveNew(), { message: MAP_REPORT_DEVICE_SCOPE });
  policy.allowedApplications.push('report-studio');
  await assert.rejects(saveNew(), { message: MAP_REPORT_DEVICE_SCOPE });
  policy.allowedApplications.push('files');
  detail.object.revision++;
  await assert.rejects(saveNew(), /changed or is unavailable/);
  detail.object.revision--;
  assert.equal(writes, 0);
  await assert.rejects(saveNew(), /fixture delivery/);
  assert.equal(writes, 1);
  policy.allowedApplications.splice(1);
  globalThis.fetch = async () => Response.json({ state: 'absent', error: 'Denied edition' }, { status: 403 });
  await assert.rejects(requireLocalStudioAction(report, 'local', signal), /Denied edition/);
  globalThis.fetch = transport.readMapSources;
  const card = postPictures(report)[0];
  assert.ok(card?.kind === 'drawing');
  assert.equal(await confirmedCardCode(report, card.code, signal), card.code);
  assert.match(card.code, /Operator’s saved link/, 'a noncanonical mark carries operator provenance into the picture');
  // An imported document can edit the receipt AND generate a fresh drawing.
  // It cannot authenticate a historical feed. Only its actual citations and
  // the saved watch, including the saved time, belong on the picture.
  const links = Array.from({ length: 12 }, (_, i) => ({
    id: 'C' + (i + 3), provider: 'news' as const, remoteId: 'public-' + i,
    title: 'Another topic ' + i, url: 'https://example.org/other/' + i,
  }));
  const receipt = { ...bound.mapEvidence.card!, at: Date.parse('2034-08-14T00:00:00Z'), totalReported: 5000,
    reportedCitations: links.map(row => row.id) };
  const authored = situationCardScene({ name: scene.name, watch: scene.watch, changedAt: worldViewChangedAt(scene),
    report: { ...receipt, reported: links.map(row => ({ citation: row.id, title: row.title })) } }).split('\n')[1];
  const imported = { ...report, answer: report.answer.replace(card.code, authored), citations: [...report.citations, ...links],
    mapEvidence: { ...bound.mapEvidence, card: receipt } };
  const rebuilt = await confirmedCardCode(imported, authored, signal);
  assert.doesNotMatch(rebuilt, /5000<\/strong>|2034|Feed snapshot/);
  assert.match(rebuilt, /12<\/strong> other citations/);
  assert.match(rebuilt, /Cited by report[\s\S]*Another topic 0/);
  assert.match(rebuilt, /Saved 26 Dec 2026/);
  await assert.rejects(confirmedCardCode(imported, authored.replace('>12</strong>', '>5000</strong>'), signal), /verified/);
  const unsafe = imported.citations.map(row => row.id === links[0].id ? { ...row, url: 'https://example.org/?api_key=fixture' } : row);
  await assert.rejects(confirmedCardCode({ ...imported, citations: unsafe }, authored, signal), /verified/);
  const changed = card.code.replace('>No<', '>Yes<');
  assert.notEqual(changed, card.code);
  await assert.rejects(confirmedCardCode(report, changed, signal), /verified/);
  const modified = { ...report, answer: report.answer.replace(card.code, changed) };
  await assert.rejects(requireReportAction(modified, 'local'), /verified/);
  await assert.rejects(postPictureBlob(modified, postPictures(modified)[0], signal), /verified/);
  await assert.rejects(confirmedCardCode({ ...report, mapEvidence: undefined }, card.code, signal), /verified/);
  const missing = { ...report, mapEvidence: undefined };
  assert.deepEqual(reportHandoffRecords(missing), [], 'a saved map citation without its pin cannot fall back to latest');
  const saved = report.citations.find(row => row.provider === 'memory')!;
  const picture = { id: 'C5', provider: 'memory' as const, title: 'World Map capture · 800 × 450 pixels',
    remoteId: 'wmobj_' + 'a'.repeat(24) };
  const picturePin = { objectId: picture.remoteId, revision: 3,
    sources: [{ sourceId: 'wm_app_data_world-map-captures_map-capture:' + crypto.randomUUID(), version: 'b'.repeat(64) }] };
  const withPicture = { ...report, citations: [picture, ...report.citations] };
  assert.deepEqual(reportHandoffRecords(withPicture), [], 'missing capture source refuses the whole set');
  assert.deepEqual(reportHandoffRecords({ ...withPicture, mapEvidence: {
    ...bound.mapEvidence, parents: [...bound.mapEvidence.parents, picturePin] } }), [
    { id: picture.remoteId, displayLabel: picture.title, revision: 3, sources: picturePin.sources },
    { id, displayLabel: saved.title, revision: 4, sources: [{ sourceId, version: hash }] },
  ]);
  assert.deepEqual(reportHandoffRecords({ ...missing, answer: 'Regular report', citations: [{ ...saved, title: 'Ordinary record' }] }),
    [{ id, displayLabel: 'Ordinary record' }]);
  await assert.rejects(requireReportAction(missing, 'outbound'));
  await assert.rejects(reportForModel(missing));
  await requireReportAction(report, 'local');
  await assert.rejects(requireReportAction(report, 'outbound'), /local use/);
  await assert.rejects(reportForModel(report), /cloud model/);
  const server = reportMapPolicy(async key => key === id ? detail as unknown as MemoryRecord : null);
  await assert.rejects(requireReportAction(report, 'outbound', signal, server), /local use/);
  policy.exportPolicy = 'allowed';
  await requireReportAction(report, 'outbound', signal, server);
  const article = { articleId: 'news_article_a', revisionId: 'news_revision_a' };
  const grant = reportMapPolicy(async () => detail as unknown as MemoryRecord, () => [
    { ...article, url: 'https://example.org/ferry', title: 'Ferry delayed', publisher: 'Wire', publishedAt: stamp },
  ]);
  await grant(bound.mapEvidence.parents, 'outbound', signal, [article]);
  await assert.rejects(grant(bound.mapEvidence.parents, 'outbound', signal, [{ ...article, revisionId: 'replaced' }]), /article changed/);
  await assert.rejects(server(bound.mapEvidence.parents, 'outbound', signal, [article]), /article changed/);
  await assert.rejects(reportForModel(report));
  policy.modelProcessing = 'allowed';
  await assert.rejects(grant(bound.mapEvidence.parents, 'model', signal, [{ ...article, articleId: 'other' }]), /article changed/);
  await assert.rejects(requireReportAction(modified, 'outbound'), /verified/);
  await assert.rejects(reportForModel(modified), /verified/);
  const edit = await reportForModel(report);
  assert.deepEqual(edit.mapPins, bound.mapEvidence.parents);
  // Even a currently permitted source cannot become an untracked descendant.
  // In particular the initial Ask has no previous chat or conversation id.
  assert.equal(report.conversationId, undefined);
  assert.throws(() => prepareReportContext(report), /Chat follow-ups/);
  assert.throws(() => prepareReportContext({ report }), /Chat follow-ups/);
  assert.throws(() => prepareReportContext({ data: { content: { data: report } } }), /Chat follow-ups/);
  assert.throws(() => prepareReportContext(missing), /Chat follow-ups/);
  assert.throws(() => prepareReportContext(edit), /Chat follow-ups/);
  await assert.rejects(reportForModel(report, 'other'), /edit another item/);
  const ordinary = { ...missing, answer: 'A separate report.', citations: [] };
  assert.equal(isMapReport(ordinary), false);
  assert.equal((await reportForModel(ordinary, 'other')).answer, ordinary.answer);
  assert.ok(prepareReportContext(ordinary)?.chunks[0].includes(ordinary.answer));
  const conversationId = crypto.randomUUID();
  const rows = [{ ...ordinary, conversationId }, { ...report, conversationId }];
  assert.throws(() => requireIndependentChat(rows, conversationId), /Chat follow-ups/);
  assert.doesNotThrow(() => requireIndependentChat(rows, crypto.randomUUID()));
  for (const use of ['agent', 'email'] as const) {
    assert.throws(() => requireIndependentContext(report, use), /drafts cannot recheck/);
    assert.doesNotThrow(() => requireIndependentContext(ordinary, use));
  }
  const before = reads;
  policy.exportPolicy = 'prohibited';
  for (const action of ['local', 'outbound', 'model'] as const) {
    await assert.rejects(requireReportAction(report, action));
    await assert.rejects(requireReportAction(report, action, signal, server));
  }
  await assert.rejects(confirmedCardCode(report, card.code, signal));
  await assert.rejects(postPictureBlob(report, card, signal));
  assert.equal(reads, before, 'withdrawal prevents even a data read, including after an earlier valid preview');
  policy.exportPolicy = 'allowed';
  detail.object.revision++;
  await assert.rejects(requireReportAction(report, 'local'));
  await assert.rejects(confirmedCardCode(report, card.code, signal));
  const original = crypto.randomUUID();
  for (const target of ['api/workspace/originals/', '/api/workspace/./originals/', '/api/workspace/sub/../originals/',
    '&#47;api&#47;workspace&#47;originals&#47;', '&sol;api&sol;workspace&sol;originals&sol;', '%2fapi%2Fworkspace%2foriginals%2f',
    'https://example.org/api/workspace/%2e/originals/', '/api/workspace/originals/']) {
    const url = target + original + '/content';
    assert.equal(publicReportLink(url), undefined);
    assert.throws(() => assertShareableText(url));
    const message = { ...report, answer: 'A note\n\n![map](' + url + ')\n\n' + url, citations: [
      { ...report.citations[0], title: 'Link ' + url, url, image: url },
    ] };
    const outputs = [await reportHtml(message), reportMessageMarkdown(message.answer), reportGrokBotText(message, ''),
      reportAgentBrief(message, ''), JSON.stringify(reportPublicSources(message))];
    for (const output of outputs) {
      assert.ok(!output.includes(original), target);
      assert.doesNotMatch(output, /workspace\/originals/);
    }
  }
} finally {
  globalThis.fetch = previousFetch;
  if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
}
console.log('Report actions: canonical card reconstruction, local, outbound and model policy, changed sources and normalized local paths.');
