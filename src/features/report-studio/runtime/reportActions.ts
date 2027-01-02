import { isMapReport, hasGraphReport, GRAPH_DISPLAY_LIMIT, requireStudioDraft } from '../contracts/reportScope';
import type { WorldMemoryPolicyEnvelope } from '../../../types/worldMemory';
import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';
import { sameCanonicalSourceVersions } from '../../../shared/canonicalParentPins';
import { reportMapPinsSchema, type StudioReport } from '../contracts/report';
import { CARD_UNAVAILABLE, confirmedCardCode, isSituationCard, reportDrawingCodes } from './reportCard';
import type { MapArticleRecord } from '../contracts/reportArticles';
import { mapArticleReferences, requireReportArticles } from './reportArticles';
import { MAP_SOURCE_UNAVAILABLE, readMapSource } from './reportMapSource';

export { isMapReport };
export type ReportAction = 'local' | 'outbound' | 'model';
export type ReportParents = CanonicalParentPin[];
export type AuthorizeReport = (pins: ReportParents, purpose: ReportAction, signal: AbortSignal, articles?: MapArticleRecord[]) => Promise<void>;
export const MAP_TRANSFER_BLOCKED = 'This source allows local use only. Nothing was sent. You can still copy or save it locally.';
export const MAP_MODEL_BLOCKED = 'This source does not allow cloud model processing. No report was sent to a model.';

type Input = Pick<StudioReport, 'mapEvidence' | 'citations' | 'answer'>;

/** Resolve all parents at the time of this specific action. Never treat
 * an allowed local download or a cached preview as a transfer grant. */
export async function readMapParentPolicies(input: ReportParents, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const parsed = reportMapPinsSchema.safeParse(input);
  if (!parsed.success) throw Error(MAP_SOURCE_UNAVAILABLE);
  const pins = parsed.data;
  const policies: WorldMemoryPolicyEnvelope[] = [];
  for (const pin of pins) {
    const view = pin.sources[0].sourceId.startsWith('wm_app_data_world-map-views_');
    const { source, situationParent } = await readMapSource(pin.objectId, view ? 'world-map-views' : 'world-map-captures',
      view ? 'app_snapshot' : 'map_capture', signal, pin, fetcher);
    if (situationParent && !pins.some(parent => parent.objectId === situationParent.objectId &&
        parent.revision === situationParent.revision && sameCanonicalSourceVersions(parent.sources, situationParent.sources)))
      throw Error(MAP_SOURCE_UNAVAILABLE);
    policies.push(source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope);
  }
  signal.throwIfAborted();
  return policies;
}

export async function requireMapParents(input: ReportParents, purpose: ReportAction, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const policies = await readMapParentPolicies(input, signal, fetcher);
  const modelBlocked = policies.some(policy => policy.modelProcessing !== 'allowed');
  const localOnly = policies.some(policy => policy.exportPolicy !== 'allowed');
  if (purpose === 'model' && modelBlocked) throw Error(MAP_MODEL_BLOCKED);
  if (purpose !== 'local' && localOnly) throw Error(MAP_TRANSFER_BLOCKED);
}

export async function requireReportAction(report: Input, purpose: ReportAction, signal?: AbortSignal, authorize?: AuthorizeReport) {
  signal?.throwIfAborted();
  requireStudioDraft(report);
  if (hasGraphReport(report)) throw Error(GRAPH_DISPLAY_LIMIT);
  if(typeof window!=='undefined'&&'id' in report&&typeof report.id==='string'){
    const {requireLocalStudioAction}=await import('./reportMemory');
    await requireLocalStudioAction(report as StudioReport,purpose,AbortSignal.any([AbortSignal.timeout(20_000),...(signal?[signal]:[])]));
  }
  if (!isMapReport(report)) return;
  const pins = report.mapEvidence?.parents, card = report.mapEvidence?.card;
  if (!pins?.length || (isSituationCard(report.answer) && !card) ||
      (card && !pins.some(pin => pin.objectId === card.recordId && pin.sources[0].sourceId.startsWith('wm_app_data_world-map-views_'))) ||
      report.citations.some(item => item.provider === 'memory' && /^(Saved situation|World Map capture) · /.test(item.title) &&
        !pins.some(pin => pin.objectId === item.remoteId))) throw Error(MAP_SOURCE_UNAVAILABLE);
  const lifetime = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
  if (authorize) await authorize(pins, purpose, lifetime, mapArticleReferences(report));
  else await requireMapParents(pins, purpose, lifetime);
  // Raw JSON, Markdown and model inputs can carry the whole scene as text
  // without ever passing through a picture renderer.
  if (isSituationCard(report.answer)) {
    const cards = reportDrawingCodes(report.answer).filter(isSituationCard);
    if (cards.length !== 1) throw Error(CARD_UNAVAILABLE);
    await confirmedCardCode(report, cards[0], lifetime);
  } else await requireReportArticles(report, lifetime);
  lifetime.throwIfAborted();
}
