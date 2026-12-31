import { isError } from '../shared/formula/values';
import { functionNames } from '../shared/formula/evaluate';
import { moveFormula } from '../shared/formula/references';
import { parseAddress, scalarToStored, sheetDocumentWorkbook, storedToScalar, tableShapes, type SheetDocument, type SheetTable, type StoredScalar } from '../shared/sheetDocument';
import type { Workbook } from '../shared/workbook';
import type { CellResult, EngineEdit, EngineReply, EngineRequest, ResultEntry } from './sheetEngineProtocol';

/** The Sheet engine in its own thread (F-407 C1c), so a large workbook computes without stopping the grid. It loads the
 * document, applies cell edits in the order they arrive and answers with what changed. */

let workbook: Workbook | null = null;
const idByName = new Map<string, string>();
const nameById = new Map<string, string>();
/** At most this many spilled or changed cells go back in one reply, so a message stays bounded. A larger spill is still
 * computed; the reply says it was cut and the status line says so. */
const SPILL_SEND_LIMIT = 2_000_000;
let truncated = false;

function resultAt(sheetName: string, row: number, column: number): CellResult | null {
  const view = workbook!.get(sheetName, row, column);
  if (view.formula === undefined && !view.spilledFrom) return null;
  const result: CellResult = { v: scalarToStored(view.value) };
  if (view.reason) result.reason = view.reason;
  else if (isError(view.value) && view.value.reason) result.reason = view.value.reason;
  if (view.note) result.note = view.note;
  if (view.spilledFrom) result.from = [view.spilledFrom.row, view.spilledFrom.column];
  if (view.formula !== undefined) {
    const area = workbook!.spillArea(sheetName, row, column);
    if (area) result.spill = [area.bottom, area.right];
  }
  return result;
}

function loadAll(doc: SheetDocument): ResultEntry[] {
  truncated = false;
  idByName.clear(); nameById.clear();
  for (const sheet of doc.sheets) { idByName.set(sheet.name.toLowerCase(), sheet.id); nameById.set(sheet.id, sheet.name); }
  workbook = sheetDocumentWorkbook(doc, { trackChanges: true });
  workbook.takeChanges();
  const out: ResultEntry[] = [];
  let sent = 0;
  for (const sheet of doc.sheets) for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell.f === undefined) continue;
    const at = parseAddress(address);
    if (!at) continue;
    const result = resultAt(sheet.name, at.row, at.column);
    if (!result) continue;
    out.push([sheet.id, at.row, at.column, result]);
    if (result.spill) {
      for (let row = at.row; row <= result.spill[0] && sent < SPILL_SEND_LIMIT; row++) for (let column = at.column; column <= result.spill[1] && sent < SPILL_SEND_LIMIT; column++) {
        if (row === at.row && column === at.column) continue;
        const spilled = resultAt(sheet.name, row, column);
        if (spilled) { out.push([sheet.id, row, column, spilled]); sent++; }
      }
      if (sent >= SPILL_SEND_LIMIT) truncated = true;
    }
  }
  return out;
}

function applyEdits(edits: EngineEdit[], tables: Array<[string, SheetTable[]]> = []): ResultEntry[] {
  if (!workbook) throw new Error('The sheet engine has no workbook yet.');
  truncated = false;
  for (const [sheetId, list] of tables) { const name = nameById.get(sheetId); if (name) workbook.setTables(name, tableShapes(list)); }
  for (const edit of edits) {
    const name = nameById.get(edit.sheet);
    const at = parseAddress(edit.address);
    if (!name || !at) continue;
    const cell = edit.cell;
    if (cell?.f !== undefined) {
      const kept = cell.kept === undefined ? undefined : Array.isArray(cell.kept) ? cell.kept.map(line => line.map(storedToScalar)) : storedToScalar(cell.kept);
      workbook.setCell(name, at.row, at.column, { formula: cell.f, format: edit.numFmt, kept }, { legacy: cell.legacy === true });
    } else if (cell?.v !== undefined || edit.numFmt) workbook.setCell(name, at.row, at.column, { value: storedToScalar(cell?.v), format: edit.numFmt });
    else workbook.setCell(name, at.row, at.column, null);
  }
  workbook.recalculate();
  const out: ResultEntry[] = [];
  const seen = new Set<string>();
  let sent = 0;
  for (const area of workbook.takeChanges()) {
    const id = idByName.get(area.sheet.toLowerCase());
    if (!id) continue;
    for (let row = area.top; row <= area.bottom && sent < SPILL_SEND_LIMIT; row++) for (let column = area.left; column <= area.right && sent < SPILL_SEND_LIMIT; column++) {
      const key = `${id}\u0000${row}\u0000${column}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([id, row, column, resultAt(area.sheet, row, column)]);
      sent++;
    }
    if (sent >= SPILL_SEND_LIMIT) truncated = true;
  }
  return out;
}

const missing = () => [...workbook!.missingFunctions().entries()];

/** At most this many cells are probed at once (a rule over a whole column is checked where it has values). */
const PROBE_LIMIT = 100_000;
function probe(sheetId: string, formula: string, anchor: [number, number], cells: Array<[number, number]>): StoredScalar[] {
  if (!workbook) throw new Error('The sheet engine has no workbook yet.');
  const name = nameById.get(sheetId);
  if (!name) throw new Error('That sheet is no longer in the workbook.');
  return cells.slice(0, PROBE_LIMIT).map(([row, column]) => scalarToStored(workbook!.evaluateAt(name, row, column, moveFormula(formula, row - anchor[0], column - anchor[1]))));
}

self.onmessage = (event: MessageEvent<EngineRequest>) => {
  const request = event.data;
  const started = performance.now();
  let reply: EngineReply;
  try {
    if (request.kind === 'load') {
      const results = loadAll(request.doc);
      reply = { id: request.id, kind: 'results', full: true, results, missing: missing(), truncated, ms: performance.now() - started, functions: functionNames() };
    } else if (request.kind === 'probe') {
      reply = { id: request.id, kind: 'probed', values: probe(request.sheet, request.formula, request.anchor, request.cells) };
    } else {
      const results = applyEdits(request.edits, request.tables);
      const formulas = request.edits.some(edit => edit.cell?.f !== undefined);
      reply = { id: request.id, kind: 'results', full: false, results, missing: formulas ? missing() : undefined, truncated, ms: performance.now() - started };
    }
  } catch (problem) {
    reply = { id: request.id, kind: 'failed', message: problem instanceof Error ? problem.message : String(problem) };
  }
  (self as unknown as Worker).postMessage(reply);
};
