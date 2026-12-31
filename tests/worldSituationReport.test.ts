import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generatedImageUrl } from '../src/shared/generatedImageUrl';
import { appDataSourceId } from '../src/platform/memory/adapter/appDataAdapter';
import { worldViewItem, WORLD_VIEWS_FEATURE, worldViewSourceId, worldViewChangedAt, SENT_KEY } from '../src/features/world-map/ui/worldViewsMemory';
import { WORLD_SCENE_KEY } from '../src/features/world-map/ui/worldScenes';
import { reportAgentBrief, reportGrokBotText, reportHtml, reportMessageMarkdown, reportPlainText } from '../src/features/report-studio/runtime/reportPublish';
import { reportAssistText, reportForAssist, reportForModel } from '../src/features/report-studio/runtime/reportAssist';
import { postPictures, postPictureBlob, reportThread } from '../src/features/report-studio/runtime/reportPost';
import { reportOfficeContent } from '../src/features/report-studio/runtime/reportOffice';
import { mapPreviewPool } from '../src/features/report-studio/runtime/reportMapPreview';
import { studioReportFileItem } from '../src/features/report-studio/runtime/reportMemory';
import { importReportText } from '../src/features/report-studio/runtime/importReport';
import { MAP_ARTICLE_ROUTE, type MapArticle, type MapArticleRecord } from '../src/features/report-studio/contracts/reportArticles';
import { requireReportAction } from '../src/features/report-studio/runtime/reportActions';
import { confirmedCardCode } from '../src/features/report-studio/runtime/reportCard';
import { checkedReportSnapshot } from '../src/features/world-map/ui/situationReportSources';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
import { mapPictureCitation, readReportMapPicture, readSavedMapPicture } from '../src/features/report-studio/runtime/reportMapPictures';
import { MAP_CAPTURE_FEATURE, mapCaptureRecord } from '../src/features/world-map/ui/mapCapture';
import { situationWatchSchema, toggleVerified } from '../src/features/world-map/ui/situation';
import { bindWorldMapReport, mapPictureReport, reportFromSnapshot, snapshotSituation, situationReport, situationStories } from '../src/features/world-map/ui/situationReport';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

// Synthetic source versions and one local PNG. No live profile, network or model.
const at = Date.parse('2026-12-27T12:00:00Z');
const watch = situationWatchSchema.parse({
  question: 'Is the port closed?', words: ['port'], createdAt: new Date(at).toISOString(), verified: [],
  area: { west: 179, east: -179, north: -16, south: -18 },
});
const point = (id: string, extras: Partial<NewsGeoPoint> = {}) => ({
  id, title: 'Port update', summary: 'Port report', source: 'Wire + 1', sourceNames: ['Wire', 'Other'],
  timestamp: at, recordDate: '2026-12-26', url: `https://example.org/${id}`, lat: -17, lng: -179.5,
  sourceType: 'unified-news', locationName: 'Harbour', geoPrecision: 'city', ...extras,
} as NewsGeoPoint);
const checked = point('first', { title: 'Port closed', canonicalArticleId: 'news_article_a', canonicalRevisionId: 'revision_1' });
const corrected = point('first', { title: 'Port reopened', canonicalArticleId: 'news_article_a', canonicalRevisionId: 'revision_2' });
const marked = toggleVerified(watch, checked, new Date(at));
const scene = {
  id: crypto.randomUUID(), name: 'Harbour [C777]', version: 2 as const, watch: marked,
  camera: null, layers: {}, cameras: [], savedAt: new Date(at).toISOString(),
};
const rows = [
  point('outside', { lng: -120 }), point('private', { privateSourceType: 'email' }),
  point('pin', { pinned: true, url: undefined }), point('undated', { recordDate: null, timestamp: at }),
  point('unsafe', { title: 'Port [C789] ![extra](https://example.org/picture)', url: 'https://example.org/?api_key=fixture', recordDate: '2026-12-23' }),
  point('older', { recordDate: '2026-12-25', timestamp: at + 5000, geoMethod: 'manual-pin', pinned: true }),
  corrected, checked,
];
assert.deepEqual(situationStories(rows, watch, 12, at).map(item => item.id), ['first', 'first', 'older', 'unsafe', 'undated']);
const draft = situationReport(scene, rows, undefined, new Date(at));
assert.match(draft.markdown, /4 reported stories · 1 operator check\./);
const unreviewed = situationReport({ ...scene, watch }, [corrected], undefined, new Date(at));
assert.match(unreviewed.markdown, /1 reported story · 0 operator checks\./);
assert.deepEqual(draft.citations.map(item => item.remoteId), ['news_article_a', 'news_article_a', 'older', 'unsafe', 'undated']);
assert.equal(draft.citations[0].author, 'Wire');
assert.equal(draft.citations[0].date, '2026-12-26');
assert.equal(draft.citations[3].url, undefined);
assert.equal(draft.citations[4].date, undefined);
assert.doesNotMatch(draft.markdown, /\[C(?:777|789)\]|!\[extra\]|api_key/);
assert.match(draft.markdown, /Verified\.\*\* Port closed/);
assert.match(draft.markdown, /Reported in the area[\s\S]*Port reopened/);
assert.equal(draft.markdown.match(/Port closed/g)?.length, 1);
assert.match(draft.markdown, /pinned by the operator/);
assert.match(draft.markdown, /18\.000° S.*179\.000° E.*179\.000° W across the date line/);
assert.match(draft.markdown, /revision_1[\s\S]*revision_2/);
assert.deepEqual(situationStories(rows, watch, -2, at), []);
const agedOut = situationReport(JSON.parse(JSON.stringify(scene)), [], undefined, new Date(at));
assert.equal(agedOut.citations[0].date, '2026-12-26', 'publication date survives an article aging out');
assert.equal(agedOut.citations[0].author, 'Wire');
assert.match(agedOut.markdown, /Harbour, city level/);
assert.equal(agedOut.articles[0].canonicalRevisionId, 'revision_1');
const unknown = toggleVerified(watch, point('no-date', { recordDate: null }), new Date(at));
assert.equal(situationReport({ ...scene, watch: unknown }, []).citations[0].date, undefined, 'checked time is not a publication date');
assert.match(situationReport(scene, Array.from({ length: 14 }, (_, i) => point(String(i))), undefined, new Date(at)).markdown, /12 of 14/);

const originalId = crypto.randomUUID(), recordId = 'wmobj_' + '8'.repeat(24);
const view = { camera: { lat: -17, lng: 179.5, range: 14_000 }, layers: ['Ships'], look: 'Night', frame: '16:9' as const, mapTime: '2026-12-20T08:00:00Z' };
const picture = { originalId, recordId, capturedAt: at, width: 1, height: 1, view };
const snapshot = snapshotSituation(scene, [checked], at);
const report = reportFromSnapshot(snapshot, picture);
const url = `/api/workspace/originals/${originalId}/content`;
assert.equal(report.citations[0].remoteId, recordId);
assert.equal(report.citations[0].image, url);
assert.equal(report.citations[0].provider, 'memory');
assert.ok(report.markdown.includes(url));
assert.match(mapPictureReport(picture).markdown, /Camera centre -17\.0000, 179\.5000.*14 km/);
assert.match(mapPictureReport(picture).markdown, /16:9 frame/);
assert.match(report.markdown, /Map replay changes the picture only/);
studioReportSchema.parse({ version: 1, id: crypto.randomUUID(), answer: report.markdown, title: report.title, question: report.question,
  citations: report.citations, createdAt: at, updatedAt: at });
assert.equal(generatedImageUrl(url), null, 'model and research prose cannot load workspace originals');
assert.equal(mapPictureCitation(url, draft.citations), undefined);
assert.equal(mapPictureCitation(url + '?download=1', report.citations), undefined);
assert.equal(mapPictureCitation(url, [{ ...report.citations[0], provider: 'news' }]), undefined);

const bytes = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
const id = `map-capture:${crypto.randomUUID()}`, sourceId = appDataSourceId(MAP_CAPTURE_FEATURE, id);
const item = mapCaptureRecord(id, view, { width: 1, height: 1, fileName: 'map.png' },
  { id: originalId, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, at).item;
const sceneRecordId = 'wmobj_' + '7'.repeat(24), viewId = worldViewSourceId(scene.id);
function detail(record: string, sourceId: string, app: string, type: string) {
  const hash = (app === WORLD_VIEWS_FEATURE ? 'a' : 'b').repeat(64);
  const source = {
    id: sourceId, sourceKind: 'app_data', sourceApp: app, sensitivity: 'internal', contentHash: hash,
    quarantineStatus: 'clear', metadata: { recordType: type, originalId,
      policyEnvelope: { version: 1, approvedBy: 'server_policy_v1', approvedAt: new Date(at).toISOString(), allowedApplications: [app],
        sensitivity: 'internal', retention: 'indefinite', exportPolicy: 'restricted', expiresAt: null as string | null } },
  };
  return {
    object: { id: record, displayLabel: 'World Map', revision: 7, subtype: type, sensitivity: 'internal', reviewStatus: 'unreviewed',
      quarantineStatus: 'clear', deletedAt: null as string | null,
      metadata: { sourceApp: app, originSourceId: sourceId, originalId, librarySourceRevision: hash, payloadNamespace: 'saved-file-' + hash } },
    selectedSource: source.id, selectedSourceRecord: source, sources: [{ source }], sourceHasMore: false,
    sourceFile: { id: originalId, bytes: bytes.length, sha256: item.content.originalSha256, mimeType: 'image/png', trashedAt: null as string | null },
  };
}
const capture = detail(recordId, sourceId, MAP_CAPTURE_FEATURE, 'map_capture');
const savedView = detail(sceneRecordId, viewId, WORLD_VIEWS_FEATURE, 'app_snapshot');
const viewPayload = { feature: WORLD_VIEWS_FEATURE, ...worldViewItem(scene) };
const payload = { feature: MAP_CAPTURE_FEATURE, ...item };
const previousFetch = globalThis.fetch, previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let originals = 0, reads = 0;
let onStream: (() => void) | undefined;
const original: MapArticle = { articleId: 'news_article_a', revisionId: 'revision_1', title: 'Port closed',
  url: 'https://example.org/first', publisher: 'Wire', publishedAt: '2026-12-26' };
const correction = { ...original, title: 'Port reopened', revisionId: 'revision_2' };
let available: MapArticle[] = [original];
const articleRequests: MapArticleRecord[][] = [];
const store = new Map([
  [WORLD_SCENE_KEY, JSON.stringify([scene])],
  [SENT_KEY, JSON.stringify([scene.id, scene.id + '#' + worldViewChangedAt(scene) + ':' + sceneRecordId, scene.id + '~' + 'e'.repeat(64)])],
]);
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => store.get(key) ?? null } });
globalThis.fetch = async (location, init) => {
  assert.equal(init?.cache, 'no-store');
  const path = String(location);
  if (path === MAP_ARTICLE_ROUTE) {
    assert.equal(init?.method, 'POST');
    const { records } = JSON.parse(String(init?.body)) as { records: MapArticleRecord[] };
    assert.ok(records.length <= 36 && records.every(row => Object.keys(row).sort().join() === 'articleId,revisionId'));
    articleRequests.push(records);
    return Response.json({ items: available.filter(item => records.some(row => row.revisionId === item.revisionId && row.articleId === item.articleId)) });
  }
  for (const [record, body] of [[capture, payload], [savedView, viewPayload]] as const) {
    const endpoint = '/api/world-memory/records/' + record.object.id;
    if (path === endpoint) { reads++; return Response.json(record); }
    if (path.startsWith(endpoint + '/source-data?')) {
      const params = new URLSearchParams(path.split('?')[1]);
      assert.equal(params.get('sourceId'), record.selectedSource);
      assert.equal(params.get('namespace'), record.object.metadata.payloadNamespace);
      return Response.json(body);
    }
  }
  assert.equal(location, url);
  originals++;
  onStream?.();
  return new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) } });
};
try {
  const signal = new AbortController().signal;
  const bound = await bindWorldMapReport(report, signal);
  assert.match(bound.markdown, /```godseye-scene[\s\S]*data-scene-world-land/);
  assert.match(bound.markdown, /Saved situation .*revision 7 \[C3\]/);
  assert.equal(bound.citations[2].remoteId, sceneRecordId);
  assert.deepEqual(bound.mapEvidence.parents.map(pin => pin.objectId), [recordId, sceneRecordId]);
  assert.equal(bound.mapEvidence.articles[0].canonicalRevisionId, 'revision_1');
  assert.deepEqual(articleRequests, [[{ articleId: original.articleId, revisionId: original.revisionId }]],
    'one check by exact ID only, including for an article no longer in the live feed');
  const studio = studioReportSchema.parse({ version: 1, id: crypto.randomUUID(), answer: bound.markdown,
    title: report.title, question: report.question, citations: bound.citations, mapEvidence: bound.mapEvidence, createdAt: at, updatedAt: at });
  await requireReportAction(studio, 'local');
  const accessible = await bindWorldMapReport(agedOut, signal);
  assert.match(accessible.markdown, /Verified\.\*\* Port closed/, 'a still-public exact edition is kept even outside the map cache');
  available = [correction];
  const revised = await bindWorldMapReport(draft, signal);
  // The corrected edition and the two safe public links remain. The unsafe
  // link and the withdrawn edition must not contribute to the summary.
  assert.match(revised.markdown, /3 reported stories · 0 operator checks\./);
  assert.match(revised.markdown, /Earlier operator check[\s\S]*unavailable or changed/);
  assert.doesNotMatch(JSON.stringify(revised), /Port closed|revision_1/);
  assert.match(revised.markdown, /Reported in the area[\s\S]*Port reopened/);
  assert.deepEqual(revised.mapEvidence.card?.omittedChecks, [0]);
  assert.deepEqual(revised.mapEvidence.card?.checkedCitations, []);
  assert.deepEqual(revised.mapEvidence.articles.map(row => row.canonicalRevisionId), ['revision_2']);
  assert.match(revised.markdown, /feed link, no retained article revision/);
  await requireReportAction({ ...revised, answer: revised.markdown }, 'local');
  assert.equal(scene.watch.verified[0].title, 'Port closed', 'the original decision remains intact');
  const shown = postPictures(studio).find(item => item.kind === 'drawing');
  assert.ok(shown?.kind === 'drawing');
  await assert.rejects(confirmedCardCode(studio, shown.code, signal), /article changed/);
  await assert.rejects(postPictureBlob(studio, shown, signal), /article changed/);
  await assert.rejects(requireReportAction(studio, 'local', signal), /article changed/);
  // A permissive map grant alone cannot authorize a withdrawn article.
  const policies = [capture.selectedSourceRecord.metadata.policyEnvelope, savedView.selectedSourceRecord.metadata.policyEnvelope];
  for (const policy of policies) Object.assign(policy, { exportPolicy: 'allowed', modelProcessing: 'allowed' });
  await assert.rejects(requireReportAction(studio, 'outbound', signal), /article changed/);
  await assert.rejects(reportForModel(studio), /article changed/);
  for (const policy of policies) Object.assign(policy, { exportPolicy: 'restricted', modelProcessing: undefined });
  available = [];
  const withheld = await bindWorldMapReport(agedOut, signal);
  assert.doesNotMatch(JSON.stringify(withheld), /Port closed|revision_1|news_article_a|example\.org\/first/);
  assert.equal(withheld.citations.length, 1);
  await requireReportAction({ ...withheld, answer: withheld.markdown }, 'local');
  const legacy = { ...scene, watch: { ...scene.watch, verified: [
    { id: 'saved-link', title: 'Local check', at: new Date(at).toISOString(), url: 'https://example.org/saved' },
    { id: 'unknown', title: 'Unresolved source', at: new Date(at).toISOString() },
    { ...scene.watch.verified[0], canonicalRevisionId: undefined, note: 'Withdrawn quote' },
  ] } };
  const selected = await checkedReportSnapshot(snapshotSituation(legacy, [], at), signal);
  const note = reportFromSnapshot(selected.selected, undefined, selected);
  assert.match(note.markdown, /Operator check\.\*\* Local check.*operator’s saved link/);
  assert.doesNotMatch(note.markdown, /Port closed|Withdrawn quote|Unresolved source/);
  assert.deepEqual(selected.omittedChecks.map(mark => mark.index), [1, 2]);
  available = [{ ...original, title: 'Unrelated edition' }];
  assert.doesNotMatch(JSON.stringify(await bindWorldMapReport(agedOut, signal)), /Port closed|Unrelated edition/);
  available = [original];
  const assist = reportForAssist(studio), redacted = reportAssistText(studio.answer);
  assert.equal(assist.answer, redacted.text);
  assert.equal(JSON.stringify(assist).includes(originalId), false);
  assert.equal(redacted.restore(assist.answer + '\n\nA change.'), studio.answer + '\n\nA change.');
  assert.notEqual(redacted.text, reportAssistText(studio.answer.replace(originalId, crypto.randomUUID())).text);
  const memory = studioReportFileItem(studio).memoryContract;
  assert.deepEqual(memory?.parentRecordIds, [recordId, sceneRecordId]);
  assert.deepEqual(memory?.parentRecordPins, bound.mapEvidence.parents);
  assert.deepEqual(importReportText(JSON.stringify(studio)).mapEvidence, studio.mapEvidence);
  assert.equal(studioReportFileItem({ ...studio, mapEvidence: undefined }).memoryContract?.parentRecordIds, undefined,
    'model-supplied citation IDs never become parent grants');
  assert.equal(mapPictureCitation(url, report.citations), undefined);
  assert.equal(mapPictureCitation(url, [{ ...report.citations[0], provider: 'news' }], studio.mapEvidence), undefined);
  const ref = mapPictureCitation(url, studio.citations, studio.mapEvidence)!;
  const load = () => readReportMapPicture(ref, signal);
  assert.equal(originals, 0, 'binding alone does not request the original');
  assert.deepEqual(await load(), { bytes, width: 1, height: 1 });
  assert.deepEqual(await readSavedMapPicture(recordId, originalId, signal), { bytes, width: 1, height: 1 });

  const repeated = { ...studio, answer: studio.answer + '\n\n![Again](' + url + ')' };
  const pictures = postPictures(repeated);
  assert.equal(pictures[0].kind, 'map');
  assert.equal(pictures[1].label, 'Situation card');
  assert.equal(postPictures({ ...studio, mapEvidence: undefined }).length, 0);
  const cardPolicy = savedView.selectedSourceRecord.metadata.policyEnvelope;
  cardPolicy.exportPolicy = 'prohibited';
  await assert.rejects(postPictureBlob(studio, pictures[1], signal), /saved map source/);
  cardPolicy.exportPolicy = 'restricted';
  assert.equal(pictures.filter(item => item.kind === 'map').length, 1);
  assert.ok(!postPictures({ ...repeated, mapEvidence: undefined }).some(item => item.kind === 'map'));
  await assert.rejects(postPictureBlob({ ...studio, answer: '' }, pictures[0], signal), /no longer/);
  const thread = reportThread(studio, 280, pictures.length);
  const wording = thread.posts.map(post => post.text).join(' ');
  assert.match(wording, /Verified by the operator · Port closed/);
  assert.doesNotMatch(wording, /workspace\/originals|revision_1|wmobj|Saved situation|Camera centre|godseye-scene/);
  assert.equal(thread.posts[0].picture, 0);
  assert.ok(thread.posts.some(post => post.links.includes('https://example.org/first')));
  assert.equal(originals, 2, 'choosing pictures or drafting a thread never asks for bytes');
  const page = await reportHtml(repeated, { drawings: true });
  assert.match(page, /<figure><img src="data:image\/png;base64,/);
  assert.ok(page.includes(Buffer.from(bytes).toString('base64')));
  assert.equal(page.match(/data:image\/png/g)?.length, 1);
  assert.equal(originals, 3, 'two references share the underlying original per file');
  const office = await reportOfficeContent(repeated);
  assert.equal(office.pictures.size, 1);
  assert.deepEqual(office.pictures.get('map-1')?.bytes, bytes);
  assert.match(office.markdown, /picture:map-1/);
  assert.equal(originals, 4);

  const before = reads;
  const messages = [await reportHtml(studio), reportMessageMarkdown(studio.answer),
    reportPlainText(reportMessageMarkdown(studio.answer)), reportAgentBrief(studio, ''), reportGrokBotText(studio, '')];
  for (const text of [page, office.markdown, ...messages]) {
    assert.doesNotMatch(text, /workspace\/originals/);
    assert.ok(!text.includes(originalId));
  }
  assert.match(messages[0], /Local map picture omitted/);
  assert.match(messages[3], /Local map picture omitted/);
  assert.equal(reads, before, 'unsent text handoffs request no local image');
  const pool = mapPreviewPool(), first = pool(ref), second = pool(ref);
  assert.equal((await first.result).src, (await second.result).src);
  first.release();
  second.release();
  assert.equal(originals, 5, 'two simultaneous readers share a verified preview');

  // A visible preview or prior successful export never authorizes a later action.
  const policy = capture.selectedSourceRecord.metadata.policyEnvelope;
  policy.exportPolicy = 'prohibited';
  await assert.rejects(postPictureBlob(studio, pictures[0], signal));
  await assert.rejects(load());
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal));
  const denied = await reportHtml(studio, { drawings: true });
  assert.doesNotMatch(denied, /data:image|workspace\/originals/);
  assert.match(denied, /could not be verified/);
  assert.equal((await reportOfficeContent(studio)).pictures.size, 0);
  policy.exportPolicy = '';
  await assert.rejects(load());
  policy.exportPolicy = 'restricted';
  policy.expiresAt = '2001-01-01T00:00:00Z';
  await assert.rejects(load());
  policy.expiresAt = null;
  policy.allowedApplications = [];
  await assert.rejects(load());
  policy.allowedApplications = [MAP_CAPTURE_FEATURE];
  capture.object.deletedAt = new Date(at).toISOString();
  await assert.rejects(load());
  capture.object.deletedAt = null;
  capture.object.sensitivity = 'restricted';
  await assert.rejects(load());
  capture.object.sensitivity = 'internal';
  capture.object.metadata.originalId = crypto.randomUUID();
  await assert.rejects(load());
  capture.object.metadata.originalId = originalId;
  capture.sourceFile.trashedAt = new Date(at).toISOString();
  await assert.rejects(load());
  capture.sourceFile.trashedAt = null;
  capture.object.revision++;
  await assert.rejects(load());
  capture.object.revision--;
  capture.selectedSource = 'unrelated';
  await assert.rejects(load());
  capture.selectedSource = sourceId;
  payload.id = `map-capture:${crypto.randomUUID()}`;
  await assert.rejects(load());
  payload.id = id;
  assert.equal(originals, 5, 'a mismatched or withdrawn record cannot request the original');
  onStream = () => { policy.exportPolicy = 'prohibited'; };
  await assert.rejects(load(), 'a download must notice withdrawal during the byte transfer');
  policy.exportPolicy = 'restricted';
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal), 'a receipt copy must notice withdrawal too');
  onStream = undefined;
  policy.exportPolicy = 'restricted';
  payload.content.width = 2;
  await assert.rejects(load(), /verified/);
  payload.content.width = 1;
  // IDAT data byte, leaving chunk sizes intact to exercise the digest check.
  bytes[43] ^= 1;
  await assert.rejects(load(), /verified/);
  bytes[43] ^= 1;
  const clipboard = await postPictureBlob(studio, pictures[0], signal);
  assert.equal(clipboard.type, 'image/png');
  assert.deepEqual(new Uint8Array(await clipboard.arrayBuffer()), bytes);
  // With a title, not even the standalone PNG may be read after a situation is changed or withdrawn.
  const situationParent = { objectId: sceneRecordId, revision: savedView.object.revision,
    sources: [{ sourceId: viewId, version: savedView.selectedSourceRecord.contentHash }] };
  const titledRecord = mapCaptureRecord(id, { ...view, titleStrip: true, situationParent },
    { width: 1, height: 1, fileName: 'map.png' },
    { id: originalId, bytes: bytes.length, sha256: item.content.originalSha256 }, at);
  assert.deepEqual(titledRecord.options.memory.parentRecordPins, [situationParent]);
  assert.throws(() => mapCaptureRecord(id, { ...view, titleStrip: true },
    { width: 1, height: 1, fileName: 'map.png' },
    { id: originalId, bytes: bytes.length, sha256: item.content.originalSha256 }, at), /saved situation/);
  const plainContent = payload.content;
  payload.content = titledRecord.item.content;
  const imageCount = originals;
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal));
  Object.assign(capture.object.metadata, { parentRecords: [situationParent] });
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal));
  Object.assign(capture.selectedSourceRecord.metadata, { parentRecords: [situationParent] });
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal), 'the original must be bound too');
  Object.assign(capture.sourceFile, {role:'map-picture',mapParent:{...situationParent,revision:situationParent.revision + 1}});
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal), 'cannot rebind a file to another revision');
  Object.assign(capture.sourceFile, {mapParent:situationParent});
  savedView.object.revision++;
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal));
  savedView.object.revision--;
  cardPolicy.exportPolicy = 'prohibited';
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal));
  cardPolicy.exportPolicy = 'restricted';
  savedView.object.deletedAt = new Date(at).toISOString();
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal));
  savedView.object.deletedAt = null;
  assert.equal(originals, imageCount);
  assert.deepEqual(await readSavedMapPicture(recordId, originalId, signal), { bytes, width: 1, height: 1 });
  Reflect.deleteProperty(capture.object.metadata, 'parentRecords');
  Reflect.deleteProperty(capture.selectedSourceRecord.metadata, 'parentRecords');
  payload.content = plainContent;
  await assert.rejects(readSavedMapPicture(recordId, originalId, signal), 'dropping the parent cannot turn it into a plain file');
  Reflect.deleteProperty(capture.sourceFile, 'mapParent');
  Reflect.deleteProperty(capture.sourceFile, 'role');
  store.delete(SENT_KEY);
  await assert.rejects(bindWorldMapReport(agedOut, signal), /has not confirmed/);
} finally {
  globalThis.fetch = previousFetch;
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
}
console.log('worldSituationReport: revisions, source policies, canonical lineage, exports and retained map pictures');
