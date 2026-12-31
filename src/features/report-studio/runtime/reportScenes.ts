
import type { StudioReport } from '../contracts/report';
import type { ScenePicture } from '../../ask-ai/runtime/scenePicture';
import { confirmedCardCode, isSituationCard, reportDrawingCodes, savedSituationPins } from './reportCard';
import { requireReportArticles } from './reportArticles';
import { readMapSource } from './reportMapSource';

type Document = Pick<StudioReport, 'answer' | 'citations' | 'mapEvidence'>;
/** Share one decision only within a single export. A scene marker can choose
 * a format but cannot grant access. A fresh copy always checks again. */
export function reportDrawingReader(report: Document, signal?: AbortSignal) {
  const views = savedSituationPins(report);
  let authorization: Promise<void> | undefined;
  const authorize = async () => {
    const timeout = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
    for (const pin of views) await readMapSource(pin.objectId, 'world-map-views', 'app_snapshot', timeout, pin);
    await requireReportArticles(report, timeout);
  };
  return async (code: string) => {
    signal?.throwIfAborted();
    const card = isSituationCard(code);
    if (card) code = await confirmedCardCode(report, code, AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]));
    else if (views.length) await (authorization ??= authorize());
    const [{ scenePicture }, { reportPublicSources }] = await Promise.all([
      import('../../ask-ai/runtime/scenePicture'), import('./reportPublish'),
    ]);
    signal?.throwIfAborted();
    const picture = await scenePicture(code, reportPublicSources(report), signal, card ? 960 : 720);
    if (card && (picture.width !== 960 || picture.height !== 540))
      throw Error('The card needs more room for its text. Open the complete report to read it.');
    return picture;
  };
}

/** The drawings of a report as pictures for an exported file, by their code. A drawing that cannot be made is left out of
 * the map; the file then says where it can be seen. One after the other: each needs a frame of its own. */
export async function reportScenePictures(report: Document, signal?: AbortSignal): Promise<Map<string, ScenePicture>> {
  const codes = [...new Set(reportDrawingCodes(report.answer))].slice(0, 40), pictures = new Map<string, ScenePicture>();
  if (!codes.length || typeof document === 'undefined') return pictures;
  const draw = reportDrawingReader(report, signal);
  for (const code of codes) {
    try { pictures.set(code, await draw(code)); } catch { signal?.throwIfAborted(); }
  }
  return pictures;
}
export const SCENE_ONLY_IN_APP = 'A drawing could not be made for this file. It is in the report in God’s Eye.';
