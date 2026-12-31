import { studioReportSchema, type StudioReport } from '../contracts/report';
import { useReportStudioStore } from './reportStore';

/**
 * A ready report made by another feature without research (F-407 Phase B: a dataset template's first report). The report
 * is saved to the library like any other (its live dataset blocks are registered as uses when it is saved) and opened
 * by its ID; no model runs. Citations, when given, are the report's own (a retained analysis's sources). A save that fails says so and leaves the library as it was.
 */
export function createReadyReport(input: { /** The same ID replaces the same report (a workflow step that runs again). */ id?: string; title: string; markdown: string; question: string; citations?: StudioReport['citations']; flowParents?: StudioReport['flowParents']; mapEvidence?: StudioReport['mapEvidence'] }, now = Date.now()): StudioReport {
  const report = studioReportSchema.parse({ version: 1, id: input.id || crypto.randomUUID(), title: input.title.slice(0, 200), question: input.question.slice(0, 4000), answer: input.markdown, citations: input.citations ?? [], ...(input.flowParents ? { flowParents: input.flowParents } : {}), ...(input.mapEvidence ? { mapEvidence: input.mapEvidence } : {}), createdAt: now, updatedAt: now });
  useReportStudioStore.getState().save(report);
  return report;
}
