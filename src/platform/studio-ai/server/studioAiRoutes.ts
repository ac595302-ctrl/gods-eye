import { requireIndependentWorkbook } from '../../sheets/shared/sheetGraphReference';
import { isMapReport, MAP_CONTEXT_LIMIT, hasGraphReport } from '../../../features/report-studio/contracts/reportScope';
import { mapArticleRecords } from '../../../features/report-studio/contracts/reportArticles';
import { reportMapPinsSchema } from '../../../features/report-studio/contracts/report';
import { hasWorkspaceLink } from '../../../features/report-studio/contracts/reportLinks';
import type { AuthorizeReport } from '../../../features/report-studio/runtime/reportActions';
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { ResearchEngine, ResearchEngineStatus } from '../../../shared/externalResearch';
import { isResearchEngineValidated } from '../../../shared/researchDiscovery';
import { checkDeckDocument } from '../../decks/shared/deckModel';
import { checkStudioDocument } from '../../documents/shared/docModel';
import { checkSheetDocument } from '../../sheets/shared/sheetDocument';
import { readDatasetView } from '../../datasets/server/datasetViewRead';
import type { LiveDatasetStore } from '../../datasets/server/datasetStore';
import { proposeWithModel } from './studioAiModel';
import type { StudioDataSource, StudioItem, StudioItemKind, StudioReport } from './studioContext';

/**
 * AI Assist for Report Studio (F-407 C4).
 *   POST /api/studio-ai/propose -> a preview of typed changes from the person's chosen model. Nothing is written: the
 *   editor (or the report tab) applies only the changes the person accepts, as one undo step.
 * Opening the panel or an editor never calls this route, so it never runs a model. Agent keys are refused: AI Assist is
 * the operator's own request on the open item.
 */

export type StudioAiResearch = {
  status(signal?: AbortSignal, engineId?: string): Promise<{ engines: ResearchEngineStatus[] }>;
  engine(id: string): ResearchEngine;
};

/** What the route needs from live datasets: the data source the context reads, and a Sheet's linked tables. */
export type StudioAiDatasets = StudioDataSource & {
  /** The tables (by identity) of a Sheet that follow live datasets. */
  sheetTables(documentId: string): Array<{ table: string; datasetId: string }>;
};

/** The live dataset store, read for a model only where the dataset's own grants (Who may read it, in its Settings) and
 * the operator's Memory settings (research models may read Analytics data) both allow it. */
export function studioAiDatasets(store: () => LiveDatasetStore, modelsMayRead: (featureId: string) => boolean): StudioAiDatasets {
  const refusal = (id: string): string | null => {
    let dataset;
    try { dataset = store().get(id); } catch { return 'This live dataset no longer exists.'; }
    if (dataset.status === 'withdrawn') return 'This live dataset was withdrawn.';
    if (dataset.grants.sensitivity !== 'normal' || !dataset.grants.agentsMayRead) return `The live dataset "${dataset.name}" is kept from models (Who may read it, in its Settings).`;
    if (!modelsMayRead('analytics')) return 'Models may not read Analytics data (Memory settings).';
    return null;
  };
  return {
    refusal,
    resolve(ref, citations) {
      const exists = (id: string | undefined) => { if (!id) return undefined; try { store().get(id); return id; } catch { return undefined; } };
      const cited = citations?.find(citation => citation.id === ref);
      return exists(ref) ?? exists(store().datasetForRecord(ref)) ?? (cited?.remoteId ? exists(store().datasetForRecord(cited.remoteId)) : undefined);
    },
    view: (datasetId, spec, signal) => readDatasetView(store(), datasetId, spec, signal),
    catalog: () => store().list()
      .filter(dataset => dataset.status === 'active' && refusal(dataset.id) === null)
      .slice(0, 60)
      .map(dataset => ({ id: dataset.id, name: dataset.name, columns: store().get(dataset.id).columns.filter(column => column.missingSince === undefined).map(column => ({ name: column.name, type: column.type, ...(column.unit ? { unit: column.unit } : {}) })) })),
    sheetTables: documentId => store().sheetLinks(documentId).map(link => ({ table: link.table, datasetId: link.dataset.id })),
  };
}

const reportCitation = z.object({ id: z.string().max(256), title: z.string().max(1000), url: z.string().max(4000).optional(), remoteId: z.string().max(256).optional(), provider: z.string().max(40).optional() }).passthrough();
const reportItem = z.object({ mapPins: reportMapPinsSchema.optional(), mapArticles: mapArticleRecords.optional(), id: z.string().min(1).max(200), title: z.string().max(300), question: z.string().max(4000).optional(), answer: z.string().max(256_000), citations: z.array(reportCitation).max(2000) }).passthrough();
const itemKind = z.enum(['sheet', 'document', 'deck', 'report']);

const proposeInput = z.object({
  target: itemKind,
  prompt: z.string().trim().min(1).max(4000),
  document: z.unknown(),
  /** Other open items the person lets AI Assist read (never changed). */
  also: z.array(z.object({ kind: itemKind, document: z.unknown() }).strict()).max(7).optional(),
  /** The rest of the open items: titles and outlines only. */
  index: z.array(z.object({ kind: itemKind, title: z.string().max(300), outline: z.array(z.string().max(300)).max(40) }).strict()).max(12).optional(),
  engine: z.string().min(1).max(40),
  model: z.string().min(1).max(120),
  effort: z.string().min(1).max(40).optional(),
  /** The person's choice to let the model search the public web for what the instruction needs. */
  web: z.boolean().optional(),
}).strict();

function checkItem(kind: StudioItemKind, document: unknown): StudioItem {
  if (kind === 'sheet') return { kind, document: checkSheetDocument(document) };
  if (kind === 'document') return { kind, document: checkStudioDocument(document) };
  if (kind === 'deck') return { kind, document: checkDeckDocument(document) };
  const report = reportItem.parse(document);
  const checked: StudioReport = { id: report.id, title: report.title, ...(report.question ? { question: report.question } : {}), answer: report.answer, citations: report.citations.map(citation => ({ id: citation.id, title: citation.title, ...(citation.url ? { url: citation.url } : {}), ...(citation.remoteId ? { remoteId: citation.remoteId } : {}), ...(citation.provider ? { provider: citation.provider } : {}) })) };
  return { kind, document: checked };
}

export function registerStudioAiRoutes(app: Express, deps: { authorizeReport?: AuthorizeReport; mutate: RequestHandler; research?: StudioAiResearch; datasets?: StudioAiDatasets }) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) {
      res.status(403).json({ error: 'AI Assist works only on the operator\'s own request.' });
      return;
    }
    next();
  };

  app.post('/api/studio-ai/propose', operatorOnly, deps.mutate, express.json({ limit: '12mb' }), async (req: Request, res: Response) => {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const parsed = proposeInput.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: 'Write what to change, and choose a model.' }); return; }
      const input = parsed.data;
      if (!deps.research) { res.status(409).json({ error: 'AI Assist needs a connected model. Connect one in External Apps.' }); return; }
      const denied = () => Object.assign(new Error('A report source does not permit model processing. Nothing was sent to a model.'), { status: 403 });
      let recheckReport: (() => Promise<void>) | undefined;
      // Inspect both the active report and any extra report the operator
      // selected. checkItem below deliberately omits the pins from the model.
      for (const [index, entry] of [{ kind: input.target, document: input.document }, ...(input.also || [])].entries()) {
        if(entry.kind==='sheet') { try{requireIndependentWorkbook(checkSheetDocument(entry.document));}catch{throw denied();} }
        if (entry.kind !== 'report') continue;
        if(hasGraphReport(entry.document))throw denied();
        const report = reportItem.parse(entry.document), pins = report.mapPins;
        const map = isMapReport(report);
        if (index > 0 && map) {
          res.status(403).json({ error: MAP_CONTEXT_LIMIT.other }); return;
        }
        if (hasWorkspaceLink(JSON.stringify(report)) || (map && !pins)) throw denied();
        if (pins) {
          const authorize = deps.authorizeReport;
          if (!authorize) throw denied();
          // Only the active item can be a map report. Keep these exact
          // revisions on the server, separate from the prompt and its refs.
          recheckReport = async () => {
            try { await authorize(pins, 'model', controller.signal, report.mapArticles); }
            catch { throw denied(); }
          };
          await recheckReport();
        }
      }
      const status = (await deps.research.status(controller.signal, input.engine)).engines.find(engine => engine.id === input.engine);
      const model = status?.models.find(item => item.id === input.model);
      if (!status || !isResearchEngineValidated(status) || !model || (input.effort && !model.efforts.includes(input.effort))) {
        res.status(409).json({ error: 'Choose an available model and reasoning level.' });
        return;
      }
      let active: StudioItem, also: StudioItem[];
      try {
        active = checkItem(input.target, input.document);
        also = (input.also ?? []).map(item => checkItem(item.kind, item.document));
      } catch (problem) {
        res.status(400).json({ error: problem instanceof Error && !(problem instanceof z.ZodError) ? problem.message : 'An item to read is not in a form this app knows.' });
        return;
      }
      const datasets = deps.datasets;
      // Tables of each sheet that follow a live dataset kept from models; read once per sheet.
      const withheld = new Map<string, ReadonlySet<string>>();
      const withheldTables = (documentId: string): ReadonlySet<string> => {
        let found = withheld.get(documentId);
        if (!found) {
          found = new Set((datasets?.sheetTables(documentId) ?? []).filter(link => datasets!.refusal(link.datasetId)).map(link => link.table));
          withheld.set(documentId, found);
        }
        return found;
      };
      const proposal = await proposeWithModel(deps.research.engine(input.engine), {
        target: input.target, instruction: input.prompt, document: active.document, also, ...(input.index ? { index: input.index } : {}),
        model: input.model, ...(input.effort ? { effort: input.effort } : {}), withheldTables, ...(input.web ? { webResearch: true } : {}),
      }, datasets, controller.signal, recheckReport);
      if (!controller.signal.aborted) res.json({ proposal, model: input.model, ...(input.effort ? { effort: input.effort } : {}) });
    } catch (problem) {
      if (controller.signal.aborted || res.headersSent) return;
      const status = Number((problem as { status?: number })?.status) || 400;
      if (status >= 500 && status !== 502) console.error('[studio-ai] propose failed:', problem instanceof Error ? problem.message.slice(0, 300) : 'unknown');
      res.status(status).json({ error: problem instanceof Error ? problem.message : 'AI Assist could not make a preview.' });
    }
  });
}
