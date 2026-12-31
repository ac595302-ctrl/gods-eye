import {
  parseAddress, styleKey,
  type CellStyle, type SheetCell, type SheetData, type SheetDocument, type StoredScalar,
} from './sheetDocument';
import { replaceDocument, type SheetPatch } from './sheetOps';

/** Workbook comparison and selective revision acceptance (F-407 C1d-5).
 * When a file downloaded from this app returns edited in another office app (matched by GodsEyeDocumentId or workbook
 * structure), or when comparing an earlier saved version, we show every cell and sheet difference so the operator can
 * accept or reject changes selectively instead of overwriting silently. */

export type CellDiffKind = 'added' | 'changed' | 'removed';

export type SheetCellDiff = {
  id: string;
  scope: 'cell';
  kind: CellDiffKind;
  sheetName: string;
  /** Sheet ID in the base workbook (undefined when the cell belongs to a newly added sheet). */
  baseSheetId?: string;
  /** Sheet ID in the incoming workbook (undefined when the cell belongs to a removed sheet). */
  incomingSheetId?: string;
  address: string;
  row: number;
  column: number;
  beforeText: string;
  afterText: string;
  beforeFormula?: string;
  afterFormula?: string;
  detail: string;
};

export type SheetTabDiff = {
  id: string;
  scope: 'sheet';
  kind: 'added' | 'removed';
  sheetName: string;
  cellCount: number;
  detail: string;
};

export type SheetDiffItem = SheetCellDiff | SheetTabDiff;

export type SheetDiff = {
  items: SheetDiffItem[];
  summary: {
    addedCells: number;
    changedCells: number;
    removedCells: number;
    addedSheets: number;
    removedSheets: number;
    total: number;
  };
};

function scalarText(value: StoredScalar | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'object') return value.e;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

function normalizedFormula(formula: string | undefined): string | null {
  if (formula === undefined) return null;
  return formula.replace(/^=/, '');
}

function cellDisplay(cell: SheetCell | undefined): string {
  if (!cell) return '';
  if (cell.f !== undefined) return `=${normalizedFormula(cell.f)}`;
  return scalarText(cell.v);
}

function normalizedStyle(doc: SheetDocument, styleIdx: number | undefined): string {
  if (!styleIdx || !doc.styles[styleIdx]) return '';
  return styleKey(doc.styles[styleIdx]);
}

function cellSignature(doc: SheetDocument, cell: SheetCell | undefined): string {
  if (!cell) return '';
  const f = normalizedFormula(cell.f);
  return JSON.stringify({
    // When a cell has a formula, the formula itself is authoritative; cached values recalculate on apply.
    v: f !== null ? null : (cell.v ?? null),
    f,
    s: normalizedStyle(doc, cell.s),
    link: cell.link ?? null,
    note: cell.note ? { text: cell.note.text, author: cell.note.author ?? '' } : null,
  });
}

function describeCellChange(baseDoc: SheetDocument, incomingDoc: SheetDocument, before: SheetCell | undefined, after: SheetCell | undefined): string {
  if (!before && after) return after.f !== undefined ? 'Formula added' : 'Value added';
  if (before && !after) return before.f !== undefined ? 'Formula cleared' : 'Value cleared';
  if (!before || !after) return 'Changed';
  const parts: string[] = [];
  if ((normalizedFormula(before.f) ?? '') !== (normalizedFormula(after.f) ?? '')) parts.push('formula');
  else if (before.f === undefined && JSON.stringify(before.v ?? null) !== JSON.stringify(after.v ?? null)) parts.push('value');
  if (normalizedStyle(baseDoc, before.s) !== normalizedStyle(incomingDoc, after.s)) parts.push('formatting');
  if ((before.note?.text ?? '') !== (after.note?.text ?? '')) parts.push('note');
  if ((before.link ?? '') !== (after.link ?? '')) parts.push('link');
  if (!parts.length) return 'Updated';
  const joined = parts.join(', ');
  return `${joined[0].toUpperCase()}${joined.slice(1)} changed`;
}

function matchSheets(base: SheetDocument, incoming: SheetDocument): {
  paired: Array<{ base: SheetData; incoming: SheetData }>;
  added: SheetData[];
  removed: SheetData[];
} {
  const paired: Array<{ base: SheetData; incoming: SheetData }> = [];
  const usedBase = new Set<string>();
  const usedIncoming = new Set<string>();

  // First match by exact sheet name (case-insensitive), since external apps preserve tab names rather than internal IDs.
  for (const inc of incoming.sheets) {
    const match = base.sheets.find(b => !usedBase.has(b.id) && b.name.toLowerCase() === inc.name.toLowerCase());
    if (match) {
      paired.push({ base: match, incoming: inc });
      usedBase.add(match.id);
      usedIncoming.add(inc.id);
    }
  }
  // Then match any remaining sheets by identical internal sheet ID (for earlier versions saved by this app).
  for (const inc of incoming.sheets) {
    if (usedIncoming.has(inc.id)) continue;
    const match = base.sheets.find(b => !usedBase.has(b.id) && b.id === inc.id);
    if (match) {
      paired.push({ base: match, incoming: inc });
      usedBase.add(match.id);
      usedIncoming.add(inc.id);
    }
  }

  return {
    paired,
    added: incoming.sheets.filter(sheet => !usedIncoming.has(sheet.id)),
    removed: base.sheets.filter(sheet => !usedBase.has(sheet.id)),
  };
}

/** Computes a deterministic, human-readable list of sheet and cell differences between `base` and `incoming`. */
export function diffSheetDocuments(base: SheetDocument, incoming: SheetDocument): SheetDiff {
  const items: SheetDiffItem[] = [];
  const { paired, added, removed } = matchSheets(base, incoming);
  let addedCells = 0, changedCells = 0, removedCells = 0;

  for (const sheet of added) {
    const count = Object.keys(sheet.cells).length;
    items.push({
      id: `sheet:add:${sheet.name}`,
      scope: 'sheet',
      kind: 'added',
      sheetName: sheet.name,
      cellCount: count,
      detail: `New sheet (${count.toLocaleString('en-US')} ${count === 1 ? 'cell' : 'cells'})`,
    });
  }
  for (const sheet of removed) {
    const count = Object.keys(sheet.cells).length;
    items.push({
      id: `sheet:remove:${sheet.name}`,
      scope: 'sheet',
      kind: 'removed',
      sheetName: sheet.name,
      cellCount: count,
      detail: `Removed sheet (${count.toLocaleString('en-US')} ${count === 1 ? 'cell' : 'cells'})`,
    });
  }

  for (const { base: bSheet, incoming: iSheet } of paired) {
    const addresses = new Set<string>([...Object.keys(bSheet.cells), ...Object.keys(iSheet.cells)]);
    const cellDiffs: SheetCellDiff[] = [];
    for (const address of addresses) {
      const before = bSheet.cells[address];
      const after = iSheet.cells[address];
      if (cellSignature(base, before) === cellSignature(incoming, after)) continue;
      const at = parseAddress(address) ?? { row: 0, column: 0 };
      const kind: CellDiffKind = !before ? 'added' : !after ? 'removed' : 'changed';
      if (kind === 'added') addedCells++;
      else if (kind === 'removed') removedCells++;
      else changedCells++;
      cellDiffs.push({
        id: `cell:${bSheet.name}!${address}`,
        scope: 'cell',
        kind,
        sheetName: bSheet.name,
        baseSheetId: bSheet.id,
        incomingSheetId: iSheet.id,
        address,
        row: at.row,
        column: at.column,
        beforeText: cellDisplay(before),
        afterText: cellDisplay(after),
        ...(before?.f !== undefined ? { beforeFormula: before.f } : {}),
        ...(after?.f !== undefined ? { afterFormula: after.f } : {}),
        detail: describeCellChange(base, incoming, before, after),
      });
    }
    cellDiffs.sort((a, b) => a.row - b.row || a.column - b.column);
    items.push(...cellDiffs);
  }

  return {
    items,
    summary: {
      addedCells,
      changedCells,
      removedCells,
      addedSheets: added.length,
      removedSheets: removed.length,
      total: items.length,
    },
  };
}

/** Copies a style from `sourceDoc` into `targetStyles` (deduplicated) and returns its new index. */
function importStyle(sourceDoc: SheetDocument, sourceIndex: number | undefined, targetStyles: CellStyle[], indexByKey: Map<string, number>): number | undefined {
  if (!sourceIndex || !sourceDoc.styles[sourceIndex]) return undefined;
  const style = structuredClone(sourceDoc.styles[sourceIndex]);
  const key = styleKey(style);
  const existing = indexByKey.get(key);
  if (existing !== undefined) return existing;
  const next = targetStyles.length;
  targetStyles.push(style);
  indexByKey.set(key, next);
  return next;
}

/** Builds one reversible SheetPatch that applies ONLY the accepted diff items from `incoming` onto `base`. */
export function applySheetDiff(base: SheetDocument, incoming: SheetDocument, acceptedIds: ReadonlySet<string>, label = 'Accept changes from file'): SheetPatch | null {
  const next = acceptedSheets(base, incoming, acceptedIds);
  return next && replaceDocument(base, next, label);
}
/** `base` with only the accepted differences of `incoming`. */
export function acceptedSheets(base: SheetDocument, incoming: SheetDocument, acceptedIds: ReadonlySet<string>): SheetDocument | null {
  if (!acceptedIds.size) return null;
  const diff = diffSheetDocuments(base, incoming);
  const chosen = diff.items.filter(item => acceptedIds.has(item.id));
  if (!chosen.length) return null;

  const next: SheetDocument = structuredClone(base);
  const styleMap = new Map<string, number>(next.styles.map((style, index) => [styleKey(style), index]));
  const remapCell = (cell: SheetCell): SheetCell => {
    const copy = structuredClone(cell);
    const mapped = importStyle(incoming, cell.s, next.styles, styleMap);
    if (mapped) copy.s = mapped; else delete copy.s;
    return copy;
  };
  const remapSheet = (sheet: SheetData): SheetData => {
    const copy = structuredClone(sheet);
    const cells: Record<string, SheetCell> = {};
    for (const [address, cell] of Object.entries(sheet.cells)) cells[address] = remapCell(cell);
    copy.cells = cells;
    if (copy.columns) {
      for (const line of Object.values(copy.columns)) {
        if (line.style) line.style = importStyle(incoming, line.style, next.styles, styleMap);
      }
    }
    if (copy.rows) {
      for (const line of Object.values(copy.rows)) {
        if (line.style) line.style = importStyle(incoming, line.style, next.styles, styleMap);
      }
    }
    // Ensure sheet ID does not collide with an existing sheet in `next`.
    const usedIds = new Set(next.sheets.map(item => item.id));
    if (usedIds.has(copy.id)) copy.id = `s-${Date.now().toString(36)}-${next.sheets.length + 1}`;
    return copy;
  };

  for (const item of chosen) {
    if (item.scope === 'sheet') {
      if (item.kind === 'added') {
        const src = incoming.sheets.find(sheet => sheet.name === item.sheetName);
        if (src) next.sheets.push(remapSheet(src));
      } else if (item.kind === 'removed' && next.sheets.length > 1) {
        const index = next.sheets.findIndex(sheet => sheet.name === item.sheetName);
        if (index >= 0) next.sheets.splice(index, 1);
      }
      continue;
    }
    const targetSheet = next.sheets.find(sheet => sheet.id === item.baseSheetId)
      ?? next.sheets.find(sheet => sheet.name.toLowerCase() === item.sheetName.toLowerCase());
    const sourceSheet = incoming.sheets.find(sheet => sheet.id === item.incomingSheetId)
      ?? incoming.sheets.find(sheet => sheet.name.toLowerCase() === item.sheetName.toLowerCase());
    if (!targetSheet) continue;
    const afterCell = sourceSheet?.cells[item.address];
    if (afterCell) targetSheet.cells[item.address] = remapCell(afterCell);
    else delete targetSheet.cells[item.address];
  }

  if (next.active !== undefined && next.active >= next.sheets.length) next.active = Math.max(0, next.sheets.length - 1);
  return next;
}

/** Candidate workbook summary for structural matching when an external office app stripped GodsEyeDocumentId. */
export type StructureCandidate = {
  id: string;
  title: string;
  sheetNames: string[];
  headers: string[];
};

/** Scores structural similarity between an incoming workbook and existing sheets (0–1). Returns the best match scoring
 * 0.75 or more whose column headers are at least half the same. */
export function matchSheetByStructure(incoming: SheetDocument, candidates: StructureCandidate[]): { id: string; title: string; score: number } | null {
  const incTitle = incoming.title.trim().toLowerCase();
  const incSheets = new Set(incoming.sheets.map(sheet => sheet.name.trim().toLowerCase()));
  const incHeaders = new Set<string>();
  for (const sheet of incoming.sheets) {
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (!/^[A-Z]+1$/.test(address)) continue;
      const text = scalarText(cell.v).trim().toLowerCase();
      if (text) incHeaders.add(text);
    }
  }

  let best: { id: string; title: string; score: number } | null = null;
  for (const candidate of candidates) {
    if (candidate.id === incoming.id) continue;
    const candSheets = new Set(candidate.sheetNames.map(name => name.trim().toLowerCase()));
    const sheetOverlap = candSheets.size
      ? [...incSheets].filter(name => candSheets.has(name)).length / Math.max(incSheets.size, candSheets.size)
      : 0;
    const candHeaders = new Set(candidate.headers.map(item => item.trim().toLowerCase()).filter(Boolean));
    const headerOverlap = candHeaders.size && incHeaders.size
      ? [...incHeaders].filter(h => candHeaders.has(h)).length / Math.max(incHeaders.size, candHeaders.size)
      : 0;
    // A title and default sheet names ("Book1", "Sheet1") are shared by unrelated workbooks: half the column headers
    // must match too.
    if (headerOverlap < 0.5) continue;
    const titleMatch = candidate.title.trim().toLowerCase() === incTitle ? 1 : 0;
    const score = titleMatch * 0.4 + sheetOverlap * 0.35 + headerOverlap * 0.25;
    if (score >= 0.75 && (!best || score > best.score)) best = { id: candidate.id, title: candidate.title, score };
  }
  return best;
}
