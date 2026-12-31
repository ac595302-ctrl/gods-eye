import { parseFormula, type Node } from './formula/parse';
import { sheetLiteral } from './formula/print';
import { structuredArea, type TableIndex } from './formula/tables';
import { MAX_COLUMNS, MAX_ROWS } from './formula/values';
import { areaText, cellAddress, parseAddress, type SheetData, type SheetDocument } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { tableIndex } from './sheetTables';

/** Formula auditing (F-407 C1d-5): precedents (the cells a formula reads) and dependents (the formulas that read a cell).
 * Resolves direct cells, ranges, whole rows/columns, defined names (sheet-scoped and workbook-scoped), and structured
 * table references across all sheets without blocking the UI worker. */

export type TraceTarget = {
  sheetId: string;
  sheetName: string;
  area: Area;
  label: string;
  /** Hop distance from the audited cell (1 = direct, 2 = indirect, ...). */
  step: number;
  /** True when the target is on another sheet. */
  crossSheet: boolean;
};

export type TraceLink = {
  /** Source cell/area (on the shown sheet). */
  from: Area;
  /** Destination cell/area (on the shown sheet). */
  to: Area;
  step: number;
};

export type TraceResult = {
  mode: 'precedents' | 'dependents';
  origin: { sheetId: string; sheetName: string; row: number; column: number; address: string };
  depth: number;
  /** Whether stepping one hop deeper would uncover additional cells. */
  hasMore: boolean;
  /** True when any traced formula reaches back to the audited cell. */
  circular: boolean;
  /** Distinct targets reached up to `depth`, in step order. */
  targets: TraceTarget[];
  /** Same-sheet arrows ready for canvas painting on the audited sheet. */
  links: TraceLink[];
};

const MAX_NAME_DEPTH = 8;
const MAX_STEP_EXPANSION = 500;

function sheetByName(doc: SheetDocument, name: string): SheetData | undefined {
  const wanted = name.toLowerCase();
  return doc.sheets.find(sheet => sheet.name.toLowerCase() === wanted);
}

function refLabel(sheetName: string, area: Area, currentSheetId: string, targetSheetId: string): string {
  const range = areaText(area);
  return currentSheetId === targetSheetId ? range : `${sheetLiteral(sheetName)}!${range}`;
}

function areaContains(area: Area, row: number, column: number): boolean {
  return row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
}

function nodeKey(sheetId: string, area: Area): string {
  return `${sheetId}:${area.top},${area.left}:${area.bottom},${area.right}`;
}

function cellKey(sheetId: string, row: number, column: number): string {
  return `${sheetId}:${row},${column}`;
}

type DirectRef = { sheetId: string; sheetName: string; area: Area };

/** Extracts all cell/area references that one formula AST reads, expanding defined names and structured table refs. */
function collectFormulaRefs(
  doc: SheetDocument,
  tables: TableIndex,
  fromSheet: SheetData,
  fromRow: number,
  fromColumn: number,
  formulaText: string,
  visitedNames = new Set<string>(),
): DirectRef[] {
  let root: Node;
  try {
    root = parseFormula(formulaText.replace(/^=/, ''));
  } catch {
    return [];
  }
  const out: DirectRef[] = [];
  const seen = new Set<string>();
  const pushRef = (targetSheet: SheetData | undefined, area: Area) => {
    if (!targetSheet) return;
    const key = nodeKey(targetSheet.id, area);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ sheetId: targetSheet.id, sheetName: targetSheet.name, area });
  };

  const resolveSheet = (sheetName: string | null) => (sheetName ? sheetByName(doc, sheetName) : fromSheet);

  const visit = (node: Node, bound: ReadonlySet<string>) => {
    switch (node.type) {
      case 'cell':
      case 'spill': {
        const target = resolveSheet(node.sheet);
        pushRef(target, { top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column });
        return;
      }
      case 'area': {
        const target = resolveSheet(node.sheet);
        const top = node.wholeColumns ? 0 : Math.min(node.start.row, node.end.row);
        const bottom = node.wholeColumns ? MAX_ROWS - 1 : Math.max(node.start.row, node.end.row);
        const left = node.wholeRows ? 0 : Math.min(node.start.column, node.end.column);
        const right = node.wholeRows ? MAX_COLUMNS - 1 : Math.max(node.start.column, node.end.column);
        pushRef(target, { top, left, bottom, right });
        return;
      }
      case 'structured': {
        const shape = node.table === null ? tables.at(fromSheet.name, fromRow, fromColumn) : tables.named(node.table);
        if (!shape) return;
        const resolved = structuredArea(shape, node, fromRow, fromColumn, fromSheet.name);
        if ('problem' in resolved) return;
        pushRef(sheetByName(doc, shape.sheet), resolved);
        return;
      }
      case 'name': {
        const upper = node.name.toUpperCase();
        if (bound.has(upper) || visitedNames.size >= MAX_NAME_DEPTH) return;
        const defined =
          doc.names.find(item => item.sheet?.toLowerCase() === fromSheet.name.toLowerCase() && item.name.toUpperCase() === upper)
          ?? doc.names.find(item => !item.sheet && item.name.toUpperCase() === upper);
        if (defined) {
          const nameId = `${defined.sheet ?? ''}!${upper}`;
          if (visitedNames.has(nameId)) return;
          const nextVisited = new Set(visitedNames);
          nextVisited.add(nameId);
          const ownerSheet = defined.sheet ? sheetByName(doc, defined.sheet) ?? fromSheet : fromSheet;
          for (const ref of collectFormulaRefs(doc, tables, ownerSheet, fromRow, fromColumn, defined.formula, nextVisited)) {
            pushRef(doc.sheets.find(sheet => sheet.id === ref.sheetId), ref.area);
          }
          return;
        }
        const table = tables.named(node.name);
        if (table) {
          const resolved = structuredArea(table, { items: ['data'], first: null, last: null }, fromRow, fromColumn, fromSheet.name);
          if (!('problem' in resolved)) pushRef(sheetByName(doc, table.sheet), resolved);
        }
        return;
      }
      case 'call': {
        const nextBound = new Set(bound);
        node.args.forEach((arg, index) => {
          const last = index === node.args.length - 1;
          if (arg.type === 'name' && !last && ((node.name === 'LET' && index % 2 === 0) || node.name === 'LAMBDA')) {
            nextBound.add(arg.name.toUpperCase());
            return;
          }
          visit(arg, nextBound);
        });
        return;
      }
      case 'invoke':
        visit(node.target, bound);
        node.args.forEach(arg => visit(arg, bound));
        return;
      case 'unary':
      case 'percent':
        visit(node.arg, bound);
        return;
      case 'binary':
        visit(node.left, bound);
        visit(node.right, bound);
        return;
      case 'array':
        node.rows.forEach(row => row.forEach(item => visit(item, bound)));
        return;
      default:
        return;
    }
  };

  visit(root, new Set());
  return out;
}

/** Direct precedents of one cell (empty when the cell has no formula). */
export function directPrecedents(doc: SheetDocument, sheetId: string, row: number, column: number, tables = tableIndex(doc)): DirectRef[] {
  const sheet = doc.sheets.find(item => item.id === sheetId);
  if (!sheet) return [];
  const formula = sheet.cells[cellAddress(row, column)]?.f;
  if (formula === undefined) return [];
  return collectFormulaRefs(doc, tables, sheet, row, column, formula);
}

/** Traces formula precedents (cells that feed into the active cell) up to `depth` hops. */
export function tracePrecedents(doc: SheetDocument, sheetId: string, row: number, column: number, depth = 1): TraceResult {
  const originSheet = doc.sheets.find(item => item.id === sheetId) ?? doc.sheets[0];
  const tables = tableIndex(doc);
  const clampedDepth = Math.max(1, Math.min(10, Math.floor(depth)));
  const targets: TraceTarget[] = [];
  const links: TraceLink[] = [];
  const seenTargets = new Set<string>();
  const seenLinks = new Set<string>();
  const originCellKey = cellKey(originSheet.id, row, column);
  let circular = false;
  let hasMore = false;

  type Frontier = { sheetId: string; row: number; column: number };
  let frontier: Frontier[] = [{ sheetId: originSheet.id, row, column }];
  const expanded = new Set<string>([originCellKey]);

  for (let step = 1; step <= clampedDepth && frontier.length; step++) {
    const nextFrontier: Frontier[] = [];
    for (const current of frontier) {
      const refs = directPrecedents(doc, current.sheetId, current.row, current.column, tables);
      const toArea: Area = { top: current.row, left: current.column, bottom: current.row, right: current.column };
      for (const ref of refs) {
        if (ref.sheetId === originSheet.id && areaContains(ref.area, row, column)) circular = true;
        const tKey = nodeKey(ref.sheetId, ref.area);
        if (!seenTargets.has(tKey)) {
          seenTargets.add(tKey);
          targets.push({
            sheetId: ref.sheetId,
            sheetName: ref.sheetName,
            area: ref.area,
            label: refLabel(ref.sheetName, ref.area, originSheet.id, ref.sheetId),
            step,
            crossSheet: ref.sheetId !== originSheet.id,
          });
        }
        if (current.sheetId === originSheet.id && ref.sheetId === originSheet.id) {
          const lKey = `${nodeKey(ref.sheetId, ref.area)}->${nodeKey(current.sheetId, toArea)}`;
          if (!seenLinks.has(lKey)) {
            seenLinks.add(lKey);
            links.push({ from: ref.area, to: toArea, step });
          }
        }
        // Discover formula cells inside this precedent range for the next hop.
        const targetSheet = doc.sheets.find(item => item.id === ref.sheetId);
        if (!targetSheet) continue;
        for (const [address, cell] of Object.entries(targetSheet.cells)) {
          if (cell.f === undefined) continue;
          const at = parseAddress(address);
          if (!at || !areaContains(ref.area, at.row, at.column)) continue;
          const ck = cellKey(ref.sheetId, at.row, at.column);
          if (ck === originCellKey) { circular = true; continue; }
          if (expanded.has(ck) || nextFrontier.length >= MAX_STEP_EXPANSION) continue;
          expanded.add(ck);
          nextFrontier.push({ sheetId: ref.sheetId, row: at.row, column: at.column });
        }
      }
    }
    if (step === clampedDepth) {
      hasMore = nextFrontier.some(item => directPrecedents(doc, item.sheetId, item.row, item.column, tables).length > 0);
    }
    frontier = nextFrontier;
  }

  return {
    mode: 'precedents',
    origin: { sheetId: originSheet.id, sheetName: originSheet.name, row, column, address: cellAddress(row, column) },
    depth: clampedDepth,
    hasMore,
    circular,
    targets,
    links,
  };
}

type FormulaEntry = { sheetId: string; sheetName: string; row: number; column: number; refs: DirectRef[] };

function allFormulaEntries(doc: SheetDocument, tables: TableIndex): FormulaEntry[] {
  const entries: FormulaEntry[] = [];
  for (const sheet of doc.sheets) {
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (cell.f === undefined) continue;
      const at = parseAddress(address);
      if (!at) continue;
      entries.push({
        sheetId: sheet.id,
        sheetName: sheet.name,
        row: at.row,
        column: at.column,
        refs: collectFormulaRefs(doc, tables, sheet, at.row, at.column, cell.f),
      });
    }
  }
  return entries;
}

/** Traces formula dependents (cells whose formulas read the active cell) up to `depth` hops. */
export function traceDependents(doc: SheetDocument, sheetId: string, row: number, column: number, depth = 1): TraceResult {
  const originSheet = doc.sheets.find(item => item.id === sheetId) ?? doc.sheets[0];
  const tables = tableIndex(doc);
  const clampedDepth = Math.max(1, Math.min(10, Math.floor(depth)));
  const entries = allFormulaEntries(doc, tables);

  const directReaders = (targetSheetId: string, r: number, c: number) =>
    entries.filter(entry => entry.refs.some(ref => ref.sheetId === targetSheetId && areaContains(ref.area, r, c)));

  const targets: TraceTarget[] = [];
  const links: TraceLink[] = [];
  const seenTargets = new Set<string>();
  const seenLinks = new Set<string>();
  const originCellKey = cellKey(originSheet.id, row, column);
  let circular = false;
  let hasMore = false;

  type Frontier = { sheetId: string; row: number; column: number };
  let frontier: Frontier[] = [{ sheetId: originSheet.id, row, column }];
  const expanded = new Set<string>([originCellKey]);

  for (let step = 1; step <= clampedDepth && frontier.length; step++) {
    const nextFrontier: Frontier[] = [];
    for (const current of frontier) {
      const fromArea: Area = { top: current.row, left: current.column, bottom: current.row, right: current.column };
      const readers = directReaders(current.sheetId, current.row, current.column);
      for (const reader of readers) {
        const ck = cellKey(reader.sheetId, reader.row, reader.column);
        if (ck === originCellKey) { circular = true; continue; }
        const toArea: Area = { top: reader.row, left: reader.column, bottom: reader.row, right: reader.column };
        const tKey = nodeKey(reader.sheetId, toArea);
        if (!seenTargets.has(tKey)) {
          seenTargets.add(tKey);
          targets.push({
            sheetId: reader.sheetId,
            sheetName: reader.sheetName,
            area: toArea,
            label: refLabel(reader.sheetName, toArea, originSheet.id, reader.sheetId),
            step,
            crossSheet: reader.sheetId !== originSheet.id,
          });
        }
        if (current.sheetId === originSheet.id && reader.sheetId === originSheet.id) {
          const lKey = `${nodeKey(current.sheetId, fromArea)}->${nodeKey(reader.sheetId, toArea)}`;
          if (!seenLinks.has(lKey)) {
            seenLinks.add(lKey);
            links.push({ from: fromArea, to: toArea, step });
          }
        }
        if (!expanded.has(ck) && nextFrontier.length < MAX_STEP_EXPANSION) {
          expanded.add(ck);
          nextFrontier.push({ sheetId: reader.sheetId, row: reader.row, column: reader.column });
        }
      }
    }
    if (step === clampedDepth) {
      hasMore = nextFrontier.some(item => directReaders(item.sheetId, item.row, item.column).some(reader => !expanded.has(cellKey(reader.sheetId, reader.row, reader.column))));
    }
    frontier = nextFrontier;
  }

  return {
    mode: 'dependents',
    origin: { sheetId: originSheet.id, sheetName: originSheet.name, row, column, address: cellAddress(row, column) },
    depth: clampedDepth,
    hasMore,
    circular,
    targets,
    links,
  };
}
