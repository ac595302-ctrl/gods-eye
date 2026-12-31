import type { SheetCell, SheetDocument, SheetTable, StoredScalar } from '../shared/sheetDocument';

/** Messages between a Sheet window and its engine worker (F-407 C1c). The window keeps the document; the worker keeps
 * a copy loaded into the formula engine and answers with the results of formulas and the cells their spills fill. */

/** What a computed cell shows. `from` is the formula a spilled cell belongs to; `spill` the far corner of a formula's
 * spill; `reason` says why the value is an error; `note` why it is the value saved in the file. */
export type CellResult = { v: StoredScalar; reason?: string; note?: string; from?: [number, number]; spill?: [number, number] };
/** A cell's result, or null when it no longer has one (it shows its own value). */
export type ResultEntry = [sheet: string, row: number, column: number, result: CellResult | null];
export type EngineEdit = { sheet: string; address: string; cell: SheetCell | undefined; numFmt?: string };

export type EngineRequest =
  | { id: number; kind: 'load'; doc: SheetDocument }
  /** Cell edits, after the tables of the sheets named (by ID) are set, when a change moved or renamed them. */
  | { id: number; kind: 'cells'; edits: EngineEdit[]; tables?: Array<[sheet: string, tables: SheetTable[]]> }
  /** The value a formula has in each of some cells, without writing it there (F-407 C1d-4: a cell rule's formula, written
   * for `anchor` and moved to each cell as a copy would be). Answered after every edit sent before it. */
  | { id: number; kind: 'probe'; sheet: string; formula: string; anchor: [row: number, column: number]; cells: Array<[row: number, column: number]> };
export type EngineReply =
  | { id: number; kind: 'results'; full: boolean; results: ResultEntry[]; missing?: Array<[string, number]>; truncated?: boolean; ms: number;
      /** The functions the engine computes (sent with a load), for the formula autocomplete: the window does not load the
       * engine itself. */
      functions?: string[] }
  | { id: number; kind: 'probed'; values: StoredScalar[] }
  | { id: number; kind: 'failed'; message: string };
