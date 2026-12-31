import type { LiveDisplay } from '../../datasets/shared/liveBlock';
import type { ReportOperation } from './reportText';
import { isError, type Scalar } from '../../sheets/shared/formula/values';
import { cellAddress, parseAddress, sheetDocumentWorkbook, type SheetDocument } from '../../sheets/shared/sheetDocument';
import { tracePrecedents } from '../../sheets/shared/sheetTrace';
import { blockPlainText, type DocBlock, type StudioDocument } from '../../documents/shared/docModel';
import { slidePlainText, type DeckDocument, type DeckSlide } from '../../decks/shared/deckModel';

/**
 * Clean-room typed workspace tools for AI-assisted authoring across Sheet, Document, and Deck (F-407 C4, plan §7).
 * Every number comes from tools (cell refs or deterministic calculation receipts), hidden content is quarantined
 * before any agent sees the file, and write operations produce previewable change sets — never silent overwrites.
 */

export const STUDIO_TOOL_NAMES = [
  'read_range',
  'set_cells',
  'insert_live_table',
  'insert_chart',
  'edit_chart',
  'remove_chart',
  'insert_live_data',
  'insert_table',
  'remove_block',
  'edit_slide',
  'remove_slide',
  'revise_report_section',
  'add_report_section',
  'remove_report_section',
  'insert_report_live_data',
  'remove_report_visual',
  'insert_report_drawing',
  'write_section',
  'revise_paragraph',
  'add_citation',
  'make_slide',
  'apply_template',
  'query_dataset',
  'search_memory',
  'check_citations',
  'check_numbers',
] as const;

export type StudioToolName = (typeof STUDIO_TOOL_NAMES)[number];

export type CalculationReceipt = {
  receiptId: string;
  datasetId: string;
  revision: number;
  operation: 'sum' | 'avg' | 'min' | 'max' | 'count' | 'lookup';
  column: string;
  filterSummary?: string;
  value: number;
  rowCount: number;
  computedAt: number;
};

export type StudioTypedOperation =
  | { tool: 'set_cells'; sheet: string; cells: Record<string, { v?: string | number | boolean | null; f?: string }> }
  | { tool: 'insert_live_table'; sheet?: string; startCell?: string; datasetId: string; title: string; headers: string[]; rows: Array<Array<string | number | boolean | null>>; revision?: number }
  | { tool: 'insert_chart'; sheet: string; title: string; kind: 'bar' | 'line' | 'area'; sourceRange: string; anchor?: string }
  | { tool: 'edit_chart'; sheet: string; chartId: string; title?: string; kind?: 'bar' | 'line'; sourceRange?: string }
  | { tool: 'remove_chart'; sheet: string; chartId: string }
  | { tool: 'insert_live_data'; afterBlockId?: string; datasetId: string; title: string; display: LiveDisplay }
  | { tool: 'insert_table'; afterBlockId?: string; headers: string[]; rows: string[][] }
  | { tool: 'remove_block'; blockId: string }
  | { tool: 'edit_slide'; slideId: string; title?: string; subtitle?: string; bullets?: string[]; notes?: string }
  | { tool: 'remove_slide'; slideId: string }
  | ReportOperation
  | { tool: 'write_section'; afterBlockId?: string; heading: string; level?: 1 | 2 | 3; body: string; receiptIds?: string[] }
  | { tool: 'revise_paragraph'; blockId: string; text: string; receiptIds?: string[] }
  | { tool: 'add_citation'; label: string; url?: string; datasetId?: string; revision?: number; blockId?: string; note?: string }
  | { tool: 'make_slide'; afterSlideIndex?: number; slide: Omit<DeckSlide, 'id'> }
  | { tool: 'apply_template'; templateId: 'equity-summary.v1' | 'kpi-brief.v1' | 'board-update.v1'; title?: string; metrics?: Array<{ label: string; value: string; delta?: string }> };

export type HiddenContentWarning = {
  count: number;
  items: Array<{ location: string; reason: string; excerpt: string }>;
};

export type RangeCellRead = {
  address: string;
  value: string | number | boolean | null;
  formula?: string;
  error?: string;
};

export function readRangeTool(
  doc: SheetDocument,
  sheetName: string,
  fromAddr: string,
  toAddr: string,
): { sheet: string; cells: RangeCellRead[] } {
  const sheet = doc.sheets.find(s => s.name === sheetName) ?? doc.sheets[0];
  if (!sheet) return { sheet: sheetName, cells: [] };
  const a = parseAddress(fromAddr);
  const b = parseAddress(toAddr);
  if (!a || !b) return { sheet: sheet.name, cells: [] };
  const wb = sheetDocumentWorkbook(doc);
  const r1 = Math.min(a.row, b.row);
  const r2 = Math.max(a.row, b.row);
  const c1 = Math.min(a.column, b.column);
  const c2 = Math.max(a.column, b.column);
  const cells: RangeCellRead[] = [];
  for (let r = r1; r <= r2; r += 1) {
    for (let c = c1; c <= c2; c += 1) {
      const view = wb.get(sheet.name, r, c);
      const val = view.value;
      if (isError(val)) {
        cells.push({ address: cellAddress(r, c), value: null, ...(view.formula ? { formula: view.formula } : {}), error: val.code });
      } else {
        cells.push({ address: cellAddress(r, c), value: (val ?? null) as string | number | boolean | null, ...(view.formula ? { formula: view.formula } : {}) });
      }
    }
  }
  return { sheet: sheet.name, cells };
}

export function queryDatasetTool(args: {
  datasetId: string;
  revision: number;
  rows: Array<Record<string, unknown>>;
  column: string;
  operation: CalculationReceipt['operation'];
  where?: { column: string; equals: string | number | boolean };
}): CalculationReceipt {
  const filtered = args.where
    ? args.rows.filter(row => row[args.where!.column] === args.where!.equals)
    : args.rows;
  const nums = filtered
    .map(row => Number(row[args.column]))
    .filter(n => Number.isFinite(n));
  let value = 0;
  if (args.operation === 'count') value = filtered.length;
  else if (args.operation === 'sum') value = nums.reduce((acc, n) => acc + n, 0);
  else if (args.operation === 'avg') value = nums.length ? nums.reduce((acc, n) => acc + n, 0) / nums.length : 0;
  else if (args.operation === 'min') value = nums.length ? Math.min(...nums) : 0;
  else if (args.operation === 'max') value = nums.length ? Math.max(...nums) : 0;
  else if (args.operation === 'lookup') value = nums[0] ?? 0;

  return {
    receiptId: `rcpt-${args.datasetId}-r${args.revision}-${args.operation}-${args.column}`,
    datasetId: args.datasetId,
    revision: args.revision,
    operation: args.operation,
    column: args.column,
    ...(args.where ? { filterSummary: `${args.where.column}=${String(args.where.equals)}` } : {}),
    value: Math.round(value * 10_000) / 10_000,
    rowCount: filtered.length,
    computedAt: Date.now(),
  };
}

export function extractSheetHiddenWarning(doc: SheetDocument): HiddenContentWarning | undefined {
  const items: HiddenContentWarning['items'] = [];
  for (const sheet of doc.sheets) {
    const hiddenRows = Object.entries(sheet.rows ?? {}).filter(([, r]) => r.hidden).map(([row]) => Number(row) + 1);
    if (hiddenRows.length) {
      items.push({ location: `Sheet "${sheet.name}"`, reason: 'hidden-rows', excerpt: `${hiddenRows.length} hidden row(s): ${hiddenRows.slice(0, 6).join(', ')}` });
    }
    for (const [addr, cell] of Object.entries(sheet.cells)) {
      if (cell.note) {
        items.push({ location: `${sheet.name}!${addr}`, reason: 'cell-note', excerpt: cell.note.text.slice(0, 120) });
      }
    }
  }
  return items.length ? { count: items.length, items } : undefined;
}

export function extractDocumentHiddenWarning(doc: StudioDocument): HiddenContentWarning | undefined {
  const hidden = doc.hiddenContent ?? [];
  if (!hidden.length) return undefined;
  return {
    count: hidden.length,
    items: hidden.map(h => ({
      location: h.blockIndex !== undefined ? `Part ${h.blockIndex + 1} of the document` : 'Document',
      reason: h.source,
      excerpt: h.text.slice(0, 140),
    })),
  };
}

export function extractDeckHiddenWarning(deck: DeckDocument): HiddenContentWarning | undefined {
  const hidden = deck.hiddenContent ?? [];
  if (!hidden.length) return undefined;
  return {
    count: hidden.length,
    items: hidden.map(h => ({
      location: `Slide ${h.slideIndex + 1}`,
      reason: h.source,
      excerpt: h.text.slice(0, 140),
    })),
  };
}

export type MemorySearchMatch = {
  id: string;
  title: string;
  excerpt: string;
  score: number;
};

export function searchMemoryTool(args: {
  query: string;
  items: ReadonlyArray<{ id: string; title: string; excerpt: string }>;
  limit?: number;
}): MemorySearchMatch[] {
  const terms = args.query.toLowerCase().split(/\W+/).filter(t => t.length >= 2);
  if (!terms.length) return [];
  const scored: MemorySearchMatch[] = [];
  for (const item of args.items) {
    const hay = `${item.title} ${item.excerpt}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (item.title.toLowerCase().includes(term)) score += 2;
      else if (hay.includes(term)) score += 1;
    }
    if (score > 0) scored.push({ ...item, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, args.limit ?? 10);
}

export type CitationCheckResult = {
  ok: boolean;
  totalCitations: number;
  issues: string[];
};

export function checkCitationsTool(doc: StudioDocument): CitationCheckResult {
  const known = new Set(doc.citations.map(c => c.id));
  const issues: string[] = [];
  for (const block of doc.blocks) {
    if ('runs' in block) {
      for (const run of block.runs) {
        if (run.citationId && !known.has(run.citationId)) {
          issues.push(`Block ${block.id} references unknown citation ${run.citationId}.`);
        }
      }
    }
  }
  for (const cite of doc.citations) {
    if (!cite.label.trim()) issues.push(`Citation ${cite.id} has an empty label.`);
    if (!cite.url && !cite.datasetId && !cite.note) {
      issues.push(`Citation "${cite.label}" has no URL, dataset reference, or source note.`);
    }
  }
  return { ok: issues.length === 0, totalCitations: doc.citations.length, issues };
}

export type NumberCheckResult = {
  ok: boolean;
  checkedCount: number;
  unsourced: Array<{ text: string; value: number; location: string }>;
};

const NUMBER_RE = /(?:[$€£])?-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?/g;

const MONTH_NAME = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const MONTH_AFTER = new RegExp(`^(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_NAME}\\b`, 'i');
const MONTH_BEFORE = new RegExp(`\\b${MONTH_NAME}\\.?\\s+$`, 'i');

function isDayOfDate(text: string, at: number, token: string, value: number): boolean {
  if (/[$€£%,.]/.test(token) || !Number.isInteger(value) || value < 1 || value > 31) return false;
  return MONTH_AFTER.test(text.slice(at + token.length, at + token.length + 16)) || MONTH_BEFORE.test(text.slice(Math.max(0, at - 12), at));
}

/** The figures written in a person's own request: a preview may use them without another source. */
export function numbersInText(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(NUMBER_RE)) {
    const value = normalizeNumericToken(match[0]);
    if (value !== null) out.push(value);
  }
  return out;
}

function normalizeNumericToken(raw: string): number | null {
  const cleaned = raw.replace(/[$€£,%]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Checks that every substantive numeric figure in prose (ignoring small ordinal/heading numbers like years 2020-2035
 * or single-digit list indices when clearly structural, or checking all numbers strictly when requested) is backed by
 * a known source value (sheet cell, calculation receipt, or dataset table value).
 */
export function checkNumbersTool(args: {
  proseSegments: Array<{ location: string; text: string }>;
  knownNumbers: readonly number[];
  tolerance?: number;
}): NumberCheckResult {
  const tol = args.tolerance ?? 0.01;
  const known = args.knownNumbers.filter(Number.isFinite);
  const matchesKnown = (value: number) =>
    known.some(k => Math.abs(k - value) <= tol || Math.abs(k * 100 - value) <= tol || Math.abs(k / 100 - value) <= tol);

  const unsourced: NumberCheckResult['unsourced'] = [];
  let checkedCount = 0;

  for (const seg of args.proseSegments) {
    for (const match of seg.text.matchAll(NUMBER_RE)) {
      const token = match[0];
      const value = normalizeNumericToken(token);
      if (value === null) continue;
      // Ignore bracketed citation indices like [1] handled separately or calendar years 1900..2100 without currency/percent
      if (!/[$€£%]/.test(token) && Number.isInteger(value) && value >= 1900 && value <= 2100) continue;
      // The day of a written date ("5 December", "Dec 5th") is part of a date, not a figure to source.
      if (isDayOfDate(seg.text, match.index ?? 0, token, value)) continue;
      checkedCount += 1;
      if (!matchesKnown(value)) {
        unsourced.push({ text: token, value, location: seg.location });
      }
    }
  }

  return { ok: unsourced.length === 0, checkedCount, unsourced };
}

export type FormulaAuditResult = {
  ok: boolean;
  newErrors: Array<{ sheet: string; address: string; code: string; formula?: string }>;
  circularRefs: Array<{ sheet: string; address: string }>;
  proseMismatches: Array<{ label: string; proseValue: number; cellValue: number; cellRef: string }>;
};

function collectSheetErrors(doc: SheetDocument): Map<string, { sheet: string; address: string; code: string; formula?: string }> {
  const wb = sheetDocumentWorkbook(doc);
  const out = new Map<string, { sheet: string; address: string; code: string; formula?: string }>();
  for (const sheet of doc.sheets) {
    for (const address of Object.keys(sheet.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      const view = wb.get(sheet.name, at.row, at.column);
      if (isError(view.value)) {
        out.set(`${sheet.name}!${address}`, { sheet: sheet.name, address, code: view.value.code, formula: view.formula });
      }
    }
  }
  return out;
}

export function auditSheetChangeSet(
  before: SheetDocument,
  after: SheetDocument,
  proseClaims: Array<{ label: string; sheet: string; address: string; proseValue: number }> = [],
): FormulaAuditResult {
  const beforeErrs = collectSheetErrors(before);
  const afterErrs = collectSheetErrors(after);
  const newErrors: FormulaAuditResult['newErrors'] = [];
  for (const [key, err] of afterErrs) {
    if (!beforeErrs.has(key) || beforeErrs.get(key)!.code !== err.code) newErrors.push(err);
  }

  const circularRefs: FormulaAuditResult['circularRefs'] = [];
  for (const sheet of after.sheets) {
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (!cell.f) continue;
      const at = parseAddress(address);
      if (!at) continue;
      const trace = tracePrecedents(after, sheet.id, at.row, at.column, 6);
      if (trace.circular) circularRefs.push({ sheet: sheet.name, address });
    }
  }

  const wbAfter = sheetDocumentWorkbook(after);
  const proseMismatches: FormulaAuditResult['proseMismatches'] = [];
  for (const claim of proseClaims) {
    const at = parseAddress(claim.address);
    if (!at) continue;
    const view = wbAfter.get(claim.sheet, at.row, at.column);
    const actual: Scalar = view.value;
    if (typeof actual === 'number' && Math.abs(actual - claim.proseValue) > 0.01) {
      proseMismatches.push({
        label: claim.label,
        proseValue: claim.proseValue,
        cellValue: actual,
        cellRef: `${claim.sheet}!${claim.address}`,
      });
    }
  }

  return {
    ok: newErrors.length === 0 && circularRefs.length === 0 && proseMismatches.length === 0,
    newErrors,
    circularRefs,
    proseMismatches,
  };
}

export function documentKnownNumbers(doc: StudioDocument, extraReceipts: readonly CalculationReceipt[] = []): number[] {
  const out: number[] = extraReceipts.map(r => r.value);
  for (const block of doc.blocks) {
    if (block.kind === 'table') {
      for (const row of block.rows) {
        for (const cell of row) {
          const text = cell.map(r => r.text).join('');
          for (const tok of text.match(NUMBER_RE) ?? []) {
            const n = normalizeNumericToken(tok);
            if (n !== null) out.push(n);
          }
        }
      }
    }
  }
  return out;
}

export function deckKnownNumbers(deck: DeckDocument, extraReceipts: readonly CalculationReceipt[] = []): number[] {
  const out: number[] = extraReceipts.map(r => r.value);
  for (const slide of deck.slides) {
    for (const el of slide.elements) {
      if (el.kind === 'table') {
        for (const row of el.rows) {
          for (const cell of row) {
            for (const tok of cell.match(NUMBER_RE) ?? []) {
              const n = normalizeNumericToken(tok);
              if (n !== null) out.push(n);
            }
          }
        }
      } else if (el.kind === 'metric') {
        for (const tok of `${el.value} ${el.delta ?? ''}`.match(NUMBER_RE) ?? []) {
          const n = normalizeNumericToken(tok);
          if (n !== null) out.push(n);
        }
      }
    }
  }
  return out;
}

export function extractBlockTextForAudit(block: DocBlock): string {
  return blockPlainText(block);
}

export function extractSlideTextForAudit(slide: DeckSlide): string {
  return slidePlainText(slide);
}
