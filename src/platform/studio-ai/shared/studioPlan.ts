import { replaceDocument, type SheetPatch } from '../../sheets/shared/sheetOps';
import { cellAddress, parseAddress, sheetDocumentWorkbook, type SheetDocument } from '../../sheets/shared/sheetDocument';
import { widthsForCutText, type Measure } from '../../sheets/shared/sheetText';
import { pixelCharacters } from '../../sheets/shared/sheetGeometry';
import { blockPlainText, newDocBlockId, type DocBlock, type StudioDocument } from '../../documents/shared/docModel';
import { replaceStudioDocument, type DocPatch } from '../../documents/shared/docOps';
import { makeLayoutSlide, newDeckId, slidePlainText, type DeckDocument, type DeckSlide } from '../../decks/shared/deckModel';
import { newSheetChart, sheetChartSource, SHEET_CHART_LIMITS } from '../../sheets/shared/sheetCharts';
import type { LiveDisplay } from '../../datasets/shared/liveBlock';
import { applyReportOperations, reportTextHash, splitReport, type ReportOperation } from './reportText';
import { replaceDeckDocument, type DeckPatch } from '../../decks/shared/deckOps';
import {
  auditSheetChangeSet,
  checkCitationsTool,
  checkNumbersTool,
  deckKnownNumbers,
  documentKnownNumbers,
  extractDeckHiddenWarning,
  extractDocumentHiddenWarning,
  extractSheetHiddenWarning,
  type CalculationReceipt,
  type CitationCheckResult,
  type FormulaAuditResult,
  type HiddenContentWarning,
  type NumberCheckResult,
  numbersInText,
  type StudioTypedOperation,
} from './studioTools';

/**
 * Plan -> Preview -> Per-Change Accept/Reject -> Single-Step Undo engine for AI-assisted authoring (F-407 C4).
 */

export type ProposedChangeItem = {
  id: string;
  tool: StudioTypedOperation['tool'];
  label: string;
  /** Where the change is, in the person's words ("Slide 3", "Section “Outlook”"). */
  place?: string;
  beforeText: string;
  afterText: string;
  operation: StudioTypedOperation;
};

export type StudioProposalAudit = {
  formulaAudit?: FormulaAuditResult;
  numberCheck?: NumberCheckResult;
  citationCheck?: CitationCheckResult;
};

export type StudioChangeProposal = {
  id: string;
  target: 'sheet' | 'document' | 'deck' | 'report';
  summary: string;
  /** For a report: the text the preview was made from (a hash), so it is never applied to a changed report. */
  baseHash?: string;
  /** Numbers of the live data that the request read, for the check of a proposed drawing (made where the drawing runs). */
  knownNumbers?: number[];
  /** What the model read, in the person's words. */
  reads?: string[];
  receipts: CalculationReceipt[];
  /** Web research: the searches made and the pages the model opened (host-observed, not model-reported). */
  web?: { searches: number; pages: { url: string; title: string }[] };
  /** Why web research was asked for but kept off. */
  webOff?: string;
  hiddenContentWarning?: HiddenContentWarning;
  items: ProposedChangeItem[];
  audit: StudioProposalAudit;
  createdAt: number;
};

/** What a live block shows, in words, for a preview: "Line chart of Calls by Month". */
export function liveDisplayWords(title: string, display: LiveDisplay): string {
  const what = display.view === 'chart' && display.chart ? `${display.chart.kind === 'bar' ? 'Bar' : 'Line'} chart of ${display.chart.y} by ${display.chart.x}${display.chart.series ? ` and ${display.chart.series}` : ''}`
    : display.view === 'number' && display.number ? `One figure: ${display.number.aggregate === 'mean' ? 'average' : display.number.aggregate === 'sum' ? 'total' : display.number.aggregate === 'min' ? 'lowest' : 'highest'} ${display.number.value}`
      : display.view === 'compare' && display.compare ? `Latest ${display.compare.value} against its ${display.compare.against === 'year-ago' ? 'year-ago value' : 'average'}`
        : `Table${display.columns?.length ? ` of ${display.columns.join(', ')}` : ''}`;
  return `${title}\n${what}, read from the live dataset each time it shows`;
}

/** The sheet with these operations applied, so a preview can show what each new formula computes. */
export function simulateSheetOperations(doc: SheetDocument, operations: readonly StudioTypedOperation[]): SheetDocument {
  const draft = structuredClone(doc);
  for (const op of operations) applySheetOpInPlace(draft, op);
  return draft;
}

function applySheetOpInPlace(draft: SheetDocument, op: StudioTypedOperation) {
  if (op.tool === 'set_cells') {
    const sheet = draft.sheets.find(s => s.name === op.sheet) ?? draft.sheets[0];
    if (!sheet) return;
    for (const [address, spec] of Object.entries(op.cells)) {
      const existing = sheet.cells[address] ?? {};
      if (spec.f !== undefined) {
        sheet.cells[address] = { ...existing, f: spec.f, v: undefined };
      } else if (spec.v === null || spec.v === undefined || spec.v === '') {
        delete sheet.cells[address];
      } else {
        sheet.cells[address] = { ...existing, v: spec.v, f: undefined };
      }
    }
  } else if (op.tool === 'insert_live_table') {
    const sheet = draft.sheets.find(s => s.name === op.sheet) ?? draft.sheets[0];
    if (!sheet) return;
    const start = parseAddress(op.startCell || 'A1') ?? { row: 0, column: 0 };
    op.headers.forEach((h, c) => {
      sheet.cells[cellAddress(start.row, start.column + c)] = { v: h };
    });
    op.rows.forEach((row, r) => {
      row.forEach((val, c) => {
        if (val !== null && val !== undefined) {
          sheet.cells[cellAddress(start.row + 1 + r, start.column + c)] = { v: val };
        }
      });
    });
  } else if (op.tool === 'insert_chart') {
    const sheet = draft.sheets.find(s => s.name === op.sheet) ?? draft.sheets[0];
    if (!sheet) return;
    sheet.charts = sheet.charts ?? [];
    if (sheet.charts.length >= SHEET_CHART_LIMITS.charts) return;
    // Beside the cells it draws, unless the change names a cell.
    sheet.charts.push(newSheetChart(sheet.name, op.title, op.kind, op.sourceRange, op.anchor ? parseAddress(op.anchor) : null));
  } else if (op.tool === 'edit_chart') {
    const chart = draft.sheets.find(s => s.name === op.sheet)?.charts?.find(item => item.id === op.chartId);
    if (!chart) return;
    if (op.title !== undefined) chart.title = op.title;
    if (op.kind) chart.kind = op.kind;
    if (op.sourceRange) chart.source = op.sourceRange;
  } else if (op.tool === 'remove_chart') {
    const sheet = draft.sheets.find(s => s.name === op.sheet);
    if (sheet?.charts) sheet.charts = sheet.charts.filter(item => item.id !== op.chartId);
  }
}

export function buildSheetProposal(
  doc: SheetDocument,
  summary: string,
  operations: StudioTypedOperation[],
  options: { receipts?: CalculationReceipt[]; proseClaims?: Array<{ label: string; sheet: string; address: string; proseValue: number }> } = {},
): StudioChangeProposal {
  const items: ProposedChangeItem[] = [];
  const simulated = structuredClone(doc);

  operations.forEach((op, idx) => {
    if (op.tool === 'set_cells') {
      const sheet = doc.sheets.find(s => s.name === op.sheet) ?? doc.sheets[0];
      for (const [address, spec] of Object.entries(op.cells)) {
        const beforeCell = sheet?.cells[address];
        const beforeText = beforeCell?.f ? `=${beforeCell.f}` : beforeCell?.v !== undefined ? String(beforeCell.v) : '(empty)';
        const afterText = spec.f !== undefined ? `=${spec.f}` : spec.v === null || spec.v === undefined ? '(clear)' : String(spec.v);
        items.push({
          id: `chg-sheet-${idx}-${address}`,
          tool: 'set_cells',
          label: `${sheet?.name ?? op.sheet}!${address}`,
          beforeText,
          afterText,
          operation: { tool: 'set_cells', sheet: sheet?.name ?? op.sheet, cells: { [address]: spec } },
        });
      }
      applySheetOpInPlace(simulated, op);
    } else if (op.tool === 'insert_live_table') {
      items.push({
        id: `chg-tbl-${idx}`,
        tool: 'insert_live_table',
        label: `Insert table "${op.title}" at ${op.startCell || 'A1'}`,
        beforeText: '(no table)',
        afterText: `${op.headers.join(' | ')} (${op.rows.length} rows)`,
        operation: op,
      });
      applySheetOpInPlace(simulated, op);
    } else if (op.tool === 'insert_chart') {
      items.push({
        id: `chg-chart-${idx}`,
        tool: 'insert_chart',
        label: `Add a ${op.kind} chart “${op.title}”`,
        place: `${op.sheet} · ${op.sourceRange}`,
        beforeText: '(no chart)',
        afterText: `${op.kind === 'bar' ? 'Bar' : op.kind === 'line' ? 'Line' : 'Area'} chart of ${op.sourceRange}`,
        operation: op,
      });
      applySheetOpInPlace(simulated, op);
    } else if (op.tool === 'edit_chart' || op.tool === 'remove_chart') {
      const chart = doc.sheets.find(s => s.name === op.sheet)?.charts?.find(item => item.id === op.chartId);
      if (!chart) return;
      const before = `${chart.kind} chart “${chart.title}” of ${chart.source}`;
      items.push({
        id: `chg-chart-${idx}`,
        tool: op.tool,
        label: op.tool === 'remove_chart' ? `Remove the chart “${chart.title}”` : `Change the chart “${chart.title}”`,
        place: `${op.sheet} · chart`,
        beforeText: before,
        afterText: op.tool === 'remove_chart' ? '(removed)' : `${op.kind ?? chart.kind} chart “${op.title ?? chart.title}” of ${op.sourceRange ?? chart.source}`,
        operation: op,
      });
      applySheetOpInPlace(simulated, op);
    }
  });

  const formulaAudit = auditSheetChangeSet(doc, simulated, options.proseClaims);
  return {
    id: `prop-${Date.now().toString(36)}`,
    target: 'sheet',
    summary,
    receipts: options.receipts ?? [],
    hiddenContentWarning: extractSheetHiddenWarning(doc),
    items,
    audit: { formulaAudit },
    createdAt: Date.now(),
  };
}

/** The chosen changes as one undo step. With `measure`, default-width columns whose new text would be cut by a
 * filled cell on its right are widened in the same step, so a table AI Assist writes shows its labels whole. */
export function applySelectedSheetChanges(doc: SheetDocument, proposal: StudioChangeProposal, acceptedIds: ReadonlySet<string>, measure?: Measure): SheetPatch | null {
  const chosen = proposal.items.filter(item => acceptedIds.has(item.id));
  if (!chosen.length) return null;
  const next = structuredClone(doc);
  for (const item of chosen) applySheetOpInPlace(next, item.operation);
  if (measure) {
    for (const sheet of next.sheets) {
      const written: Array<{ row: number; column: number; cell: SheetDocument['sheets'][number]['cells'][string] | undefined }> = [];
      for (const item of chosen) {
        const op = item.operation;
        if (op.tool === 'set_cells' && (next.sheets.find(s => s.name === op.sheet) ?? next.sheets[0]) === sheet) {
          for (const address of Object.keys(op.cells)) {
            const at = parseAddress(address);
            if (at) written.push({ ...at, cell: sheet.cells[address] });
          }
        }
      }
      const widths = widthsForCutText(next, sheet, written, measure);
      for (const [column, pixels] of widths) {
        sheet.columns = { ...(sheet.columns ?? {}), [String(column)]: { ...(sheet.columns?.[String(column)] ?? {}), size: pixelCharacters(pixels) } };
      }
    }
  }
  return replaceDocument(doc, next, `AI: ${proposal.summary}`);
}

/** A section body as blocks: paragraphs split at blank lines; a paragraph whose lines all start with "- " (or "1. ")
 * becomes a bulleted (or numbered) list. */
export function bodyBlocks(body: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  for (const chunk of body.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
    const lines = chunk.split('\n').map(line => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    const bullets = lines.every(line => /^[-*•][ \t]+/.test(line));
    const numbered = !bullets && lines.every(line => /^\d{1,3}[.)][ \t]+/.test(line));
    if (bullets || numbered) {
      blocks.push({ id: newDocBlockId('l'), kind: 'list', ordered: numbered, items: lines.map(line => ({ id: newDocBlockId('li'), runs: [{ text: line.replace(/^(?:[-*•]|\d{1,3}[.)])[ \t]+/, '') }] })) });
    } else {
      blocks.push({ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: lines.join(' ') }] });
    }
  }
  return blocks.length ? blocks : [{ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] }];
}

/** Puts blocks after `afterBlockId` (or at the end). Blocks placed after the same block keep their order: the next goes
 * after the last one placed there. */
function placeBlocks(draft: StudioDocument, afterBlockId: string | undefined, blocks: DocBlock[], placed: Map<string, string>) {
  const anchor = afterBlockId && draft.blocks.some(b => b.id === afterBlockId) ? afterBlockId : undefined;
  const key = anchor ?? '(end)';
  const last = placed.get(key);
  const lastIndex = last ? draft.blocks.findIndex(b => b.id === last) : -1;
  const at = lastIndex >= 0 ? lastIndex + 1 : anchor ? draft.blocks.findIndex(b => b.id === anchor) + 1 : draft.blocks.length;
  draft.blocks.splice(at, 0, ...blocks);
  placed.set(key, blocks[blocks.length - 1].id);
}

function applyDocumentOpInPlace(draft: StudioDocument, op: StudioTypedOperation, placed: Map<string, string> = new Map()) {
  if (op.tool === 'write_section') {
    const heading: DocBlock = { id: newDocBlockId('h'), kind: 'heading', level: op.level ?? 2, runs: [{ text: op.heading }] };
    placeBlocks(draft, op.afterBlockId, [heading, ...bodyBlocks(op.body)], placed);
  } else if (op.tool === 'revise_paragraph') {
    const block = draft.blocks.find(b => b.id === op.blockId);
    if (block && (block.kind === 'paragraph' || block.kind === 'heading' || block.kind === 'quote' || block.kind === 'callout')) {
      block.runs = [{ text: op.text }];
    } else if (block && block.kind === 'list') {
      block.items = op.text.split('\n').map(line => line.replace(/^(?:[-*•]|\d{1,3}[.)])[ \t]+/, '').trim()).filter(Boolean).map(text => ({ id: newDocBlockId('li'), runs: [{ text }] }));
    }
  } else if (op.tool === 'add_citation') {
    const id = `cit-ai-${draft.citations.length + 1}`;
    draft.citations.push({
      id,
      label: op.label,
      ...(op.url ? { url: op.url } : {}),
      ...(op.datasetId ? { datasetId: op.datasetId } : {}),
      ...(op.revision !== undefined ? { revision: op.revision } : {}),
      verified: true,
    });
  } else if (op.tool === 'insert_live_table') {
    draft.blocks.push({
      id: newDocBlockId('tbl'),
      kind: 'table',
      headers: op.headers.map(h => [{ text: h }]),
      rows: op.rows.map(row => row.map(v => [{ text: v === null || v === undefined ? '' : String(v) }])),
    });
  } else if (op.tool === 'insert_table') {
    placeBlocks(draft, op.afterBlockId, [{
      id: newDocBlockId('tbl'), kind: 'table',
      headers: op.headers.map(h => [{ text: h }]),
      rows: op.rows.map(row => op.headers.map((_, column) => [{ text: row[column] ?? '' }])),
    }], placed);
  } else if (op.tool === 'insert_live_data') {
    placeBlocks(draft, op.afterBlockId, [{ id: newDocBlockId('live'), kind: 'live-dataset', datasetId: op.datasetId, title: op.title, mode: 'latest', display: op.display }], placed);
  } else if (op.tool === 'remove_block') {
    draft.blocks = draft.blocks.filter(b => b.id !== op.blockId);
    if (!draft.blocks.length) draft.blocks.push({ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] });
  }
}

/** A block as a person finds it: "paragraph 3" or "heading 1", counted among blocks of its kind (never its ID). */
function blockPlace(doc: StudioDocument, blockId: string): string {
  const block = doc.blocks.find(b => b.id === blockId);
  if (!block) return 'a paragraph';
  const kind = block.kind === 'heading' ? 'heading' : block.kind === 'quote' ? 'quote' : block.kind === 'list' ? 'list' : block.kind === 'table' ? 'table'
    : block.kind === 'live-dataset' ? 'live data block' : block.kind === 'callout' ? 'callout' : block.kind === 'divider' ? 'divider' : 'paragraph';
  const number = doc.blocks.filter(b => b.kind === block.kind).findIndex(b => b.id === blockId) + 1;
  return `${kind} ${number}`;
}

export function buildDocumentProposal(
  doc: StudioDocument,
  summary: string,
  operations: StudioTypedOperation[],
  options: { receipts?: CalculationReceipt[]; extraKnownNumbers?: number[] } = {},
): StudioChangeProposal {
  const items: ProposedChangeItem[] = [];
  const simulated = structuredClone(doc);
  const proseSegments: Array<{ location: string; text: string }> = [];
  const placed = new Map<string, string>();

  operations.forEach((op, idx) => {
    if (op.tool === 'write_section') {
      items.push({
        id: `chg-doc-sec-${idx}`,
        tool: 'write_section',
        label: `Add section "${op.heading}"`,
        place: op.afterBlockId ? `After ${blockPlace(doc, op.afterBlockId)}` : 'End of document',
        beforeText: '(new section)',
        afterText: `${op.heading}\n${op.body}`,
        operation: op,
      });
      proseSegments.push({ location: `Section "${op.heading}"`, text: op.body });
      applyDocumentOpInPlace(simulated, op, placed);
    } else if (op.tool === 'revise_paragraph') {
      const existing = doc.blocks.find(b => b.id === op.blockId);
      const place = blockPlace(doc, op.blockId);
      items.push({
        id: `chg-doc-rev-${idx}`,
        tool: 'revise_paragraph',
        label: `Revise ${place}`,
        place,
        beforeText: existing ? blockPlainText(existing) : '',
        afterText: op.text,
        operation: op,
      });
      proseSegments.push({ location: place, text: op.text });
      applyDocumentOpInPlace(simulated, op, placed);
    } else if (op.tool === 'add_citation') {
      items.push({
        id: `chg-doc-cit-${idx}`,
        tool: 'add_citation',
        label: `Add citation "${op.label}"`,
        beforeText: '(no citation)',
        afterText: [op.label, op.url, op.datasetId ? `dataset:${op.datasetId}` : ''].filter(Boolean).join(' · '),
        operation: op,
      });
      applyDocumentOpInPlace(simulated, op, placed);
    } else if (op.tool === 'insert_live_table') {
      items.push({
        id: `chg-doc-tbl-${idx}`,
        tool: 'insert_live_table',
        label: `Insert table "${op.title}"`,
        beforeText: '(no table)',
        afterText: `${op.headers.join(' | ')} (${op.rows.length} rows)`,
        operation: op,
      });
      applyDocumentOpInPlace(simulated, op, placed);
    } else if (op.tool === 'insert_table') {
      const text = [op.headers.join(' | '), ...op.rows.map(row => row.join(' | '))].join('\n');
      items.push({ id: `chg-doc-table-${idx}`, tool: op.tool, label: `Add a table (${op.rows.length} ${op.rows.length === 1 ? 'row' : 'rows'})`, place: op.afterBlockId ? `After ${blockPlace(doc, op.afterBlockId)}` : 'End of document', beforeText: '(new table)', afterText: text, operation: op });
      proseSegments.push({ location: 'New table', text });
      applyDocumentOpInPlace(simulated, op, placed);
    } else if (op.tool === 'insert_live_data') {
      items.push({ id: `chg-doc-live-${idx}`, tool: op.tool, label: `Add live ${op.display.view === 'chart' ? 'chart' : op.display.view === 'number' ? 'figure' : op.display.view === 'compare' ? 'comparison' : 'table'} “${op.title}”`, place: op.afterBlockId ? `After ${blockPlace(doc, op.afterBlockId)}` : 'End of document', beforeText: '(new live data)', afterText: liveDisplayWords(op.title, op.display), operation: op });
      applyDocumentOpInPlace(simulated, op, placed);
    } else if (op.tool === 'remove_block') {
      const existing = doc.blocks.find(b => b.id === op.blockId);
      if (!existing) return;
      items.push({ id: `chg-doc-del-${idx}`, tool: op.tool, label: `Remove ${blockPlace(doc, op.blockId)}`, place: blockPlace(doc, op.blockId), beforeText: blockPlainText(existing), afterText: '(removed)', operation: op });
      applyDocumentOpInPlace(simulated, op, placed);
    }
  });

  const known = [...documentKnownNumbers(simulated, options.receipts), ...(options.extraKnownNumbers ?? [])];
  const numberCheck = checkNumbersTool({ proseSegments, knownNumbers: known });
  const citationCheck = checkCitationsTool(simulated);

  return {
    id: `prop-${Date.now().toString(36)}`,
    target: 'document',
    summary,
    receipts: options.receipts ?? [],
    hiddenContentWarning: extractDocumentHiddenWarning(doc),
    items,
    audit: { numberCheck, citationCheck },
    createdAt: Date.now(),
  };
}

export function applySelectedDocumentChanges(doc: StudioDocument, proposal: StudioChangeProposal, acceptedIds: ReadonlySet<string>): DocPatch | null {
  const chosen = proposal.items.filter(item => acceptedIds.has(item.id));
  if (!chosen.length) return null;
  const next = structuredClone(doc);
  const placed = new Map<string, string>();
  for (const item of chosen) applyDocumentOpInPlace(next, item.operation, placed);
  return replaceStudioDocument(doc, next, `AI: ${proposal.summary}`);
}

function buildTemplateSlide(op: Extract<StudioTypedOperation, { tool: 'apply_template' }>): Omit<DeckSlide, 'id'> {
  const layout = op.templateId === 'kpi-brief.v1' ? 'metrics' : op.templateId === 'equity-summary.v1' ? 'two-column' : 'title-body';
  const base = makeLayoutSlide(layout, op.title ?? (op.templateId === 'kpi-brief.v1' ? 'Key Metrics' : op.templateId === 'equity-summary.v1' ? 'Equity Summary' : 'Board Update'));
  if (op.metrics?.length) {
    base.elements = op.metrics.map((m, i) => ({
      id: newDeckId('el'),
      kind: 'metric' as const,
      label: m.label,
      value: m.value,
      ...(m.delta ? { delta: m.delta } : {}),
      x: 4 + i * 31,
      y: 28,
      w: 28,
      h: 34,
    }));
  }
  const { id: _ignored, ...withoutId } = base;
  return withoutId;
}

function applyDeckOpInPlace(draft: DeckDocument, op: StudioTypedOperation, placed: Map<string, string> = new Map(), base?: DeckDocument) {
  if (op.tool === 'make_slide') {
    const slide: DeckSlide = { ...structuredClone(op.slide), id: newDeckId('sld') };
    slide.elements = slide.elements.map(element => ({ ...element, id: newDeckId('el') }));
    // The slide the change names, counted in the deck the preview was made from; new slides after the same one keep
    // their order.
    const anchor = op.afterSlideIndex !== undefined && op.afterSlideIndex >= 0 ? (base ?? draft).slides[Math.min(op.afterSlideIndex, (base ?? draft).slides.length - 1)]?.id : undefined;
    const key = op.afterSlideIndex === undefined ? '(end)' : anchor ?? '(start)';
    const last = placed.get(key);
    const lastIndex = last ? draft.slides.findIndex(s => s.id === last) : -1;
    const anchorIndex = anchor ? draft.slides.findIndex(s => s.id === anchor) : -1;
    const at = lastIndex >= 0 ? lastIndex + 1 : key === '(end)' ? draft.slides.length : key === '(start)' ? 0 : anchorIndex >= 0 ? anchorIndex + 1 : draft.slides.length;
    draft.slides.splice(at, 0, slide);
    placed.set(key, slide.id);
  } else if (op.tool === 'edit_slide') {
    const slide = draft.slides.find(s => s.id === op.slideId);
    if (!slide) return;
    if (op.title !== undefined) slide.title = op.title;
    if (op.subtitle !== undefined) slide.subtitle = op.subtitle;
    if (op.notes !== undefined) slide.notes = op.notes;
    if (op.bullets) {
      const list = slide.elements.find(element => element.kind === 'bullets');
      if (list && list.kind === 'bullets') list.items = [...op.bullets];
      else slide.elements.push({ id: newDeckId('el'), kind: 'bullets', x: 6, y: 24, w: 88, h: 64, items: [...op.bullets] });
    }
  } else if (op.tool === 'remove_slide') {
    if (draft.slides.length > 1) draft.slides = draft.slides.filter(s => s.id !== op.slideId);
  } else if (op.tool === 'apply_template') {
    const slide: DeckSlide = { ...buildTemplateSlide(op), id: newDeckId('sld') };
    draft.slides.push(slide);
  }
}

export function buildDeckProposal(
  deck: DeckDocument,
  summary: string,
  operations: StudioTypedOperation[],
  options: { receipts?: CalculationReceipt[]; extraKnownNumbers?: number[] } = {},
): StudioChangeProposal {
  const items: ProposedChangeItem[] = [];
  const simulated = structuredClone(deck);
  const proseSegments: Array<{ location: string; text: string }> = [];
  const placed = new Map<string, string>();
  const slideNumber = (id: string) => deck.slides.findIndex(s => s.id === id) + 1;

  operations.forEach((op, idx) => {
    if (op.tool === 'edit_slide' || op.tool === 'remove_slide') {
      const slide = deck.slides.find(s => s.id === op.slideId);
      if (!slide) return;
      const after = structuredClone(slide);
      if (op.tool === 'edit_slide') {
        const one: DeckDocument = { ...deck, slides: [after] };
        applyDeckOpInPlace(one, op);
      }
      items.push({
        id: `chg-deck-${op.tool === 'edit_slide' ? 'edit' : 'del'}-${idx}`, tool: op.tool,
        label: op.tool === 'edit_slide' ? `Change slide ${slideNumber(slide.id)}` : `Remove slide ${slideNumber(slide.id)}`,
        place: `Slide ${slideNumber(slide.id)}`,
        beforeText: slidePlainText(slide), afterText: op.tool === 'edit_slide' ? slidePlainText(after) : '(removed)', operation: op,
      });
      if (op.tool === 'edit_slide') proseSegments.push({ location: `Slide ${slideNumber(slide.id)}`, text: slidePlainText(after) });
      applyDeckOpInPlace(simulated, op, placed, deck);
    } else if (op.tool === 'make_slide') {
      const previewSlide: DeckSlide = { ...op.slide, id: 'preview' };
      items.push({
        id: `chg-deck-sld-${idx}`,
        tool: 'make_slide',
        label: `Add slide "${op.slide.title}"`,
        beforeText: '(new slide)',
        afterText: slidePlainText(previewSlide),
        operation: op,
      });
      proseSegments.push({ location: `Slide "${op.slide.title}"`, text: slidePlainText(previewSlide) });
      applyDeckOpInPlace(simulated, op, placed, deck);
    } else if (op.tool === 'apply_template') {
      const previewSlide: DeckSlide = { ...buildTemplateSlide(op), id: 'preview' };
      items.push({
        id: `chg-deck-tpl-${idx}`,
        tool: 'apply_template',
        label: `Apply template ${op.templateId}: "${previewSlide.title}"`,
        beforeText: '(new slide from template)',
        afterText: slidePlainText(previewSlide),
        operation: op,
      });
      proseSegments.push({ location: `Slide "${previewSlide.title}"`, text: slidePlainText(previewSlide) });
      applyDeckOpInPlace(simulated, op);
    }
  });

  const known = [...deckKnownNumbers(simulated, options.receipts), ...(options.extraKnownNumbers ?? [])];
  const numberCheck = checkNumbersTool({ proseSegments, knownNumbers: known });

  return {
    id: `prop-${Date.now().toString(36)}`,
    target: 'deck',
    summary,
    receipts: options.receipts ?? [],
    hiddenContentWarning: extractDeckHiddenWarning(deck),
    items,
    audit: { numberCheck },
    createdAt: Date.now(),
  };
}

export function applySelectedDeckChanges(deck: DeckDocument, proposal: StudioChangeProposal, acceptedIds: ReadonlySet<string>): DeckPatch | null {
  const chosen = proposal.items.filter(item => acceptedIds.has(item.id));
  if (!chosen.length) return null;
  const next = structuredClone(deck);
  const placed = new Map<string, string>();
  for (const item of chosen) applyDeckOpInPlace(next, item.operation, placed, deck);
  return replaceDeckDocument(deck, next, `AI: ${proposal.summary}`);
}

// ---------- reports ----------

const REPORT_TOOLS = new Set(['revise_report_section', 'add_report_section', 'remove_report_section', 'insert_report_live_data', 'remove_report_visual', 'insert_report_drawing']);
const isReportOperation = (op: StudioTypedOperation): op is ReportOperation => REPORT_TOOLS.has(op.tool);

export function buildReportProposal(
  answer: string,
  summary: string,
  operations: StudioTypedOperation[],
  options: { extraKnownNumbers?: number[] } = {},
): StudioChangeProposal {
  const { lines, parts, fences } = splitReport(answer);
  const partName = (n: number | undefined) => n === undefined || !parts[n] ? 'the end' : n === 0 ? 'the opening' : `“${parts[n].heading}”`;
  const partText = (n: number) => parts[n] ? lines.slice(parts[n].bodyStart, parts[n].end).join('\n').trim() : '';
  const items: ProposedChangeItem[] = [];
  const proseSegments: Array<{ location: string; text: string }> = [];
  operations.forEach((op, idx) => {
    if (!isReportOperation(op)) return;
    if (op.tool === 'revise_report_section') {
      if (!parts[op.section]) return;
      const text = Object.keys(op.tokens).reduce((value, token) => value.split(token).join('[visual]'), op.text);
      items.push({ id: `chg-rep-rev-${idx}`, tool: op.tool, label: op.section === 0 ? 'Revise the opening' : `Revise ${partName(op.section)}`, place: op.section === 0 ? 'Opening' : `Section ${partName(op.section)}`, beforeText: partText(op.section), afterText: `${op.heading ? `${op.heading}\n` : ''}${text}`, operation: op });
      proseSegments.push({ location: `Section ${partName(op.section)}`, text: `${op.heading ?? ''} ${text}` });
    } else if (op.tool === 'add_report_section') {
      items.push({ id: `chg-rep-add-${idx}`, tool: op.tool, label: `Add section “${op.heading}”`, place: `After ${partName(op.afterSection)}`, beforeText: '(new section)', afterText: `${op.heading}\n${op.body}`, operation: op });
      proseSegments.push({ location: `Section “${op.heading}”`, text: `${op.heading} ${op.body}` });
    } else if (op.tool === 'remove_report_section') {
      if (!parts[op.section] || op.section === 0) return;
      items.push({ id: `chg-rep-del-${idx}`, tool: op.tool, label: `Remove section ${partName(op.section)}`, place: `Section ${partName(op.section)}`, beforeText: partText(op.section), afterText: '(removed, with its visuals)', operation: op });
    } else if (op.tool === 'insert_report_live_data') {
      items.push({ id: `chg-rep-live-${idx}`, tool: op.tool, label: `Add live data “${op.title}”`, place: `End of ${partName(op.afterSection)}`, beforeText: '(new live data)', afterText: op.title, operation: op });
    } else if (op.tool === 'remove_report_visual') {
      items.push({ id: `chg-rep-vis-${idx}`, tool: op.tool, label: `Remove ${op.label}`, place: op.label, beforeText: op.label, afterText: '(removed)', operation: op });
    } else if (op.tool === 'insert_report_drawing') {
      const place = op.replaces !== undefined ? fences[op.replaces]?.part : op.section;
      items.push({ id: `chg-rep-draw-${idx}`, tool: op.tool, label: `${op.replaces !== undefined ? 'Redraw' : 'Draw'} “${op.title}”`, place: op.replaces !== undefined ? `In place of the visual in ${partName(place)}` : `In ${partName(place)}`, beforeText: '(new drawing)', afterText: op.title, operation: op });
      proseSegments.push({ location: `Drawing “${op.title}”`, text: op.title });
    }
  });
  const known = [...numbersInText(answer), ...(options.extraKnownNumbers ?? [])];
  const numberCheck = checkNumbersTool({ proseSegments, knownNumbers: known });
  return { id: `prop-${Date.now().toString(36)}`, target: 'report', summary, receipts: [], items, audit: { numberCheck }, createdAt: Date.now(), baseHash: reportTextHash(answer), ...(items.some(item => item.tool === 'insert_report_drawing') && options.extraKnownNumbers?.length ? { knownNumbers: options.extraKnownNumbers.slice(0, 4000) } : {}) };
}

/** The report text with the chosen changes, or null when none is chosen. Throws when the report changed after the
 * preview was made: its parts may not be where the preview saw them. */
export function applySelectedReportChanges(answer: string, proposal: StudioChangeProposal, acceptedIds: ReadonlySet<string>): string | null {
  if (proposal.baseHash && proposal.baseHash !== reportTextHash(answer)) throw Error('The report changed after this preview was made. Preview again.');
  const chosen = proposal.items.filter(item => acceptedIds.has(item.id)).map(item => item.operation).filter(isReportOperation);
  if (!chosen.length) return null;
  return applyReportOperations(answer, chosen);
}
