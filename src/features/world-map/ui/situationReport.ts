import { watchPlaces } from '../contracts/situationPlace';
import { originalContentUrl } from '../../../platform/workspace/client/originalClient';
import type { StudioReport } from '../../report-studio/contracts/report';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { newsPointRecordedDate, recordedNewsDate } from '../runtime/recordedNewsDate';
import type { MapCaptureView } from './mapCapture';
import { newsMapIsApproximate } from './newsPresentation';
import {
  isSituationVerified, matchesSituationStory, publicSituationUrl, situationAreaLabel, situationArticleIdentity,
  SITUATION_ANSWER_LABEL, type SituationWatch,
} from './situation';
import type { WorldScene } from './worldScenes';

/** A ready, editable report. All evidence comes from the selected map snapshot. */
type Scene = WorldScene & { watch: SituationWatch };
export type SituationPicture = {
  originalId: string; width: number; height: number;
  recordId?: string; capturedAt?: number; view?: MapCaptureView;
};
type Citations = StudioReport['citations'];
type MapEvidence = NonNullable<StudioReport['mapEvidence']>;
type ReadyReport = {
  title: string; markdown: string; question: string; citations: Citations;
  snapshot?: SituationSnapshot; picture?: SituationPicture; articles: MapEvidence['articles'];
  feed?: { at: number; totalReported: number };
};
const STORY_LIMIT = 12;
const line = (text: string) => text.replace(/\s+/g, ' ').trim();
// Report Studio parses inline syntax before it displays text. Backslash escaping
// alone would still create images, emphasis and false [C#] markers from a title.
const prose = (text: string) => line(text).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\ue000]/g, '')
  .replaceAll('[', '［').replaceAll(']', '］').replaceAll('*', '∗').replaceAll('`', 'ˋ').replaceAll('|', '¦');
const when = (value: string | number) => new Date(value).toLocaleString(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const sourceDate = (value: string) => value.includes('T') ? when(value) : value;
const storyPlace = (point: { locationName?: string; pinned?: boolean; geoPrecision?: string; approximate?: boolean }) => {
  const place = prose(point.locationName || 'Place not named');
  if (point.pinned) return `${place}, pinned by the operator`;
  const precision = point.geoPrecision ? prose(point.geoPrecision) + ' level' : '';
  return [place, precision, point.approximate && 'approximate'].filter(Boolean).join(', ');
};

/** Order by the representative article's date. A later cluster event or an
 * unknown date must not promote an undated publication to the top. */
export function situationStories(points: readonly NewsGeoPoint[], watch: Pick<SituationWatch, 'area' | 'words' | 'place' | 'additionalPlaces'>,
  limit = STORY_LIMIT, now = Date.now()): NewsGeoPoint[] {
  const rows = points.filter(point => matchesSituationStory(point, watch)).map(point => {
    const date = recordedNewsDate(newsPointRecordedDate(point, now));
    const at = date ? Date.parse(date) : NaN;
    return { point, at: Number.isFinite(at) ? at : -Infinity };
  });
  rows.sort((a, b) => b.at - a.at);
  return rows.slice(0, Math.max(0, Math.min(5_000, limit))).map(row => row.point);
}

function pictureLines(picture: SituationPicture, alt: string, citations: Citations) {
  const { originalId, capturedAt, recordId, view } = picture;
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(originalId)) throw Error('The picture has no usable original. Check Unified Files.');
  const image = originalContentUrl(originalId);
  const id = `C${citations.length + 1}`;
  if (recordId) citations.push({ id, provider: 'memory', remoteId: recordId, title: `World Map capture · ${picture.width} × ${picture.height} pixels`,
    image, ...(capturedAt !== undefined ? { date: new Date(capturedAt).toISOString() } : {}) });
  const caption = [
    `${capturedAt !== undefined ? `Captured ${when(capturedAt)} · ` : ''}${picture.width} × ${picture.height} pixels`,
    view?.frame && view.frame !== 'map' ? `${view.frame} frame` : '', view?.hidePanels ? 'panels hidden' : '',
    view?.titleStrip && 'situation title strip', view?.look && `${prose(view.look)} look`, view?.mapTime && `replay for ${when(view.mapTime)}`,
  ].filter(Boolean).join(' · ');
  const camera = view?.camera;
  return [
    `![${alt}](${image})`, '', `${caption}. Base map imagery by Google.${recordId ? ` [${id}]` : ''}`, '',
    ...(camera ? [`Camera centre ${camera.lat.toFixed(4)}, ${camera.lng.toFixed(4)}${camera.range ? ` · range ${(camera.range / 1000).toLocaleString('en-US')} km` : ''}${camera.heading != null ? ` · heading ${camera.heading.toFixed(1)}°` : ''}${camera.tilt != null ? ` · tilt ${camera.tilt.toFixed(1)}°` : ''}.`, ''] : []),
    'The picture records the visible map. It provides no independent confirmation of an event or of the coverage of any layer.', '',
    ...(view?.layers.length ? [`Layer controls on at capture · ${view.layers.map(prose).join(', ')}.`, ''] : []),
  ];
}

/** Keep a bounded, immutable selection while Memory confirms the picture.
 * A subsequent map refresh cannot relabel the picture with new evidence. */
export function snapshotSituation(scene: Scene, points: readonly NewsGeoPoint[], now: number) {
  const rows = situationStories(points, scene.watch, 5_000, now);
  const other = rows.filter(point => !isSituationVerified(point, scene.watch));
  const matches = scene.watch.verified.map(item => rows.find(point => isSituationVerified(point, { verified: [item] })));
  return { scene, stories: other.slice(0, STORY_LIMIT), matches, total: other.length, at: now };
}
export type SituationSnapshot = ReturnType<typeof snapshotSituation>;

export function situationReport(scene: Scene, points: readonly NewsGeoPoint[], picture?: SituationPicture, now = new Date()) {
  return reportFromSnapshot(snapshotSituation(scene, points, picture?.capturedAt ?? now.getTime()), picture);
}

export function reportFromSnapshot(snapshot: SituationSnapshot, picture?: SituationPicture,
  checked?: { omittedChecks: { index: number; at: string }[]; omittedReports: number }): ReadyReport {
  const { scene, stories, total, matches, at } = snapshot;
  const { watch } = scene, name = prose(scene.name);
  const title = `${name}: situation report`;
  const citations: Citations = [], revisions: string[] = [];
  const articles: MapEvidence['articles'] = [];
  function cite(source: { id: string; title: string; url?: string }, article: { canonicalArticleId?: string; canonicalRevisionId?: string }, point?: NewsGeoPoint, saved?: SituationWatch['verified'][number]) {
    const id = `C${citations.length + 1}`, remoteId = article.canonicalArticleId || source.id;
    const url = publicSituationUrl(source.url);
    const author = line(saved?.source || point?.sourceNames?.[0] || point?.source || '');
    const date = saved?.publishedAt || (point && recordedNewsDate(newsPointRecordedDate(point, at)));
    const place = saved?.locationName ? storyPlace(saved) : point && storyPlace({
      locationName: point.locationName, geoPrecision: point.geoPrecision, approximate: newsMapIsApproximate(point),
      pinned: point.pinned || point.geoMethod === 'manual-pin',
    });
    if (remoteId.length > 256 || source.title.length > 1000 || author.length > 500)
      throw Error('A story exceeds the source limits in Report Studio. Its identity was preserved in World Map.');
    citations.push({ id, provider: 'news', remoteId, title: line(source.title), ...(url ? { url } : {}),
      ...(author ? { author } : {}), ...(date ? { date } : {}) });
    if (article.canonicalRevisionId) {
      articles.push({ citationId: id, remoteId, canonicalArticleId: article.canonicalArticleId, canonicalRevisionId: article.canonicalRevisionId });
      revisions.push(`- [${id}] ${prose(article.canonicalRevisionId)}`);
    }
    const detail = [checked && !article.canonicalRevisionId && (saved ? 'operator’s saved link, no retained article revision' : 'feed link, no retained article revision'), place, author && prose(author), date && sourceDate(date), !url && 'public link unavailable'].filter(Boolean).join(' · ');
    return `${detail ? ` (${detail})` : ''} [${id}]`;
  }
  const parts = [`# ${title}`, ''];
  if (watch.question) parts.push(`**${prose(watch.question)}** ${watch.answer
    ? `${SITUATION_ANSWER_LABEL[watch.answer]}, as checked by the operator${watch.checkedAt ? ` on ${when(watch.checkedAt)}` : ''}.`
    : 'Not answered yet.'}`, '');
  // Count the evidence actually included, after any source recheck. Earlier
  // checks that no longer have a readable source are described separately.
  const reports = stories.length, checks = watch.verified.length;
  parts.push(`Live Geo Feed snapshot · ${when(at)} · ${reports} reported ${reports === 1 ? 'story' : 'stories'} · ${checks} operator ${checks === 1 ? 'check' : 'checks'}.`, '');
  if (picture?.view?.mapTime) parts.push('Map replay changes the picture only. The stories below come from the Live Geo Feed at snapshot time.', '');
  if (picture) parts.push(...pictureLines(picture, `Map of ${name}`, citations));
  parts.push('## What we know', '');
  if (!watch.verified.length && !checked?.omittedChecks.length) parts.push('- Nothing is marked verified yet.');
  watch.verified.forEach((item, index) => {
    const note = item.note ? ` Operator note — ${prose(item.note)}.` : '';
    const label = checked && !item.canonicalRevisionId ? 'Operator check' : 'Verified';
    parts.push(`- **${label}.** ${prose(item.title)}${cite(item, item, matches[index], item)}. Checked ${when(item.at)}.${note}`);
  });
  for (const mark of checked?.omittedChecks || [])
    parts.push(`- **Earlier operator check.** Checked ${when(mark.at)}. The original article is unavailable or changed. Its headline, link and note are withheld.`);
  parts.push('', '## Reported in the area', '');
  if (checked?.omittedReports) parts.push(`- ${checked.omittedReports} selected ${checked.omittedReports === 1 ? 'report was' : 'reports were'} omitted because the original source changed or is unavailable.`);
  if (!stories.length && !checked?.omittedReports) parts.push('- No other matching stories are loaded in the Live Geo Feed.');
  for (const point of stories) parts.push(`- ${prose(point.title)}${cite(point, situationArticleIdentity(point), point)}`);
  parts.push('', '## Area and method', '');
  if (watch.place) {
    for (const item of watchPlaces(watch)) parts.push(`- ${prose(item.label)} · ${situationAreaLabel(item.area)}.`);
    parts.push('', 'Reports follow the recorded place and its parent regions where available. Map bounds are approximate. Layer observations use those bounds.', '');
  } else parts.push(`Watched area · ${situationAreaLabel(watch.area)}.`, '');
  if (watch.words.length) parts.push(`The headline, summary or mapped place matches at least one watched term — ${watch.words.map(prose).join(', ')}.`, '');
  if (total > stories.length) parts.push(`The report lists ${stories.length} of ${total} other matching stories at preparation time, dated stories first.`, '');
  parts.push('Coverage is limited to the public stories loaded in the Live Geo Feed and the operator’s saved checks. A mapped place can be approximate. A marker alone does not establish where an event happened.');
  if (revisions.length) parts.push('', '## Source revisions', '', ...revisions);
  return { snapshot, picture, articles, title, feed: { at, totalReported: total }, markdown: parts.join('\n'), citations,
    question: `Situation report for ${name}, made from the World Map situation.` };
}

export function mapPictureReport(picture: SituationPicture): ReadyReport {
  const citations: Citations = [];
  const title = picture.capturedAt !== undefined ? `World Map, ${when(picture.capturedAt)}` : 'World Map picture';
  const markdown = [`# ${title}`, '', ...pictureLines(picture, 'World Map', citations)].join('\n');
  return { picture, articles: [], title, question: 'A World Map picture sent to Report Studio.', markdown, citations };
}

/** Retained snapshots and titled pictures both disclose the operator's checks.
 * Check policy and content together, independent of the device's local cache. */
export async function confirmedSituationSource(scene: Scene, signal: AbortSignal, purpose: 'report-studio' | 'world-map' = 'report-studio') {
  const [{ confirmedWorldViewRecord, worldViewSourceId, WORLD_VIEWS_FEATURE, worldViewChangedAt, readWorldViewRecord },
    { readMapSource } ] = await Promise.all([import('./worldViewsMemory'),
    import('../../report-studio/runtime/reportMapSource')]);
  const recordId = confirmedWorldViewRecord(scene);
  if (!recordId) throw Error('Unified Memory has not confirmed this version of the situation. Reopen Situations and try again.');
  const { pin, ref, source } = await readMapSource(recordId, WORLD_VIEWS_FEATURE, 'app_snapshot', signal, undefined, undefined, purpose);
  const retained = await readWorldViewRecord(ref, signal);
  if (ref.sourceId !== worldViewSourceId(scene.id) || retained.status !== 'received' ||
      !retained.value.watch || retained.value.name !== scene.name || worldViewChangedAt(retained.value) !== worldViewChangedAt(scene) ||
      JSON.stringify(retained.value.watch) !== JSON.stringify(scene.watch) || confirmedWorldViewRecord(scene) !== recordId)
    throw Error('The situation changed. Check the saved decisions before using this situation.');
  const { reportGrantState } = await import('../../../shared/situationUse');
  const policy = source.metadata.policyEnvelope as { allowedApplications?: unknown } | undefined;
  return { recordId, pin, retained: { ...retained, value: retained.value as Scene }, worldViewChangedAt,
    reportGrant: reportGrantState(policy?.allowedApplications) };
}

// Validate the exact capture and saved situation again before the report
// enters the library. The ingestion owner also verifies these canonical pins.
export async function bindWorldMapReport(made: ReadyReport, signal: AbortSignal) {
  const { snapshot, picture } = made;
  const scene = snapshot?.scene;
  const parents: MapEvidence['parents'] = [];
  let { markdown, articles } = made, citations = [...made.citations];
  let card: MapEvidence['card'];
  let captureParent: MapEvidence['parents'][number] | undefined;
  if (picture) {
    if (!picture.recordId) throw Error('Wait for the saved picture in Unified Memory before sending it.');
    const { mapCaptureReceipt } = await import('../../report-studio/runtime/reportMapPictures');
    const receipt = await mapCaptureReceipt(picture.recordId, picture.originalId, signal);
    if (picture.width !== receipt.width || picture.height !== receipt.height || picture.capturedAt !== receipt.capturedAt)
      throw Error('The picture differs from the retained capture. Check the original in Unified Files.');
    captureParent = receipt.situationParent;
    if (captureParent && !scene) throw Error('This picture includes a saved situation. Return to that version or take a new map-only picture.');
    parents.push(receipt.pin);
  }
  if (snapshot && scene) {
    const [{ recordId, pin, retained, worldViewChangedAt }, { situationCardScene }, { checkedReportSnapshot }] =
      await Promise.all([confirmedSituationSource(scene, signal), import('../widgets/situationCardScene'), import('./situationReportSources')]);
    if (captureParent && JSON.stringify(captureParent) !== JSON.stringify(pin))
      throw Error('This picture contains a different situation. Take a new picture with the current brief.');
    // Resolve the exact host-owned public editions last, after waiting for the
    // saved view and capture. Nothing from the provisional prose is published.
    const checkedSources = await checkedReportSnapshot(snapshot, signal);
    const fresh = reportFromSnapshot(checkedSources.selected, picture, checkedSources);
    ({ markdown, articles, citations } = fresh);
    const id = `C${citations.length + 1}`;
    citations.push({ id, provider: 'memory', remoteId: recordId, title: `Saved situation · ${line(scene.name)} · revision ${pin.revision}`,
      date: new Date(worldViewChangedAt(scene)).toISOString() });
    if (fresh.feed) {
      // cite() puts the saved checks first, followed by the snapshot's other public stories.
      // Use their existing citation IDs. A retained picture may already have taken C1.
      const news = citations.filter(item => item.provider === 'news');
      const watch = checkedSources.selected.scene.watch, checked = watch.verified.length;
      const omittedChecks = checkedSources.omittedChecks.map(mark => mark.index);
      card = {
        version: 1, recordId, ...fresh.feed, savedCitation: id, ...(omittedChecks.length ? { omittedChecks } : {}),
        checkedCitations: news.slice(0, checked).map(item => item.id),
        reportedCitations: news.slice(checked).map(item => item.id),
      };
      const drawing = situationCardScene({
        name: retained.value.name, watch, changedAt: worldViewChangedAt(retained.value),
        report: { savedCitation: id, checkedCitations: card.checkedCitations,
          reported: news.slice(checked).map(item => ({ citation: item.id, title: item.title, date: item.date })) },
      });
      markdown = markdown.replace('\n\n## What we know', () => `\n\n${drawing}\n\n## What we know`);
    }
    markdown += `\n\nSaved situation · ${prose(scene.name)}, revision ${pin.revision} [${id}].`;
    parents.push(pin);
  }
  signal.throwIfAborted();
  if (!parents.length) throw Error('No confirmed source is available for this map report.');
  return { title: made.title, question: made.question, markdown, citations, mapEvidence: { parents, articles, ...(card ? { card } : {}) } };
}

export async function openWorldMapReport(made: ReadyReport, signal?: AbortSignal) {
  const [{ createReadyReport }, { useAppStore }] = await Promise.all([
    import('../../report-studio/runtime/reportCreate'), import('../../../store/useAppStore'),
  ]);
  signal?.throwIfAborted();
  const lifetime = AbortSignal.any([AbortSignal.timeout(18_000), ...(signal ? [signal] : [])]);
  const report = createReadyReport(await bindWorldMapReport(made, lifetime));
  useAppStore.getState().openWindow('report-studio', 'Report Studio', { reportId: report.id }, { width: 1240, height: 780 });
  return report;
}

export async function openSituationReport(scene: Scene, points: readonly NewsGeoPoint[], picture?: SituationPicture, signal?: AbortSignal) {
  return openWorldMapReport(situationReport(scene, points, picture), signal);
}
