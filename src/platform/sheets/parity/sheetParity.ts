/**
 * The Sheet's parity checklist with both office suites (F-407, plan §13: "parity is measured, not claimed").
 *
 * Each item is a daily feature named in the suites' public feature and shortcut documentation. `works` means it works
 * in the Sheet today and a test on synthetic data shows it; `partly` names what is missing; `not-yet` names the step
 * that builds it. Notes are read by users, so they never carry plan step codes; the step is its own field. The function score compares the engine's functions with the suites' published function lists
 * (`suiteFunctions.json`, names only). The plan, this file's test and the Sheet's Help menu all read this one list.
 */

export type ParityStatus = 'works' | 'partly' | 'not-yet';
export type ParityStep = 'C1c-3' | 'C1d' | 'later' | 'owner';

/** What the Help panel says for each step. When a step ships, its items become `works` and the next step moves up here. */
export const PARITY_STEP_TEXT: Record<ParityStep, string> = {
  'C1c-3': 'Planned for the next update.',
  C1d: 'Planned for the update after next.',
  later: 'Planned for a later update.',
  owner: 'Needs a decision before it is planned.',
};
export type ParityArea = 'Cells and editing' | 'Selection and moving' | 'Formulas' | 'Formatting' | 'Data' | 'Files and saving' | 'Working with others';

export type ParityItem = {
  area: ParityArea;
  feature: string;
  status: ParityStatus;
  /** What is missing or kept today, in words a user reads (no plan step codes). */
  note?: string;
  /** The plan step that builds it (plan section 13); the Help panel shows it through `PARITY_STEP_TEXT`. */
  step?: ParityStep;
  /** The test files that show it works (repository paths); required unless the status is not-yet. */
  tests?: string[];
};

const unit = (name: string) => `tests/${name}.test.ts`;
const browser = 'tests/e2e/sheet-editor.spec.ts';

export const SHEET_PARITY: readonly ParityItem[] = [
  // ---------- cells and editing ----------
  { area: 'Cells and editing', feature: 'Type in a cell; Enter, Tab and Shift move as both suites do', status: 'works', tests: [unit('sheetKeys'), unit('sheetController'), browser] },
  { area: 'Cells and editing', feature: 'Edit in the cell (F2) or the formula bar, with Enter and Edit modes', status: 'works', tests: [unit('sheetKeys'), browser] },
  { area: 'Cells and editing', feature: 'Numbers, dates, percents, currency and text read from what is typed', status: 'works', tests: [unit('sheetInput')] },
  { area: 'Cells and editing', feature: 'A new line in a cell (Alt/Option+Enter)', status: 'works', tests: [unit('sheetKeys')] },
  { area: 'Cells and editing', feature: 'Write the same entry in every selected cell (Ctrl/Cmd+Enter)', status: 'works', tests: [unit('sheetKeys')] },
  { area: 'Cells and editing', feature: 'Undo and redo, named for what they change', status: 'works', tests: [unit('sheetKeys'), unit('sheetOps'), browser] },
  { area: 'Cells and editing', feature: 'Clear contents, formatting or both', status: 'works', tests: [unit('sheetKeys'), unit('sheetController')] },
  { area: 'Cells and editing', feature: 'Cut, copy and paste in the sheet, references moved', status: 'works', tests: [unit('sheetController'), browser] },
  { area: 'Cells and editing', feature: 'Copy and paste with other apps (table and tab-separated text)', status: 'works', tests: [unit('sheetController')] },
  { area: 'Cells and editing', feature: 'Paste values only', status: 'works', tests: [unit('sheetKeys'), unit('sheetController')] },
  { area: 'Cells and editing', feature: 'Paste special (formats only, transpose, operations)', status: 'works', note: 'Values, formulas, formats, number formats, all except borders, column widths, notes, links; add, subtract, multiply, divide; skip blanks; transpose. A paste of everything brings the copied cells’ data validation and conditional formatting; formats bring the conditional formatting. Not yet: pasting data validation by itself.', tests: [unit('sheetPaste'), unit('sheetRuleCopy'), browser] },
  { area: 'Cells and editing', feature: 'Fill handle: copy or continue a series by dragging', status: 'works', tests: [unit('sheetFill'), unit('sheetStructureControls'), browser] },
  { area: 'Cells and editing', feature: 'Fill options after a drag (formatting only, values only)', status: 'not-yet', step: 'later' },
  { area: 'Cells and editing', feature: 'Fill down and right (Ctrl/Cmd+D, Ctrl/Cmd+R)', status: 'works', tests: [unit('sheetFill'), unit('sheetStructureControls'), browser] },
  { area: 'Cells and editing', feature: 'Insert and delete rows, columns and cells, references kept', status: 'works', tests: [unit('sheetStructure'), unit('sheetStructureControls'), browser] },
  { area: 'Cells and editing', feature: 'Hide and show rows and columns', status: 'works', tests: [unit('sheetStructureControls'), browser] },
  { area: 'Cells and editing', feature: 'Right-click menu for cells, rows and columns', status: 'works', tests: [unit('sheetStructureControls'), browser] },
  { area: 'Cells and editing', feature: 'Column width and row height by dragging; double-click to fit', status: 'works', tests: [unit('sheetKeys'), unit('sheetOps')] },
  { area: 'Cells and editing', feature: 'Find and replace', status: 'works', note: 'In this sheet, the selection or every sheet; what cells show or their formulas; match case, whole cell, regular expressions.', tests: [unit('sheetFind'), browser] },
  { area: 'Cells and editing', feature: 'Lists to choose from in a cell (data validation)', status: 'works', note: 'Insert > Dropdown or Data > Data validation: a list (typed items or cells), whole numbers, numbers, dates, times, text lengths or a custom formula; refuse, warn, inform or only mark a value that breaks it; help on select; Alt+Down Arrow opens the list. Paste and fill do not refuse: their values are marked, as in both suites. Copy, paste, cut and the fill handle bring a cell’s rule. Kept in xlsx and ods.', tests: [unit('sheetValidation'), unit('sheetFiles'), unit('sheetRuleCopy'), browser] },
  { area: 'Cells and editing', feature: 'Notes on cells', status: 'works', note: 'Shift+F2, Insert > Note or the cell menu; shown on hover and marked in the corner; Clear > Notes; paste notes only; kept in xlsx and ods (comment threads read as notes).', tests: [unit('sheetNotes'), unit('sheetFiles'), unit('sheetOds'), browser] },

  // ---------- selection and moving ----------
  { area: 'Selection and moving', feature: 'Click, Shift-click, drag and Ctrl/Cmd-click several areas', status: 'works', tests: [unit('sheetController'), unit('sheetKeys')] },
  { area: 'Selection and moving', feature: 'Whole rows and columns (headers, Shift+Space, Ctrl+Space), select all', status: 'works', tests: [unit('sheetKeys')] },
  { area: 'Selection and moving', feature: 'Jump to the edge of the data (Ctrl/Cmd+arrows), Home, Page Up and Down', status: 'works', tests: [unit('sheetKeys'), unit('sheetController')] },
  { area: 'Selection and moving', feature: 'Name box: see the selection, go to a cell, area or name', status: 'works', tests: [unit('sheetController'), browser] },
  { area: 'Selection and moving', feature: 'Freeze rows and columns', status: 'works', tests: [unit('sheetController'), unit('sheetFiles')] },
  { area: 'Selection and moving', feature: 'Sheets: add, rename, delete, switch (Ctrl+Page Up and Down)', status: 'works', tests: [unit('sheetOps'), unit('sheetKeys')] },
  { area: 'Selection and moving', feature: 'Move, copy and colour sheet tabs', status: 'works', note: 'From a tab\'s menu (its arrow, a right-click or Shift+F10): rename, duplicate, move left or right, tab colour, hide, show hidden sheets, delete; drag a tab to move it; the arrow keys move between tabs. Each change is one step to undo; a copy\'s references to itself follow the copy, as in Excel.', tests: [unit('sheetTabs'), browser] },
  { area: 'Selection and moving', feature: 'Zoom', status: 'works', note: '10 % to 400 %: the status bar\'s − and + and its levels, View > Zoom, Zoom to selection, Ctrl+scroll and a pinch (no key of its own: ⌘⌥= and ⌘⌥− insert and delete, as in Google Sheets). Kept for each sheet on this device; a file written from the Sheet keeps the zoom shown.', tests: [unit('sheetZoom'), browser] },

  // ---------- formulas ----------
  { area: 'Formulas', feature: 'Formulas recalculate through a dependency graph, off the main thread', status: 'works', tests: [unit('sheetWorkbook'), unit('sheetEngine')] },
  { area: 'Formulas', feature: 'Function list while typing a formula', status: 'works', tests: [unit('sheetKeys'), browser] },
  { area: 'Formulas', feature: 'Point at cells with arrows or the mouse while writing a formula', status: 'works', tests: [unit('sheetKeys'), browser] },
  { area: 'Formulas', feature: 'F4 switches between relative and absolute references', status: 'works', tests: [unit('sheetKeys')] },
  { area: 'Formulas', feature: 'References coloured in the formula while it is written', status: 'works', tests: [unit('sheetFormulaText')] },
  { area: 'Formulas', feature: 'Argument hints for the function being written', status: 'works', note: 'The argument at the caret is marked and described; the function list says what each function does. Shift+F1 or View > Formula help hides them.', tests: [unit('sheetFunctionHelp'), browser] },
  { area: 'Formulas', feature: 'Dynamic arrays that spill, and the # spill reference', status: 'works', tests: [unit('sheetWorkbook'), unit('sheetFormulas')] },
  { area: 'Formulas', feature: 'References to other sheets', status: 'works', tests: [unit('sheetWorkbook')] },
  { area: 'Formulas', feature: 'Named ranges', status: 'works', note: 'A new name in the name box names the selection; Data > Named ranges adds, renames (formulas follow), changes, deletes and goes to; for the whole workbook or one sheet; offered in the formula list; kept in xlsx and ods.', tests: [unit('sheetNames'), unit('sheetFiles'), unit('sheetWorkbook'), browser] },
  { area: 'Formulas', feature: 'Why a cell shows an error (on hover), circular references found', status: 'works', tests: [unit('sheetWorkbook')] },
  { area: 'Formulas', feature: 'AutoSum (Alt+= or Shift+Cmd+T)', status: 'works', tests: [unit('sheetKeys')] },
  { area: 'Formulas', feature: 'Show the cells a formula reads, or that read it', status: 'works', note: 'View > Formula auditing (and the cell menu): Trace precedents and Trace dependents draw directional arrows on the sheet, resolve named ranges and structured table references, detect circular loops, step multi-hop deeper, and jump across sheets.', tests: [unit('sheetTrace'), browser] },

  // ---------- formatting ----------
  { area: 'Formatting', feature: 'Number formats: preset list and the codes files use', status: 'works', note: 'And writing your own code, with a preview and a check of what it can show.', tests: [unit('sheetFormat'), unit('sheetController'), unit('sheetFormatting'), browser] },
  { area: 'Formatting', feature: 'More or fewer decimal places', status: 'works', tests: [unit('sheetController')] },
  { area: 'Formatting', feature: 'Bold, italic, underline, strikethrough', status: 'works', tests: [unit('sheetKeys'), browser] },
  { area: 'Formatting', feature: 'Text colour and fill colour', status: 'works', tests: [unit('sheetController')] },
  { area: 'Formatting', feature: 'Font and font size', status: 'works', note: 'The fonts this computer has (a font it lacks is drawn in a similar one and files keep it); sizes 1 to 409; rows grow to fit.', tests: [unit('sheetFormatting'), browser] },
  { area: 'Formatting', feature: 'Borders', status: 'works', note: 'Ten positions, six line styles and a colour.', tests: [unit('sheetFormatting'), browser] },
  { area: 'Formatting', feature: 'Horizontal and vertical alignment, wrap text', status: 'works', note: 'Rows grow to fit wrapped text unless their height was set by hand.', tests: [unit('sheetController'), unit('sheetFormatting')] },
  { area: 'Formatting', feature: 'Merge and unmerge cells', status: 'works', tests: [unit('sheetController'), unit('sheetOps')] },
  { area: 'Formatting', feature: 'Conditional formatting', status: 'works', note: 'Format > Conditional formatting: values compared with a number, a date, text or a formula; text that contains, starts or ends with something; dates from today; empty cells and errors; duplicate and unique values; the top or bottom values; above or below the average; a custom formula; colour scales, data bars and icon sets. Rules apply in order (the first wins what two rules set), can stop later rules, show on the sheet while they are written, and follow copy, paste, cut, fill and inserted rows and columns. Both xlsx (main + x14) and ods (ODF 1.3 style:map + LibreOffice calcext) keep rules and report unconfirmed extension details honestly in the fidelity table.', tests: [unit('sheetFormatRules'), unit('sheetRuleCopy'), unit('sheetFormatRuleFiles'), browser] },
  { area: 'Formatting', feature: 'Copy formatting (format painter)', status: 'works', note: 'Once, or kept on by a double-click until Esc; merged cells are copied where nothing would be lost.', tests: [unit('sheetFormatting'), browser] },

  // ---------- data ----------
  { area: 'Data', feature: 'Sort a range or a table', status: 'works', note: 'By several columns, A to Z or Z to A; rows hidden by hand or by a filter stay in place.', tests: [unit('sheetData'), unit('sheetSortFilterControls'), browser] },
  { area: 'Data', feature: 'Filter rows', status: 'partly', note: 'By values, by one or two tests, top and bottom, above and below average; filtering by colour or by date periods (this month, last year) is not here yet.', step: 'later', tests: [unit('sheetData'), unit('sheetSortFilterControls'), unit('sheetFiles'), unit('sheetOds'), browser] },
  { area: 'Data', feature: 'Tables with headers and structured references', status: 'partly', note: 'Make a table (Cmd/Ctrl+T, Insert or Data), formulas that name a table and its columns, growing as rows and columns are typed, pasted or filled next to it, a formula filled down its column, a totals row, rename, the name box, convert to plain cells, the table’s own filter buttons (sort and filter each column; Cmd/Ctrl+Shift+L shows or hides them), and the table in xlsx and ods files with its filter. Not yet: other table looks, and resizing by dragging.', step: 'C1d', tests: [unit('sheetTableRefs'), unit('sheetTableControls'), unit('sheetTableFields'), browser] },
  { area: 'Data', feature: 'Charts', status: 'not-yet', step: 'later' },
  { area: 'Data', feature: 'Pivot tables', status: 'not-yet', step: 'later' },
  { area: 'Data', feature: 'Remove duplicates, split text to columns', status: 'works', note: 'Also trim spaces (Data > Data cleanup).', tests: [unit('sheetCleanup'), unit('sheetController'), browser] },
  { area: 'Data', feature: 'Sum, average and count of the selection in the status bar', status: 'works', tests: [unit('sheetController'), browser] },

  // ---------- files and saving ----------
  { area: 'Files and saving', feature: 'Open and save Excel workbooks (.xlsx)', status: 'works', tests: [unit('sheetFiles'), unit('sheetRoutes'), browser] },
  { area: 'Files and saving', feature: 'Open and save OpenDocument spreadsheets (.ods)', status: 'works', tests: [unit('sheetOds')] },
  { area: 'Files and saving', feature: 'Open and save CSV and tab-separated text', status: 'works', tests: [unit('sheetInput')] },
  { area: 'Files and saving', feature: 'Say what a file kept, kept read-only or lost, on open and on save', status: 'works', tests: [unit('sheetFiles'), unit('sheetOds'), unit('sheetInput')] },
  { area: 'Files and saving', feature: 'Functions not built yet keep the value the file saved', status: 'works', tests: [unit('sheetWorkbook'), unit('sheetFiles')] },
  { area: 'Files and saving', feature: 'Kept as you work; saved to Memory; opens again after a restart', status: 'works', tests: [unit('sheetStorage'), browser] },
  { area: 'Files and saving', feature: 'A file that comes back is matched to its sheet', status: 'works', note: 'Matched by God’s Eye document ID or structure; offers “Review & accept changes” (and File > Compare with a file…) to inspect added, changed and removed cells and selectively accept changes as one undoable step instead of overwriting.', tests: [unit('sheetStorage'), unit('sheetDiffVersions'), browser] },
  { area: 'Files and saving', feature: 'Earlier versions to look at and restore', status: 'works', note: 'File > Earlier versions… lists saved Memory checkpoints with timestamps and sizes, previews what changed versus the current sheet, and restores any version as one undoable step.', tests: [unit('sheetDiffVersions'), browser] },
  { area: 'Files and saving', feature: 'Print and PDF', status: 'not-yet', step: 'later' },

  // ---------- working with others ----------
  { area: 'Working with others', feature: 'Several people editing at the same time', status: 'not-yet', note: 'A desktop app for one person today; this needs accounts and a sync service.', step: 'owner' },
  { area: 'Working with others', feature: 'Comment threads', status: 'not-yet', note: 'Comes with editing together.', step: 'owner' },
];

export type ParityScore = { works: number; partly: number; notYet: number; total: number };

export function parityScore(items: readonly ParityItem[] = SHEET_PARITY): ParityScore {
  const count = (status: ParityStatus) => items.filter(item => item.status === status).length;
  return { works: count('works'), partly: count('partly'), notYet: count('not-yet'), total: items.length };
}

export type SuiteFunctions = { name: string; category: string; versions?: string }[];
export type FunctionScore = { suite: 'Excel' | 'Google Sheets'; built: number; total: number; missing: SuiteFunctions };

/** How many of a suite's published worksheet functions the engine has, and which it does not have yet. Methods of data
 * types (".GetFields()" and the like, listed on the same page) are not worksheet functions and are not counted. */
export function functionScore(suite: FunctionScore['suite'], published: SuiteFunctions, built: readonly string[]): FunctionScore {
  const have = new Set(built.map(name => name.toUpperCase()));
  const seen = new Set<string>();
  const unique = published.filter(item => {
    const name = item.name.toUpperCase();
    if (name.startsWith('.') || seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const missing = unique.filter(item => !have.has(item.name.toUpperCase()));
  return { suite, built: unique.length - missing.length, total: unique.length, missing };
}
