import { blockPlainText, type StudioDocument } from '../../documents/shared/docModel';
import type { DeckDocument } from '../../decks/shared/deckModel';
import { datasetBlockSpec, datasetBlockText, parseDatasetBlock, type DatasetBlock } from '../../datasets/shared/datasetBlock';
import type { DatasetViewAnswer, DatasetViewSpec } from '../../datasets/shared/datasetView';
import { liveItemBlock } from '../../datasets/shared/liveBlock';
import { isError } from '../../sheets/shared/formula/values';
import { sheetChartData, sheetChartSource } from '../../sheets/shared/sheetCharts';
import { cellAddress, parseAddress, parseArea, sheetDocumentWorkbook, tableId, type SheetDocument } from '../../sheets/shared/sheetDocument';
import { splitReport, visualToken } from '../shared/reportText';

/**
 * What AI Assist reads (F-407 C4): the open item in full, other Report Studio items the person chose or named in the
 * request, a one-line outline of the rest, and the values every live table, chart and figure shows. Organized so the
 * model finds things by kind and reference, and bounded so one Preview is one model call of a known size:
 *   - one budget for the whole request, shared in a fixed order (the open item first, then live data, then other items);
 *   - live data is read by the app from the dataset (never by the model), only for datasets the person lets models read,
 *     a few at a time, with a deadline, and each view is cut to the rows a reader can take in;
 *   - nothing here runs a model, writes anything or calls another service.
 * Hidden rows and columns, cell notes, quarantined hidden file text and datasets kept from models are never included.
 */

export const STUDIO_CONTEXT_LIMITS = {
  total: 80_000,
  active: 46_000,
  data: 14_000,
  others: 14_000,
  datasets: 3_000,
  index: 3_000,
  activeCells: 1_500,
  otherCells: 250,
  dataViews: 16,
  dataRows: 25,
  chartPoints: 60,
  dataDeadlineMs: 6_000,
  parallelReads: 4,
} as const;

export type StudioItemKind = 'sheet' | 'document' | 'deck' | 'report';
export type StudioReportCitation = { id: string; title: string; url?: string; remoteId?: string; provider?: string };
export type StudioReport = { id: string; title: string; question?: string; answer: string; citations: StudioReportCitation[] };
export type StudioItem =
  | { kind: 'sheet'; document: SheetDocument }
  | { kind: 'document'; document: StudioDocument }
  | { kind: 'deck'; document: DeckDocument }
  | { kind: 'report'; document: StudioReport };
export type StudioIndexEntry = { kind: StudioItemKind; title: string; outline: string[] };

/** The live datasets the app may read for a model: the dataset's own grants and the operator's Memory settings. */
export type StudioDataSource = {
  refusal(datasetId: string): string | null;
  /** A block's dataset name (dataset ID, Memory record ID, or a report citation ID) as a dataset ID. */
  resolve(ref: string, citations?: readonly StudioReportCitation[]): string | undefined;
  view(datasetId: string, spec: DatasetViewSpec & { revision?: number }, signal: AbortSignal): Promise<DatasetViewAnswer>;
  /** Datasets models may read, for new live tables and charts: names and columns only. */
  catalog(): Array<{ id: string; name: string; columns: Array<{ name: string; unit?: string; type: string }> }>;
};

export type StudioContextInput = {
  instruction: string;
  active: StudioItem;
  also?: StudioItem[];
  index?: StudioIndexEntry[];
  /** Sheet tables (by identity) whose live datasets are kept from models, per sheet document ID. */
  withheldTables?: (documentId: string) => ReadonlySet<string>;
  data?: StudioDataSource;
};

/** What the server keeps from building the context: the references the answer may use. */
export type StudioContextRefs = {
  /** Data reference (D1) to the dataset it reads, for new blocks that show the same data. */
  data: Map<string, { datasetId: string; block: DatasetBlock }>;
  /** Datasets the model was offered for new live data (by the ID it was shown). */
  datasets: Map<string, string>;
  /** In the active report: each visual's reference to its fence number. */
  reportVisuals: Map<string, number>;
  /** What was read, in the person's words, for the preview. */
  reads: string[];
};

const size = (value: unknown) => JSON.stringify(value).length;

type DataNeed = { ref: string; block: DatasetBlock; citations?: readonly StudioReportCitation[] };

class DataCollector {
  needs: DataNeed[] = [];
  private byKey = new Map<string, string>();
  need(block: DatasetBlock | null, citations?: readonly StudioReportCitation[]): string | null {
    if (!block) return null;
    const key = JSON.stringify(block);
    const known = this.byKey.get(key);
    if (known) return known;
    if (this.needs.length >= STUDIO_CONTEXT_LIMITS.dataViews) return null;
    const ref = `D${this.needs.length + 1}`;
    this.byKey.set(key, ref);
    this.needs.push({ ref, block, ...(citations ? { citations } : {}) });
    return ref;
  }
}

// ---------- each kind ----------

function lineHidden(lines: SheetDocument['sheets'][number]['rows'], index: number): boolean {
  return Boolean(lines?.[String(index)]?.hidden);
}

/** `withheld`: tables (by their identity) that follow a live dataset its grants keep from models; their cells are left
 * out. While any table is withheld, formula cells go without their results: a total under or beside such a table, or on
 * another sheet, would otherwise carry its data to the model. Only filled cells are read, in order, up to the budget:
 * one far-away cell never makes the server walk the empty rectangle before it. Charts carry the values they draw. */
export function sheetModelContext(doc: SheetDocument, withheld: ReadonlySet<string> = new Set(), cellBudget: number = STUDIO_CONTEXT_LIMITS.activeCells, charBudget: number = STUDIO_CONTEXT_LIMITS.active) {
  let budget = cellBudget;
  // Room in characters, as the model reads it; a little is kept for names, tables and notes. Charts come before cells.
  let room = charBudget - 400;
  let full = false;
  let withheldTables = 0;
  const anyWithheld = doc.sheets.some(sheet => (sheet.tables ?? []).some(table => withheld.has(tableId(table))));
  const workbook = sheetDocumentWorkbook(doc);
  const areasOf = new Map(doc.sheets.map(sheet => [sheet.name, (sheet.tables ?? []).filter(table => withheld.has(tableId(table))).flatMap(table => { const area = parseArea(table.ref); return area ? [area] : []; })]));
  const inWithheld = (sheet: string, row: number, column: number) => (areasOf.get(sheet) ?? []).some(area => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right);
  const sheets = doc.sheets.filter(sheet => !sheet.state).slice(0, 12).map(sheet => {
    withheldTables += (sheet.tables ?? []).filter(table => withheld.has(tableId(table))).length;
    let bottom = -1, right = -1;
    const filled: Array<{ address: string; row: number; column: number }> = [];
    for (const address of Object.keys(sheet.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      bottom = Math.max(bottom, at.row);
      right = Math.max(right, at.column);
      filled.push({ address, ...at });
    }
    filled.sort((a, b) => a.row - b.row || a.column - b.column);
    const tables = (sheet.tables ?? []).filter(table => !withheld.has(tableId(table))).map(table => ({ name: table.name, ref: table.ref, columns: table.columns }));
    room -= size(tables) + 80;
    const charts = (sheet.charts ?? []).slice(0, 24).map(chart => {
      const source = sheetChartSource(chart.source, sheet.name);
      const at = chart.anchor ? cellAddress(chart.anchor.row, chart.anchor.column) : undefined;
      const base = { id: chart.id, title: chart.title, type: chart.kind, source: chart.source, ...(at ? { at } : {}) };
      // Its values could carry a withheld table's data (directly, or through a formula), as formula results could.
      if (anyWithheld || !source) { const shown = { ...base, shows: anyWithheld ? 'values left out while a table is kept from models' : 'its cells are not a block of cells' }; room -= size(shown); return shown; }
      const data = sheetChartData(workbook, doc, chart, sheet.name, inWithheld);
      const step = Math.max(1, Math.ceil(data.categories.length / STUDIO_CONTEXT_LIMITS.chartPoints));
      const rows = data.categories.flatMap((label, index) => index % step === 0 || index === data.categories.length - 1 ? [[label, ...data.series.map(series => series.values[index])]] : []);
      const shown = {
        ...base, columns: [data.xName || 'Label', ...data.series.map(series => series.name)], rows,
        ...(step > 1 ? { note: `${rows.length} of ${data.categories.length} points, evenly spaced.` } : {}),
        ...(data.problems.length ? { problems: data.problems } : {}),
      };
      const cost = size(shown);
      if (cost > room) { const short = { ...base, shows: 'values left out: this request has no more room' }; room -= size(short); return short; }
      room -= cost;
      return shown;
    });
    const cells: Array<{ a: string; v?: string | number | boolean | null; f?: string }> = [];
    for (const { address, row, column } of filled) {
      if (budget <= 0 || full) break;
      if (lineHidden(sheet.rows, row) || lineHidden(sheet.columns, column) || inWithheld(sheet.name, row, column)) continue;
      const view = workbook.get(sheet.name, row, column);
      const value = isError(view.value) ? view.value.code : (view.value ?? null) as string | number | boolean | null;
      if ((value === null || value === '') && !view.formula) continue;
      const cell = view.formula ? { a: address, f: view.formula, ...(anyWithheld ? {} : { v: value }) } : { a: address, v: value };
      const cost = size(cell) + 1;
      if (cost > room) { full = true; break; }
      room -= cost;
      budget--;
      cells.push(cell);
    }
    return {
      name: sheet.name,
      ...(bottom >= 0 ? { used: `A1:${cellAddress(bottom, right)}` } : { used: 'empty' }),
      tables,
      ...(charts.length ? { charts } : {}),
      cells,
    };
  });
  const notes = [
    ...(budget <= 0 ? [`Only the first ${cellBudget} filled cells are included.`] : []),
    ...(full ? ['The rest of the cells are left out: this request has no more room. Ask about one sheet or a smaller block.'] : []),
    ...(withheldTables ? [`${withheldTables} table${withheldTables === 1 ? '' : 's'} left out: their live datasets are kept from models. Do not write into them.`] : []),
    ...(anyWithheld ? ['Formula results are left out while a table is kept from models.'] : []),
  ];
  return { kind: 'sheet', title: doc.title, sheets, ...(notes.length ? { note: notes.join(' ') } : {}) };
}

/** What a live item shows, in words: "chart of Calls by Month". */
function liveWords(block: DatasetBlock | null): string {
  if (!block) return 'live data (its settings are not valid)';
  if (block.view === 'chart' && block.chart) return `${block.chart.kind} chart of ${block.chart.y} by ${block.chart.x}${block.chart.series ? ` and ${block.chart.series}` : ''}`;
  if (block.view === 'number' && block.number) return `one figure: ${block.number.aggregate} of ${block.number.value}`;
  if (block.view === 'compare' && block.compare) return `latest ${block.compare.value} against its ${block.compare.against === 'year-ago' ? 'year-ago value' : 'average'}`;
  return `table${block.columns?.length ? ` of ${block.columns.join(', ')}` : ''}`;
}

export function documentModelContext(doc: StudioDocument, collect?: DataCollector, budget: number = STUDIO_CONTEXT_LIMITS.active) {
  const blocks: unknown[] = [];
  let used = 0, more = 0;
  const later: string[] = [];
  for (const block of doc.blocks.slice(0, 2000)) {
    let entry: unknown;
    if (block.kind === 'live-dataset') {
      const live = liveItemBlock(block);
      const ref = collect?.need(live);
      entry = { id: block.id, kind: 'live data', ...(ref ? { data: ref } : { shows: 'not read: too many live tables and charts in this request' }) };
    } else {
      entry = { id: block.id, kind: block.kind === 'heading' ? `heading ${block.level}` : block.kind, text: blockPlainText(block).slice(0, 4000) };
    }
    const cost = size(entry);
    if (used + cost > budget) { more++; if (block.kind === 'heading' && later.length < 40) later.push(blockPlainText(block).slice(0, 120)); continue; }
    used += cost;
    blocks.push(entry);
  }
  return {
    kind: 'document',
    title: doc.title,
    blocks,
    citations: doc.citations.slice(0, 200).map(citation => ({ label: citation.label, ...(citation.url ? { url: citation.url } : {}) })),
    ...(more ? { note: `${more} later block${more === 1 ? ' is' : 's are'} not included (too long to read at once)${later.length ? `; their headings: ${later.join(' | ')}` : ''}. Do not change what you cannot see.` } : {}),
  };
}

export function deckModelContext(deck: DeckDocument, collect?: DataCollector, budget: number = STUDIO_CONTEXT_LIMITS.active) {
  const slides: unknown[] = [];
  let used = 0, more = 0;
  deck.slides.slice(0, 400).forEach((slide, index) => {
    const parts: string[] = [];
    const live: string[] = [];
    for (const el of slide.elements) {
      if (el.kind === 'text') parts.push(el.text);
      else if (el.kind === 'bullets') parts.push(el.items.filter(item => item.trim()).map(item => `- ${item}`).join('\n'));
      else if (el.kind === 'metric') parts.push([[el.label.trim(), el.value.trim()].filter(Boolean).join(': '), el.delta?.trim() ? `(${el.delta.trim()})` : ''].filter(Boolean).join(' '));
      else if (el.kind === 'table') parts.push([el.headers.join('\t'), ...el.rows.map(row => row.join('\t'))].join('\n'));
      else if (el.kind === 'shape' && el.text) parts.push(el.text);
      else if (el.kind === 'live-dataset') live.push(collect?.need(liveItemBlock(el)) ?? 'live data not read: too many in this request');
    }
    const entry = {
      number: index + 1, layout: slide.layout, title: slide.title, ...(slide.subtitle ? { subtitle: slide.subtitle } : {}),
      text: parts.filter(Boolean).join('\n').slice(0, 4000), ...(live.length ? { live } : {}), ...(slide.notes.trim() ? { notes: slide.notes.slice(0, 2000) } : {}),
    };
    const cost = size(entry);
    if (used + cost > budget) { more++; return; }
    used += cost;
    slides.push(entry);
  });
  return { kind: 'deck', title: deck.title, slides, ...(more ? { note: `${more} slide${more === 1 ? ' is' : 's are'} not included (too long to read at once). Do not change what you cannot see.` } : {}) };
}

const VISUAL_WORDS: Record<string, string> = {
  'godseye-market': 'market price chart', 'godseye-ui': 'interactive view', 'godseye-scene': 'drawing (settings: its program)', 'godseye-expectations': 'expectations table',
};

/** A report by parts. A live dataset in it becomes a data reference; other visuals carry their settings (bounded). */
export function reportModelContext(report: StudioReport, collect?: DataCollector, budget: number = STUDIO_CONTEXT_LIMITS.active, visuals?: Map<string, number>) {
  const { lines, parts, fences } = splitReport(report.answer);
  const visualRefs: Array<{ ref: string; kind: string; settings?: string; data?: string }> = [];
  const tokenOf = new Map<number, string>();
  // A visual that is drawn again needs all its values, so its settings go whole while there is room.
  let settingsRoom = Math.floor(budget / 2);
  for (const fence of fences) {
    if (fence.lang === 'godseye-dataset') {
      let block: DatasetBlock | null = null;
      try { block = parseDatasetBlock(fence.code); } catch { /* shown as its settings */ }
      const ref = `V${visualRefs.length + 1}`;
      const data = collect?.need(block, report.citations);
      visualRefs.push({ ref, kind: 'live data', ...(data ? { data } : { settings: block ? 'not read: too many live tables and charts in this request' : 'its settings are not valid' }) });
      tokenOf.set(fence.index, ref);
    } else if (VISUAL_WORDS[fence.lang]) {
      const ref = `V${visualRefs.length + 1}`;
      visualRefs.push({ ref, kind: VISUAL_WORDS[fence.lang], settings: fence.code.length <= settingsRoom ? fence.code : `${fence.code.slice(0, 1500)}\n(cut: too long to read whole, so do not draw it again)` });
      settingsRoom -= Math.min(settingsRoom, fence.code.length);
      tokenOf.set(fence.index, ref);
    }
  }
  for (const [index, ref] of tokenOf) visuals?.set(ref, index);
  const out: unknown[] = [];
  let used = 0, more = 0;
  for (const part of parts) {
    const body: string[] = [];
    for (let at = part.bodyStart; at < part.end; at++) {
      const fence = fences.find(item => item.start === at);
      if (fence) { const ref = tokenOf.get(fence.index); body.push(ref ? visualToken(ref) : lines.slice(fence.start, fence.end + 1).join('\n')); at = fence.end; continue; }
      body.push(lines[at]);
    }
    const text = body.join('\n').trim();
    if (part.n === 0 && !text) continue;
    const entry = { section: part.n, ...(part.n ? { heading: part.heading, level: part.level } : { heading: '(before the first heading)' }), text };
    const cost = size(entry);
    if (used + cost > budget) { more++; continue; }
    used += cost;
    out.push(entry);
  }
  return {
    kind: 'report', title: report.title, ...(report.question ? { question: report.question.slice(0, 600) } : {}),
    sections: out,
    ...(visualRefs.length ? { visuals: visualRefs } : {}),
    citations: report.citations.slice(0, 80).map(citation => ({ id: citation.id, title: citation.title.slice(0, 200), ...(citation.url ? { url: citation.url } : {}) })),
    ...(more ? { note: `${more} section${more === 1 ? ' is' : 's are'} not included (too long to read at once). Do not change what you cannot see.` } : {}),
  };
}

function itemContext(item: StudioItem, collect: DataCollector, budget: number, cells: number, withheld: ReadonlySet<string>, visuals?: Map<string, number>) {
  if (item.kind === 'sheet') return sheetModelContext(item.document, withheld, cells, budget);
  if (item.kind === 'document') return documentModelContext(item.document, collect, budget);
  if (item.kind === 'deck') return deckModelContext(item.document, collect, budget);
  return reportModelContext(item.document, collect, budget, visuals);
}

const KIND_WORDS: Record<StudioItemKind, string> = { sheet: 'sheet', document: 'document', deck: 'deck', report: 'report' };

// ---------- live data ----------

async function readData(needs: DataNeed[], source: StudioDataSource | undefined, signal: AbortSignal, refs: StudioContextRefs) {
  const out: Record<string, unknown> = {};
  if (!needs.length) return out;
  if (!source) { for (const need of needs) out[need.ref] = { withheld: 'Live datasets are not available here.' }; return out; }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(STUDIO_CONTEXT_LIMITS.dataDeadlineMs)]);
  let used = 0;
  const results = new Map<string, unknown>();
  let next = 0;
  const work = async () => {
    for (let at = next++; at < needs.length; at = next++) {
      const need = needs[at];
      const datasetId = source.resolve(need.block.dataset, need.citations);
      if (!datasetId) { results.set(need.ref, { withheld: 'This live dataset is not on this device, or it was withdrawn.' }); continue; }
      const refusal = source.refusal(datasetId);
      if (refusal) { results.set(need.ref, { withheld: refusal }); continue; }
      refs.data.set(need.ref, { datasetId, block: need.block });
      try {
        const spec = datasetBlockSpec(need.block);
        const view = await source.view(datasetId, { ...spec, ...(need.block.view === 'table' ? { rows: Math.min(spec.rows ?? STUDIO_CONTEXT_LIMITS.dataRows, STUDIO_CONTEXT_LIMITS.dataRows) } : {}) }, deadline);
        const text = datasetBlockText(need.block, view);
        const step = need.block.view === 'chart' ? Math.max(1, Math.ceil(text.rows.length / STUDIO_CONTEXT_LIMITS.chartPoints)) : 1;
        const rows = need.block.view === 'chart'
          ? text.rows.filter((_, index) => index % step === 0 || index === text.rows.length - 1)
          : text.rows.slice(0, STUDIO_CONTEXT_LIMITS.dataRows);
        results.set(need.ref, {
          shows: liveWords(need.block), dataset: view.name, version: view.revision, ...(view.revision !== view.latestRevision ? { latestVersion: view.latestRevision } : {}),
          title: text.title, caption: text.caption, columns: text.headings, rows,
          ...(rows.length < text.rows.length ? { note: need.block.view === 'chart' ? `${rows.length} of ${text.rows.length} points, evenly spaced.` : `First ${rows.length} of ${text.rows.length} rows.` } : {}),
          ...(view.problems.length ? { problems: view.problems.slice(0, 4) } : {}),
        });
      } catch {
        results.set(need.ref, { withheld: deadline.aborted && !signal.aborted ? 'Not read in time; try again.' : 'This live dataset could not be read.' });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(STUDIO_CONTEXT_LIMITS.parallelReads, needs.length) }, work));
  signal.throwIfAborted();
  for (const need of needs) {
    const entry = results.get(need.ref) ?? { withheld: 'Not read.' };
    const cost = size(entry);
    if (used + cost > STUDIO_CONTEXT_LIMITS.data) { out[need.ref] = { withheld: 'Not included: the request has too much live data. Ask about fewer tables or charts.' }; continue; }
    used += cost;
    out[need.ref] = entry;
  }
  return out;
}

// ---------- the request ----------

/** The context for one Preview, and the references its answer may use. */
export async function buildStudioContext(input: StudioContextInput, signal: AbortSignal): Promise<{ context: Record<string, unknown>; refs: StudioContextRefs }> {
  const refs: StudioContextRefs = { data: new Map(), datasets: new Map(), reportVisuals: new Map(), reads: [] };
  const collect = new DataCollector();
  const withheldOf = (item: StudioItem) => item.kind === 'sheet' ? input.withheldTables?.(item.document.id) ?? new Set<string>() : new Set<string>();
  const active = itemContext(input.active, collect, STUDIO_CONTEXT_LIMITS.active, STUDIO_CONTEXT_LIMITS.activeCells, withheldOf(input.active), input.active.kind === 'report' ? refs.reportVisuals : undefined);
  refs.reads.push(`this ${KIND_WORDS[input.active.kind]}`);

  const also = (input.also ?? []).slice(0, 7);
  const share = also.length ? Math.floor(STUDIO_CONTEXT_LIMITS.others / also.length) : 0;
  const others = also.map((item, index) => {
    const context = itemContext(item, collect, share, STUDIO_CONTEXT_LIMITS.otherCells, withheldOf(item));
    refs.reads.push(`${KIND_WORDS[item.kind]} “${item.document.title}”`);
    return { ref: `R${index + 1}`, ...context };
  });

  const data = await readData(collect.needs, input.data, signal, refs);
  const liveCount = Object.values(data).filter(entry => !(entry as { withheld?: string }).withheld).length;
  if (liveCount) refs.reads.push(`${liveCount} live table${liveCount === 1 ? '' : 's'} or chart${liveCount === 1 ? '' : 's'}`);

  let datasets: Array<{ id: string; name: string; columns: string[] }> = [];
  if (input.data && (input.active.kind === 'document' || input.active.kind === 'deck' || input.active.kind === 'report')) {
    let used = 0;
    for (const dataset of input.data.catalog()) {
      const entry = { id: `S${datasets.length + 1}`, name: dataset.name.slice(0, 120), columns: dataset.columns.slice(0, 24).map(column => `${column.name}${column.unit ? ` (${column.unit})` : ''}: ${column.type}`) };
      const cost = size(entry);
      if (used + cost > STUDIO_CONTEXT_LIMITS.datasets || datasets.length >= 30) break;
      used += cost;
      datasets.push(entry);
      refs.datasets.set(entry.id, dataset.id);
    }
  }

  let indexUsed = 0;
  const index = (input.index ?? []).slice(0, 12).flatMap(entry => {
    const item = { kind: entry.kind, title: entry.title.slice(0, 160), outline: entry.outline.slice(0, 20).map(line => line.slice(0, 120)) };
    const cost = size(item);
    if (indexUsed + cost > STUDIO_CONTEXT_LIMITS.index) return [];
    indexUsed += cost;
    return [item];
  });

  const context: Record<string, unknown> = {
    active,
    ...(others.length ? { alsoOpen: others } : {}),
    ...(Object.keys(data).length ? { liveData: data } : {}),
    ...(datasets.length ? { datasetsForNewLiveData: datasets } : {}),
    ...(index.length ? { otherItemsNotRead: index } : {}),
  };
  // Each part keeps to its share; if their wrapping still runs over, the titles of unread items go first, then the list
  // of datasets for new live data. What is read stays whole.
  if (size(context) > STUDIO_CONTEXT_LIMITS.total) delete context.otherItemsNotRead;
  if (size(context) > STUDIO_CONTEXT_LIMITS.total) { delete context.datasetsForNewLiveData; refs.datasets.clear(); }
  if (size(context) > STUDIO_CONTEXT_LIMITS.total) {
    throw Object.assign(new Error('This is too much for AI Assist to read at once. Read fewer other items, or ask about a smaller part.'), { status: 413 });
  }
  return { context, refs };
}
