import { recordedNewsDate } from '../../world-map/runtime/recordedNewsDate';
import type { StudioReport } from '../contracts/report';
import { isSituationCard } from '../contracts/reportScope';
import { publicSituationUrl } from '../../world-map/contracts/situationFilter';
import { hasArticleIdentity, requireReportArticles } from './reportArticles';
import { readMapSource } from './reportMapSource';

export { isSituationCard };
export type CardReport = Pick<StudioReport, 'citations' | 'mapEvidence'>;
export const CARD_UNAVAILABLE = 'This situation card could not be verified. Check the saved revision and its access in Unified Files.';
export function reportDrawingCodes(answer: string) {
  const scenes = /(?:^|\n)[ \t]*```godseye-scene[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/g;
  return [...answer.matchAll(scenes)].map(match => match[1]);
}
export const savedSituationPins = (report: CardReport) =>
  report.mapEvidence?.parents.filter(pin => pin.sources[0].sourceId.startsWith('wm_app_data_world-map-views_')) ?? [];

const words = (text: string) => text.replace(/\s+/g, ' ').trim();
const refuse = (): never => { throw Error(CARD_UNAVAILABLE); };

/** The drawing is a deterministic projection. The document supplies no
 * operator checks or executable code to the renderer. A marker merely reserves
 * this treatment. Old cards without a typed receipt cannot silently upgrade. */
export async function confirmedCardCode(report: CardReport, supplied: string, signal: AbortSignal) {
  const evidence = report.mapEvidence, card = evidence?.card;
  const pins = savedSituationPins(report);
  if (!card || !evidence || pins.length !== 1 || pins[0].objectId !== card.recordId || !isSituationCard(supplied)) return refuse();
  const pin = pins[0], saved = report.citations.find(item => item.id === card.savedCitation);
  if (saved?.provider !== 'memory' || saved.remoteId !== pin.objectId) return refuse();
  const ids = [card.savedCitation, ...card.checkedCitations, ...card.reportedCitations];
  if (new Set(ids).size !== ids.length || card.reportedCitations.length !== Math.min(12, card.totalReported)
    || report.citations.filter(item => ids.includes(item.id)).length !== ids.length) return refuse();
  const { ref } = await readMapSource(pin.objectId, 'world-map-views', 'app_snapshot', signal, pin);
  const [{ readWorldViewRecord, worldViewChangedAt, worldViewSourceId }, { situationCardScene }] =
    await Promise.all([import('../../world-map/ui/worldViewsMemory'), import('../../world-map/widgets/situationCardScene')]);
  const retained = await readWorldViewRecord(ref, signal);
  signal.throwIfAborted();
  if (retained.status !== 'received' || !retained.value.watch || worldViewSourceId(retained.value.id) !== ref.sourceId) return refuse();
  const view = retained.value, savedWatch = retained.value.watch;
  const omitted = new Set(card.omittedChecks);
  if (omitted.size !== (card.omittedChecks?.length ?? 0) || [...omitted].some(index => index >= savedWatch.verified.length)) return refuse();
  const watch = { ...savedWatch, verified: savedWatch.verified.filter((_, index) => !omitted.has(index)) };
  if (saved.date !== new Date(worldViewChangedAt(view)).toISOString() ||
    saved.title !== `Saved situation · ${words(view.name)} · revision ${pin.revision}` ||
    watch.verified.length !== card.checkedCitations.length) return refuse();
  const article = (id: string) => {
    const item = report.citations.find(row => row.id === id);
    if (item?.provider !== 'news') return refuse();
    const revision = evidence.articles.find(row => row.citationId === id);
    if (revision && revision.remoteId !== item.remoteId) return refuse();
    return { item, revision };
  };
  watch.verified.forEach((check, index) => {
    const { item, revision } = article(card.checkedCitations[index]);
    if (!revision && (hasArticleIdentity(check, check.id) || !check.url || publicSituationUrl(check.url) !== item.url)) refuse();
    if ((check.canonicalArticleId || check.id) !== item.remoteId || item.title !== words(check.title) ||
        check.canonicalRevisionId !== revision?.canonicalRevisionId ||
        (revision && revision.canonicalArticleId !== check.canonicalArticleId)) refuse();
  });
  const reported = card.reportedCitations.map(id => {
    const { item, revision } = article(id);
    // Ordinary links are citations supplied by the report, not operator
    // verification. Never elevate one into a claim about the historic feed.
    if (!words(item.title) || (!revision && (!item.url || publicSituationUrl(item.url) !== item.url)) ||
        (item.date !== undefined && recordedNewsDate(item.date) !== item.date)) return refuse();
    return { citation: item.id, title: item.title, date: item.date };
  });
  await requireReportArticles(report, signal);
  const expected = situationCardScene({
    name: view.name, watch, changedAt: worldViewChangedAt(view), report: {
      savedCitation: card.savedCitation, checkedCitations: card.checkedCitations, reported,
    },
  }).slice('```godseye-scene\n'.length, -4);
  if (expected !== supplied) return refuse();
  return expected;
}
