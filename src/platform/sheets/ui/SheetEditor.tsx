import GraphReferenceBlock from '../../../features/unified-memory/ui/graph-consumer/GraphReferenceBlock';
import { hasGraphWorksheet } from '../shared/sheetGraphReference';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, DecimalsArrowLeft, DecimalsArrowRight, Italic, Minus, PaintBucket, Paintbrush, Plus, Redo2,
  Sigma, Strikethrough, TableCellsMerge, Underline, Undo2, Waypoints, WrapText,
} from 'lucide-react';
import { useOwnerWindow } from '../../windows/ownerWindow';
import { SheetController, htmlTableCells, newSheetId } from '../client/sheetController';
import type { SheetSession } from '../client/sheetSession';
import { openSheetFileBytes, saveSheetFileBytes } from '../client/sheetStorage';
import { editText, shownCell } from '../shared/sheetDisplay';
import { addSheet, removeSheet, renameSheet, replaceDocument, setTitle, sheetNameProblem } from '../shared/sheetOps';
import { traceDependents, tracePrecedents } from '../shared/sheetTrace';
import { acceptCompletion, functionCompletion, sheetKey, type KeyLike } from './sheetKeys';
import { CompletionList, FormulaHintCard, SheetGrid, type GridMenuRequest, type SheetGridApi } from './SheetGrid';
import { INTERNAL_FUNCTIONS, formulaHint, loadFunctionHelp, type FunctionHelpTable } from './functionHelp';
import { MAX_ZOOM, MIN_ZOOM, ZOOM_CHOICES } from '../client/sheetView';
import { SheetHelp, type SheetHelpView } from './SheetHelp';
import { SheetFilterMenu } from './SheetFilterMenu';
import { SheetSortDialog, type SortRequest } from './SheetSortDialog';
import { SheetTableDialog, type TableRequest } from './SheetTableDialog';
import { SheetMeaningsDialog } from './SheetMeaningsDialog';
import { SheetLiveDatasetDialog } from './SheetLiveDatasetDialog';
import { SheetReportDialog, type SheetReportHost } from './SheetReportDialog';
import { SheetDuplicatesDialog, SheetSplitDialog, type DuplicatesRequest } from './SheetCleanupDialogs';
import { SheetNamesDialog } from './SheetNamesDialog';
import { SheetValidationDialog } from './SheetValidationDialog';
import { SheetFormatRulesPanel } from './SheetFormatRulesPanel';
import { SheetRevisionDialog } from './SheetRevisionDialog';
import { lazy } from '../../../platform/lazyView';
import { applySelectedSheetChanges, simulateSheetOperations, type StudioChangeProposal } from '../../studio-ai/shared/studioPlan';
import { formatValue } from '../shared/format';
import { SheetVersionsDialog } from './SheetVersionsDialog';

import { useStudioWorkspaceItem } from '../../studio-ai/ui/studioWorkspace';
import { sheetOutline } from '../../studio-ai/shared/studioOutline';
import { newSheetChart, sheetChartSourceText, SHEET_CHART_LIMITS } from '../shared/sheetCharts';
const StudioAiDrawer = lazy(() => import('../../studio-ai/ui/StudioAiDrawer'));
import type { RuleInput } from '../shared/sheetValidation';
import type { Area } from '../shared/sheetGeometry';
import { parseAddress, sheetDocumentWorkbook, type SheetDocument } from '../shared/sheetDocument';
import { tableUseLines, datasetUseRequest, type SheetDatasetRequest, type UseDestination } from '../shared/sheetUseIn';
import { liveStatus } from './liveTableText';
import { NEW_FIND, SheetFindPanel, useSheetFind, type FindSettings } from './SheetFindPanel';
import { BORDER_CHOICES, BordersButton, FontControls, NumberFormatDialog } from './SheetFormatControls';
import { PasteSpecialDialog, type ClipboardShape } from './SheetPasteSpecial';
import type { PasteOptions } from '../shared/sheetOps';
import type { BorderLine } from '../shared/sheetDocument';
import { nextHit } from '../shared/sheetFind';
import { findName, shownNames } from '../shared/sheetNames';
import { headerHeight } from './sheetPaint';
import { columnName } from '../shared/formula/values';
import { useOriginalFile } from '../../studio/originals/ui/useOriginalFile';
import { useTogether } from '../../studio/together/ui/useTogether';
import { ContextMenu, formatRestoreTime, MenuButton, MenuPopover, SWATCHES, stepWords, type MenuItem } from '../../studio/ui/StudioMenus';

export { SWATCHES };

/** A Sheet in its editor (F-407 C1c): one menu row, one tool row, the formula bar, the grid, and the sheet tabs with
 * the status line. Every control works; nothing is shown before it does. The look follows the sidebar: navy surfaces,
 * thin borders, restrained cyan for what is selected. */

export type SheetEditorProps = {
  session: SheetSession;
  /** False while the tab is hidden: the editor keeps its state but takes no keys. */
  active: boolean;
  onNewSheet?(): void;
  onOpenFile?(): void;
  /** Something the host should say (a file saved, what a format did not keep). */
  onNotice?(text: string): void;
  /** Opens a table's live dataset in another feature (Use in): Analytics, World Map, Alerts, a report or Intel Search. */
  onUseDataset?(request: SheetDatasetRequest): void;
  /** The host's reports, for Use in > Report: a table's live dataset as a block in a new or saved report. */
  reports?: SheetReportHost;
  /** Optional returning-file comparison request raised by the workspace when an edited copy comes back. */
  compareRequest?: { incomingDoc: SheetDocument; sourceLabel: string; matchNote?: string; token: number } | null;
  onClearCompareRequest?(): void;
};

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** Day before month where this computer writes dates that way (typed dates follow it). */
function dayFirstHere(): boolean {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date(2000, 11, 31));
    return parts.findIndex(part => part.type === 'day') < parts.findIndex(part => part.type === 'month');
  } catch { return false; }
}

export const NUMBER_FORMATS: Array<{ label: string; code: string | undefined; example?: string }> = [
  { label: 'Automatic', code: undefined },
  { label: 'Plain text', code: '@' },
  { label: 'Number', code: '#,##0.00', example: '1,000.12' },
  { label: 'Whole number', code: '#,##0', example: '1,000' },
  { label: 'Percent', code: '0.00%', example: '10.12%' },
  { label: 'Scientific', code: '0.00E+00', example: '1.01E+03' },
  { label: 'Currency', code: '$#,##0.00', example: '$1,000.12' },
  { label: 'Accounting', code: '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', example: '$ (1,000.12)' },
  { label: 'Date', code: 'd mmm yyyy', example: '26 Sep 2026' },
  { label: 'Time', code: 'h:mm AM/PM', example: '3:59 PM' },
  { label: 'Date and time', code: 'd mmm yyyy h:mm', example: '26 Sep 2026 15:59' },
];
/** The drag data of a sheet tab (only the tab strip reads it). */
const TAB_DRAG = 'application/x-ge-sheet-tab';

type ContextKind = GridMenuRequest['kind'] | 'insert' | 'delete' | 'sheet';
const CONTEXT_LABELS: Record<ContextKind, string> = { cells: 'Cell actions', rows: 'Row actions', columns: 'Column actions', insert: 'Insert', delete: 'Delete', sheet: 'Sheet actions' };

function ColorButton({ id, label, icon, current, automaticLabel, onPick, open, onOpenChange, keepFocus }: {
  id: string; label: string; icon: ReactNode; current: string | undefined; automaticLabel: string; onPick(color: string | undefined): void;
  open: boolean; onOpenChange(open: boolean): void; keepFocus(): void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const win = useOwnerWindow();
  useLayoutEffect(() => { if (open) ref.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (ref.current && !ref.current.contains(event.target as Node) && !(event.target as Element)?.closest?.(`[id="${id}"]`)) onOpenChange(false); };
    win.document.addEventListener('pointerdown', away, true);
    return () => win.document.removeEventListener('pointerdown', away, true);
  }, [open, win, id, onOpenChange]);
  const pick = (color: string | undefined) => { onOpenChange(false); onPick(color); keepFocus(); };
  return (
    <span className="ge-sheet-menu-anchor">
      <button id={id} type="button" className="ge-sheet-tool" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        {icon}<span className="ge-sheet-swatch-bar" style={{ background: current ?? 'transparent' }} aria-hidden="true" />
      </button>
      {open && (
        <div ref={ref} className="ge-sheet-palette" role="dialog" aria-label={label} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onOpenChange(false); keepFocus(); } }}>
          <button type="button" className="ge-sheet-palette-auto" onClick={() => pick(undefined)}>{automaticLabel}</button>
          <div className="ge-sheet-palette-grid">
            {SWATCHES.map(swatch => (
              <button key={swatch.color} type="button" aria-label={swatch.name} title={swatch.name} aria-pressed={current?.toLowerCase() === swatch.color} style={{ background: swatch.color }} onClick={() => pick(swatch.color)} />
            ))}
          </div>
        </div>
      )}
    </span>
  );
}

/** Formula help (the argument hints) is shown unless the person hid it on this device (Shift+F1, View > Formula help). */
const FORMULA_HELP_KEY = 'ge.sheet-formula-help.v1';
function readFormulaHelp(win: Window): boolean {
  try { return win.localStorage.getItem(FORMULA_HELP_KEY) !== 'hidden'; } catch { return true; }
}
function keepFormulaHelp(win: Window, shown: boolean) {
  try { if (shown) win.localStorage.removeItem(FORMULA_HELP_KEY); else win.localStorage.setItem(FORMULA_HELP_KEY, 'hidden'); } catch { /* Kept for this visit only. */ }
}

// ---------- the editor ----------
export function SheetEditor({ session, active, onNewSheet, onOpenFile, onNotice, onUseDataset, reports, compareRequest, onClearCompareRequest }: SheetEditorProps) {
  const win = useOwnerWindow();
  const controller = useMemo(() => { const made = new SheetController(session); made.dayFirst = dayFirstHere(); return made; }, [session]);
  useSyncExternalStore(session.subscribe, session.getVersion);
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  useSyncExternalStore(session.live.subscribe, session.live.getVersion);
  const mac = useMemo(isMac, []);
  const mod = mac ? '⌘' : 'Ctrl+';
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const barRef = useRef<HTMLTextAreaElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [barIndex, setBarIndex] = useState(0);
  const [help, setHelp] = useState<SheetHelpView | null>(null);
  const [pick, setPick] = useState(0);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [functionHelp, setFunctionHelp] = useState<FunctionHelpTable | null>(null);
  const [formulaHelp, setFormulaHelp] = useState(() => readFormulaHelp(win));
  const [light, setLight] = useState(false);
  const [nameText, setNameText] = useState<string | null>(null);
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'title' | 'sheet'; id: string; text: string; problem?: string } | null>(null);
  /** A tab being dragged to another place, and where it would go. */
  const [tabDrag, setTabDrag] = useState<{ id: string; over?: { id: string; side: 'before' | 'after' } } | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  /** Set when the arrow keys move between tabs: the shown tab takes the keyboard after it is drawn. */
  const focusTab = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [context, setContext] = useState<{ x: number; y: number; kind: ContextKind } | null>(null);
  /** A column's filter menu: of the sheet's filter, or of a table's (with what the column means). */
  const [filterMenu, setFilterMenu] = useState<{ column: number; x: number; y: number; table?: string } | null>(null);
  /** The table whose column meanings are open (Data > Table > Column meanings). */
  const [meaningsFor, setMeaningsFor] = useState<string | null>(null);
  /** The table whose live dataset is open (Use in > Live dataset, Data > Table > Live dataset). */
  const [liveFor, setLiveFor] = useState<{ table: string; then?: UseDestination } | null>(null);
  /** The table being added to a report (Use in > Report). */
  const [reportFor, setReportFor] = useState<string | null>(null);
  const [sortRequest, setSortRequest] = useState<SortRequest | null>(null);
  /** Data > Data cleanup: the cells Remove duplicates or Split text acts on. */
  const [duplicatesRequest, setDuplicatesRequest] = useState<DuplicatesRequest | null>(null);
  const [splitArea, setSplitArea] = useState<Area | null>(null);
  /** Data > Named ranges (and the cell menu's Name these cells). */
  const [namesOpen, setNamesOpen] = useState(false);
  /** Data > Data validation (and Insert > Dropdown, which starts it with a list). */
  const [rulesOpen, setRulesOpen] = useState<{ start?: Partial<RuleInput> } | null>(null);
  const [formatDialog, setFormatDialog] = useState(false);
  const [tableRequest, setTableRequest] = useState<TableRequest | null>(null);
  const [pasteDialog, setPasteDialog] = useState<{ shape: ClipboardShape; payload: { text: string; html?: string; cells?: string[][] } } | null>(null);
  /** The line borders are drawn with (kept while the Sheet is open, as both suites keep it). */
  const [borderLine, setBorderLine] = useState<BorderLine>({ style: 'thin' });
  const [findOpen, setFindOpen] = useState<{ replace: boolean; token: number } | null>(null);
  const [findSettings, setFindSettings] = useState<FindSettings>(NEW_FIND);
  /** A change that was made, with the step its Undo takes back: after another edit the link goes. */
  const [restoreBanner, setRestoreBanner] = useState<{ text: string; change: unknown } | null>(null);
  const [findTop, setFindTop] = useState(80);
  /** The grid's lower edge, so a tall panel over it stops above the sheet tabs and status bar. */
  const [gridBottom, setGridBottom] = useState<number | undefined>(undefined);
  /** The room under the grid, for a panel pinned to its lower edge (it stays right when the window is resized). */
  const [gridBelow, setGridBelow] = useState<number | undefined>(undefined);
  /** Format > Conditional formatting: the panel over the grid's top right (a new number opens it afresh). */
  const [formatOpen, setFormatOpen] = useState<number | null>(null);
  /** Formula auditing (C1d-5): active precedents/dependents trace anchored on one cell. */
  const [traceState, setTraceState] = useState<{ mode: 'precedents' | 'dependents'; sheetId: string; row: number; column: number; depth: number } | null>(null);
  /** File > Compare with a file… (C1d-5): returning/external workbook loaded for selective acceptance. */
  const [compareDialog, setCompareDialog] = useState<{ incomingDoc: SheetDocument; sourceLabel: string; matchNote?: string } | null>(null);
  /** File > Earlier versions… (C1d-5): Memory checkpoint history & restore dialog. */
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  /** Insert > Chart: a chart of the selected block (labels in its first column, a series name over each other column),
   * beside it. One undo step. */
  const insertChart = (kind: 'bar' | 'line') => {
    const area = controller.range;
    const data = controller.sheet;
    if (area.bottom - area.top < 1 || area.right - area.left < 1) {
      controller.notice('To add a chart, select its cells first: labels in the first column and a name over each series.');
      return;
    }
    if ((data.charts?.length ?? 0) >= SHEET_CHART_LIMITS.charts) {
      controller.notice(`A sheet holds at most ${SHEET_CHART_LIMITS.charts} charts.`);
      return;
    }
    const named = session.value(data.id, area.top, area.left + 1);
    const title = typeof named === 'string' && named.trim() ? named.trim().slice(0, 160) : `${kind === 'bar' ? 'Bar' : 'Line'} chart`;
    const chart = newSheetChart(data.name, title, kind, sheetChartSourceText(data.name, area));
    session.apply({ label: `Add the chart “${title}”`, cells: [], sheets: [{ sheet: data.id, before: { charts: data.charts }, after: { charts: [...(data.charts ?? []), chart] } }] });
  };
  const graphWorkbook=hasGraphWorksheet(session.doc),graphSheet=controller.sheet.graphReference;
  const workspaceKey = useStudioWorkspaceItem(graphWorkbook ? null : { kind: 'sheet', title: () => session.doc.title, read: () => session.doc, outline: () => sheetOutline(session.doc) });
  const [aiPreview, setAiPreview] = useState<{ proposal: StudioChangeProposal; selectedIds: ReadonlySet<string> } | null>(null);
  const compareInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!compareRequest) return;
    setCompareDialog({
      incomingDoc: compareRequest.incomingDoc,
      sourceLabel: compareRequest.sourceLabel,
      matchNote: compareRequest.matchNote,
    });
    onClearCompareRequest?.();
  }, [compareRequest, onClearCompareRequest]);
  const find = useSheetFind(controller, findSettings, Boolean(findOpen), session.version);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const gridApi = useRef<SheetGridApi | null>(null);
  const edit = controller.edit;
  const ids = useMemo(() => `sheet-${session.doc.id}`, [session]);

  const keepFocus = useCallback(() => { (controller.edit?.source === 'bar' ? barRef.current : fieldRef.current)?.focus({ preventScroll: true }); }, [controller]);
  useEffect(() => { if (active) win.requestAnimationFrame(() => fieldRef.current?.focus({ preventScroll: true })); }, [active, win]);
  // The shown tab stays in view in the tab strip (a new copy, a sheet shown again, a tab moved); after the arrow keys it
  // takes the keyboard.
  const shownSheetId = controller.sheetId;
  const sheetCount = session.doc.sheets.length;
  useLayoutEffect(() => {
    const strip = tabsRef.current;
    const tab = strip?.querySelector<HTMLElement>('.ge-sheet-tab[data-shown=true]');
    if (!strip || !tab) return;
    const room = strip.getBoundingClientRect(), box = tab.getBoundingClientRect();
    // The strip's right end fades out over 18 pixels: a tab under the fade is not in view.
    if (box.left < room.left) strip.scrollLeft -= room.left - box.left + 8;
    else if (box.right > room.right - 18) strip.scrollLeft += box.right - (room.right - 18) + 8;
    if (focusTab.current) { focusTab.current = false; tab.querySelector<HTMLElement>('[role=tab]')?.focus({ preventScroll: true }); }
  }, [shownSheetId, sheetCount]);
  // A zoom changed just before the editor closes, or the page is left or reloaded, is kept too; so are the last changes
  // (the device draft is otherwise written a moment after them).
  useEffect(() => {
    const keep = () => controller.keepZooms();
    const leave = () => { keep(); session.keepDraftOnLeave(); };
    win.addEventListener('pagehide', leave);
    return () => { win.removeEventListener('pagehide', leave); keep(); };
  }, [controller, session, win]);
  // Which of the sheet's tables are live datasets, and where each stands (read once when the sheet opens; each version
  // sent reads it again).
  useEffect(() => {
    const owner = new AbortController();
    void session.live.load(owner.signal).catch(() => undefined);
    return () => owner.abort();
  }, [session]);
  // A Memory checkpoint when the window is hidden or closed (changes are on this device already).
  useEffect(() => {
    const hidden = () => { if (win.document.visibilityState === 'hidden') { void session.checkpoint(); controller.keepZooms(); } };
    win.document.addEventListener('visibilitychange', hidden);
    return () => win.document.removeEventListener('visibilitychange', hidden);
  }, [session, controller, win]);

  // ---------- the function list and the argument hints ----------
  const functionNames = useMemo(() => session.engine.functions.filter(name => !INTERNAL_FUNCTIONS.has(name)), [session.engine.functions]);
  // The names a formula on the edited sheet reads: the workbook's and that sheet's own.
  const docNames = controller.doc.names, editSheet = edit?.sheetId;
  const definedNames = useMemo(() => {
    const sheetName = controller.doc.sheets.find(sheet => sheet.id === editSheet)?.name;
    return [...new Set(shownNames(controller.doc).filter(item => !item.sheet || item.sheet === sheetName).map(item => item.name))];
  }, [controller, docNames, editSheet]);
  const completion = useMemo(() => {
    if (!edit || dismissedFor === edit.text) return null;
    return functionCompletion(edit.text, edit.caret, functionNames, definedNames);
  }, [edit, dismissedFor, functionNames, definedNames]);
  // The descriptions load in a chunk of their own after the editor opens; until then the hints wait.
  useEffect(() => {
    let live = true;
    loadFunctionHelp().then(table => { if (live) setFunctionHelp(table); }, () => undefined);
    return () => { live = false; };
  }, []);
  const hint = useMemo(() => (functionHelp && formulaHelp && edit && !completion && !edit.problem ? formulaHint(functionHelp, edit.text, edit.caret) : null),
    [functionHelp, formulaHelp, edit, completion]);
  const describeFunction = useCallback((name: string) => {
    if (completion?.defined?.includes(name)) {
      const sheetName = controller.doc.sheets.find(sheet => sheet.id === editSheet)?.name ?? controller.sheet.name;
      const item = findName(controller.doc, name, sheetName);
      return item ? `Name: stands for ${item.formula.replace(/^=/, '')}` : null;
    }
    return functionHelp?.entries[name]?.[1] ?? null;
  }, [functionHelp, completion, controller, editSheet]);
  const toggleFormulaHelp = useCallback(() => setFormulaHelp(shown => { keepFormulaHelp(win, !shown); return !shown; }), [win]);
  useEffect(() => { setPick(0); }, [completion?.prefix, completion?.start]);
  const acceptName = useCallback((name: string) => {
    const current = controller.edit;
    if (!current || !completion) return;
    const accepted = acceptCompletion(current.text, completion, name);
    controller.setEditText(accepted.text, accepted.caret);
    keepFocus();
  }, [controller, completion, keepFocus]);

  // ---------- clipboard through the menus ----------
  const say = useCallback((text: string) => onNotice?.(text), [onNotice]);
  const copyByMenu = (cut: boolean) => {
    fieldRef.current?.focus({ preventScroll: true });
    // The same copy handler as the keyboard: the browser asks the focused field for the clipboard's content.
    const done = win.document.execCommand(cut ? 'cut' : 'copy');
    if (!done) controller.notice(`Copying from the menu is not allowed here. Use ${mod}${cut ? 'X' : 'C'}.`);
  };
  /** The clipboard as the grid's own paste event gives it: text, HTML, and the cells of another app's table. */
  const readClipboard = async () => {
    const clipboard = win.navigator.clipboard;
    let text = '', html = '';
    if (clipboard.read) {
      for (const item of await clipboard.read()) {
        if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
        if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
      }
    } else text = await clipboard.readText();
    const Parser = (win as Window & typeof globalThis).DOMParser;
    const cells = html && !html.includes('data-source="gods-eye-sheet"') ? htmlTableCells(html, source => new Parser().parseFromString(source, 'text/html')) : null;
    return { text, html, cells: cells ?? undefined };
  };
  const notAllowed = (again: boolean) => controller.notice(`The app was not allowed to read the clipboard. Press ${mod}V to paste${again ? ', then choose this paste again after allowing it' : ''}.`);
  /** A paste chosen from a menu or a key the browser does not paste for: values only, formats only, links, the rest. */
  const pasteByMenu = async (options: PasteOptions | 'links') => {
    try {
      const payload = await readClipboard();
      if (options === 'links') controller.pasteLinks(payload); else controller.paste(payload, options);
    } catch {
      notAllowed(options === 'links' || options.what !== 'all');
    }
    keepFocus();
  };
  const openPasteSpecial = async () => {
    try {
      const payload = await readClipboard();
      const shape = controller.clipboardShape(payload);
      if (!shape) { controller.notice('The clipboard is empty: copy cells first, then paste special.'); keepFocus(); return; }
      if (shape.kind === 'cut') { controller.notice('Paste special works on a copy: a cut moves its cells as they are. Copy the cells, then paste special.'); keepFocus(); return; }
      setPasteDialog({ shape: { kind: shape.kind, rows: shape.rows, columns: shape.columns }, payload });
    } catch {
      notAllowed(true);
      keepFocus();
    }
  };

  // ---------- files ----------
  const download = async (format: 'xlsx' | 'ods' | 'csv') => {
    setBusy(`Preparing the ${format === 'xlsx' ? 'Excel' : format === 'ods' ? 'OpenDocument' : 'CSV'} file…`);
    try {
      const sheetIndex = session.doc.sheets.findIndex(sheet => sheet.id === controller.sheetId);
      const saved = await saveSheetFileBytes(session.doc, format, { sheet: sheetIndex });
      const url = URL.createObjectURL(saved.blob);
      const link = win.document.createElement('a');
      link.href = url; link.download = saved.name; link.rel = 'noopener';
      win.document.body.appendChild(link); link.click(); link.remove();
      win.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const lost = saved.fidelity.filter(note => note.status !== 'kept');
      say(`Saved ${saved.name}.${lost.length ? ` Not kept in this format: ${lost.map(note => note.detail).join(' ')}` : ''}${format === 'csv' && session.doc.sheets.length > 1 ? ' A CSV file holds one sheet: this one.' : ''}`);
    } catch (problem) {
      say(`The file could not be made: ${(problem as Error).message}`);
    } finally { setBusy(null); }
  };
  const original = useOriginalFile({
    kind: 'sheet', docId: session.doc.id, source: session.doc.source, version: () => session.changeCount,
    document: () => session.doc,
    replace: (next, label) => {
      session.apply(replaceDocument(session.doc, next as SheetDocument, label));
      if (!session.doc.sheets.some(sheet => sheet.id === controller.sheetId) && session.doc.sheets[0]) controller.showSheet(session.doc.sheets[0].id);
    },
  });
  const placeNow = controller.selection.active;
  const together = useTogether({
    on: { kind: 'sheet', session }, docId: session.doc.id, root: rootRef,
    place: session.shared ? { text: `${columnName(placeNow.column)}${placeNow.row + 1} in ${controller.sheet.name}`, at: session.shared.nameCell(controller.sheetId, placeNow.row, placeNow.column) } : null,
    go: at => { const cell = session.shared?.placeCell(at); if (cell) { controller.showSheet(cell.sheet); controller.select(cell); } },
  });
  // Marked cells and the cell being written keep to their own rows while others put rows in.
  useEffect(() => { const keep = () => session.shared?.keepCells(controller) ?? (() => undefined); session.keepers.add(keep); return () => { session.keepers.delete(keep); }; }, [session, controller]);
  const saveOriginal = original.save;
  const saveToMemory = useCallback(async () => {
    const file = hasGraphWorksheet(session.doc) ? Promise.resolve() : saveOriginal();
    await session.keepDraftNow();
    const result = await session.checkpoint();
    if (!result && session.save.phase === 'new') say('This sheet is empty: there is nothing to save yet.');
    await file;
  }, [session, say, saveOriginal]);

  // ---------- keys (grid and formula bar) ----------
  const nextSheet = useCallback((step: 1 | -1) => {
    const shown = session.doc.sheets.filter(sheet => !sheet.state);
    const at = shown.findIndex(sheet => sheet.id === controller.sheetId);
    const next = shown[(at + step + shown.length) % shown.length];
    if (next) controller.showSheet(next.id);
  }, [session, controller]);
  /** Opens the menu at a point of the screen, or under the active cell. */
  const openContext = useCallback((kind: ContextKind, client?: { x: number; y: number }) => {
    const root = rootRef.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const cell = fieldRef.current?.getBoundingClientRect();
    const point = client ?? (cell ? { x: cell.left + 4, y: cell.bottom + 2 } : { x: box.left + 60, y: box.top + 120 });
    setMenu(null);
    setContext({ kind, x: point.x - box.left, y: point.y - box.top });
  }, []);
  /** A column's filter menu, under its button (client coordinates), or under the active cell. */
  const openFilterMenu = useCallback((column: number, client?: { clientX: number; clientY: number }, table?: string) => {
    const root = rootRef.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const cell = fieldRef.current?.getBoundingClientRect();
    const point = client ?? (cell ? { clientX: cell.right, clientY: cell.bottom + 2 } : { clientX: box.left + 320, clientY: box.top + 120 });
    setMenu(null); setContext(null);
    setFilterMenu({ column, x: point.clientX - box.left, y: point.clientY - box.top, ...(table ? { table } : {}) });
  }, []);
  // Find opens over the grid's top right; a selection of several cells is searched by itself (as in Excel).
  const openFind = useCallback((replace: boolean) => {
    setMenu(null); setContext(null); setFilterMenu(null);
    if (controller.edit) controller.cancelEdit();
    setFindSettings(previous => ({ ...previous, within: controller.selectionIsArea ? 'selection' : previous.within === 'selection' ? 'sheet' : previous.within }));
    setFormatOpen(null);
    setAiOpen(false); setAiPreview(null);
    setFindOpen(previous => ({ replace: replace || Boolean(previous?.replace), token: (previous?.token ?? 0) + 1 }));
  }, [controller]);
  // Conditional formatting, Find and AI Assist take the same place, so one closes the others.
  const openFormatRules = useCallback(() => {
    setMenu(null); setContext(null); setFilterMenu(null);
    if (controller.edit) controller.cancelEdit();
    setFindOpen(null);
    setAiOpen(false); setAiPreview(null);
    setFormatOpen(previous => (previous ?? 0) + 1);
  }, [controller]);
  // Insert > Table offers the selection or the data around the active cell (a refusal is said in the sheet's message).
  const openMakeTable = useCallback(() => {
    setMenu(null); setContext(null); setFilterMenu(null);
    const target = controller.tableTarget();
    if (target) setTableRequest({ kind: 'make', ...target });
  }, [controller]);
  const findAgainRef = useRef<(backwards: boolean) => boolean>(() => false);
  findAgainRef.current = (backwards: boolean) => {
    if (findOpen) return find.step(backwards);
    if (!findSettings.text) { openFind(false); return true; }
    // With the panel closed, the last search runs again from the selected cell.
    const found = controller.find(findSettings, findSettings.within === 'selection' ? 'sheet' : findSettings.within);
    if ('problem' in found || !found.hits.length) { say(`“${findSettings.text}” is not found.`); return true; }
    const here = { sheetId: controller.sheetId, ...controller.selection.active };
    controller.goToHit(found.hits[nextHit(found.hits, session.doc.sheets.map(sheet => sheet.id), here, backwards)]);
    return true;
  };
  const findAgain = useCallback((backwards: boolean) => findAgainRef.current(backwards), []);
  const onKey = useCallback((event: KeyLike, page: number) => {
    const primary = mac ? event.metaKey : event.ctrlKey;
    if (primary && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') { void saveToMemory(); return true; }
    // While copying formatting: Enter gives the selection the look, Esc stops (as in the desktop suite).
    if (controller.painter && !controller.edit && !primary && !event.altKey) {
      if (event.key === 'Escape') { controller.stopPainter(); return true; }
      if (event.key === 'Enter') { controller.paintFormats(); return true; }
    }
    const handled = sheetKey(controller, event, {
      page, mac, completion, pick, setPick,
      dismissCompletion: () => setDismissedFor(controller.edit?.text ?? null),
      pasteValues: () => void pasteByMenu({ what: 'values' }),
      pasteFormats: () => void pasteByMenu({ what: 'formats' }),
      openPasteSpecial: () => void openPasteSpecial(),
      nextSheet,
      openMenu: kind => openContext(kind),
      openFilter: (column, table) => openFilterMenu(column, undefined, table),
      openFind,
      findAgain,
      toggleFormulaHelp,
      makeTable: openMakeTable,
      openNote: () => gridApi.current?.openNote(),
      openList: () => gridApi.current?.openList() ?? false,
    });
    if (handled && !controller.edit) win.requestAnimationFrame(() => { if (!controller.edit && win.document.activeElement === barRef.current) fieldRef.current?.focus({ preventScroll: true }); });
    return handled;
    // pasteByMenu reads only stable values.
  }, [controller, completion, pick, mac, nextSheet, saveToMemory, win, openContext, openFilterMenu, openFind, findAgain, toggleFormulaHelp, openMakeTable]);

  // The marks on the grid: the matches of the open search on the sheet shown.
  const findResult = find.result;
  const marks = useMemo(() => {
    if (!findOpen || !findResult || 'problem' in findResult) return null;
    return { sheetId: controller.sheetId, cells: findResult.hits.filter(hit => hit.sheetId === controller.sheetId) };
  }, [findOpen, findResult, controller.sheetId]);
  // Proposed AI Assist changes rendered directly on the active sheet grid in muted cyan.
  const proposedGrid = useMemo(() => {
    if (!aiPreview) return null;
    const activeSheetName = controller.sheet.name;
    const cells: Array<{ row: number; column: number; text: string }> = [];
    const areas: Area[] = [];
    let minR = Infinity;
    let maxR = -Infinity;
    let minC = Infinity;
    let maxC = -Infinity;
    const chosen = aiPreview.proposal.items.filter(item => aiPreview.selectedIds.has(item.id));
    // A proposed formula shows what it would compute, as the cell will after Apply.
    const hasFormula = chosen.some(item => item.operation.tool === 'set_cells' && Object.values(item.operation.cells).some(spec => spec.f !== undefined));
    const workbook = hasFormula ? sheetDocumentWorkbook(simulateSheetOperations(session.doc, chosen.map(item => item.operation))) : null;
    for (const item of chosen) {
      const op = item.operation;
      if (op.tool === 'set_cells' && (op.sheet === activeSheetName || !op.sheet)) {
        for (const [address, spec] of Object.entries(op.cells)) {
          const at = parseAddress(address);
          if (!at) continue;
          const text = spec.f !== undefined
            ? (workbook ? formatValue(workbook.get(activeSheetName, at.row, at.column).value, 'General').text : `=${spec.f}`)
            : spec.v === null || spec.v === undefined ? '' : String(spec.v);
          cells.push({ row: at.row, column: at.column, text });
          if (at.row < minR) minR = at.row;
          if (at.row > maxR) maxR = at.row;
          if (at.column < minC) minC = at.column;
          if (at.column > maxC) maxC = at.column;
        }
      } else if (op.tool === 'insert_live_table' && (op.sheet === activeSheetName || !op.sheet)) {
        const start = parseAddress(op.startCell || 'A1') ?? { row: 0, column: 0 };
        op.headers.forEach((h, c) => cells.push({ row: start.row, column: start.column + c, text: h }));
        op.rows.forEach((r, ri) => r.forEach((val, c) => {
          if (val !== null && val !== undefined) cells.push({ row: start.row + 1 + ri, column: start.column + c, text: String(val) });
        }));
        areas.push({
          top: start.row,
          left: start.column,
          bottom: start.row + op.rows.length,
          right: start.column + Math.max(0, op.headers.length - 1),
        });
      }
    }
    if (Number.isFinite(minR)) areas.push({ top: minR, left: minC, bottom: maxR, right: maxC });
    if (cells.length === 0 && areas.length === 0) return null;
    return { sheetId: controller.sheetId, cells, areas };
  }, [aiPreview, controller.sheetId, controller.sheet.name, session.doc]);
  // Formula auditing trace (precedents or dependents) computed live against the current document.
  const traceResult = useMemo(() => {
    if (!traceState) return null;
    if (!session.doc.sheets.some(sheet => sheet.id === traceState.sheetId)) return null;
    return traceState.mode === 'precedents'
      ? tracePrecedents(session.doc, traceState.sheetId, traceState.row, traceState.column, traceState.depth)
      : traceDependents(session.doc, traceState.sheetId, traceState.row, traceState.column, traceState.depth);
  }, [traceState, session.doc, session.version]);
  const gridTrace = useMemo(() => (
    traceResult ? { sheetId: traceResult.origin.sheetId, mode: traceResult.mode, circular: traceResult.circular, links: traceResult.links } : null
  ), [traceResult]);
  const startTrace = useCallback((mode: 'precedents' | 'dependents') => {
    const activeCellPos = controller.selection.active;
    const sheetId = controller.sheetId;
    setTraceState(previous => {
      if (previous && previous.mode === mode && previous.sheetId === sheetId && previous.row === activeCellPos.row && previous.column === activeCellPos.column) {
        return { ...previous, depth: Math.min(10, previous.depth + 1) };
      }
      return { mode, sheetId, row: activeCellPos.row, column: activeCellPos.column, depth: 1 };
    });
  }, [controller]);
  const compareWithFile = useCallback(async (file: File) => {
    setBusy(`Comparing ${file.name}…`);
    try {
      const opened = await openSheetFileBytes(file, `compare-${Date.now().toString(36)}`, new AbortController().signal);
      const sameOrigin = opened.doc.source?.documentId === session.doc.id;
      setCompareDialog({
        incomingDoc: opened.doc,
        sourceLabel: file.name,
        matchNote: sameOrigin
          ? 'This file carries this sheet’s document ID. Choose which edits from the returning file to accept.'
          : 'Compare every added, changed or removed cell and choose which edits to accept into this sheet.',
      });
    } catch (problem) {
      say(`Could not compare ${file.name}: ${problem instanceof Error ? problem.message : String(problem)}`);
    } finally {
      setBusy(null);
    }
  }, [session.doc.id, say]);
  const closeFind = useCallback(() => { setFindOpen(null); keepFocus(); }, [keepFocus]);
  // The panel sits just inside the grid's top edge (which moves when the formula bar grows), under the column letters.
  useLayoutEffect(() => {
    if (!findOpen && formatOpen === null && !aiOpen) return;
    const grid = rootRef.current?.querySelector<HTMLElement>('.ge-sheet-grid');
    // Below the column letters, so the columns stay readable.
    const top = grid ? grid.offsetTop + headerHeight(controller.zoom / 100) + 6 : findTop;
    if (top !== findTop) setFindTop(top);
    const bottom = grid ? grid.offsetTop + grid.offsetHeight : undefined;
    if (bottom !== gridBottom) setGridBottom(bottom);
    const below = grid?.offsetParent ? grid.offsetParent.clientHeight - grid.offsetTop - grid.offsetHeight : undefined;
    if (below !== gridBelow) setGridBelow(below);
  });

  // ---------- formula bar ----------
  const activeCell = controller.activeCell();
  const barText = edit ? edit.text : editText(activeCell, controller.activeStyle);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar || !edit || edit.source !== 'bar' || bar.ownerDocument.activeElement !== bar) return;
    if (bar.selectionStart === bar.selectionEnd && bar.selectionEnd !== edit.caret) bar.setSelectionRange(edit.caret, edit.caret);
  });
  // The bar grows with its text, up to a few lines.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    bar.style.height = '0px';
    bar.style.height = `${Math.min(120, Math.max(26, bar.scrollHeight))}px`;
  }, [barText]);

  // ---------- commands ----------
  const style = controller.activeStyle;
  const formatCode = style.numFmt;
  const knownFormat = NUMBER_FORMATS.find(format => format.code === formatCode);
  const merged = controller.selection.ranges.some(area => session.geometry(controller.sheetId).merges.some(merge => merge.top >= area.top && merge.bottom <= area.bottom && merge.left >= area.left && merge.right <= area.right));
  const toggleMerge = () => {
    const result = controller.toggleMerge(false);
    if (result?.needsConfirm && win.confirm(`Merging keeps only the upper-left value. ${result.needsConfirm} other ${result.needsConfirm === 1 ? 'cell loses its value' : 'cells lose their values'}. You can undo this.`)) controller.toggleMerge(true);
    keepFocus();
  };
  const run = (action: () => void) => () => { action(); keepFocus(); };
  // ---------- zoom: the status bar's control and the View menu ----------
  // No key of its own: ⌘⌥= and ⌘⌥− (Ctrl+Alt elsewhere) insert and delete, as in Google Sheets, and ⌘+ / ⌘− zoom the
  // window. Ctrl+scroll and a pinch zoom the sheet.
  const zoomChoices = (): MenuItem[] => [
    ...ZOOM_CHOICES.map(percent => ({ label: `${percent}%`, checked: controller.zoom === percent, radio: true as const, onSelect: () => controller.setZoom(percent) })),
    { kind: 'separator' as const },
    { label: 'Zoom to selection', onSelect: () => gridApi.current?.zoomToSelection() },
  ];
  const closeFilterMenu = useCallback((focusGrid: boolean) => { setFilterMenu(null); if (focusGrid) keepFocus(); }, [keepFocus]);
  const sheets = session.doc.sheets;
  const addTab = () => {
    const id = newSheetId();
    const patch = addSheet(session.doc, id);
    session.apply(patch);
    controller.showSheet(id);
    keepFocus();
  };
  const deleteTab = (sheetId: string) => {
    const sheet = sheets.find(item => item.id === sheetId);
    if (!sheet) return;
    if (sheets.filter(item => !item.state).length <= 1) { say('A workbook keeps at least one sheet.'); return; }
    if (Object.keys(sheet.cells).length && !win.confirm(`Delete the sheet “${sheet.name}”? Formulas that use it show #REF!. You can undo this.`)) return;
    session.apply(removeSheet(session.doc, sheetId));
    controller.showSheet(controller.sheetId);
    keepFocus();
  };
  const commitRename = () => {
    if (!renaming) return;
    const text = renaming.text.trim();
    if (renaming.kind === 'sheet') {
      const problem = sheetNameProblem(session.doc, text, renaming.id);
      if (problem) { setRenaming({ ...renaming, problem }); return; }
      session.apply(renameSheet(session.doc, renaming.id, text));
    } else {
      if (!text) { setRenaming({ ...renaming, problem: 'A sheet needs a title.' }); return; }
      session.apply(setTitle(session.doc, text));
    }
    setRenaming(null);
    keepFocus();
  };

  // ---------- sort and filter ----------
  const WIDENED_NOTE = 'The cells next to your selection hold data, so the whole table is sorted and its rows stay together. To sort only your selection, change the cells below.';
  /** Sort A to Z (or Z to A) by the active cell's column. When the selection is part of a wider table, the Sort range
   * window opens instead, showing the whole table that will be sorted. */
  const quickSort = (descending: boolean) => {
    const target = controller.sortTarget();
    if (!target) return;
    const keys = [{ column: controller.selection.active.column, descending }];
    if (target.widened) setSortRequest({ area: target.area, header: target.header, keys, note: WIDENED_NOTE });
    else controller.sortWith(target.area, keys, target.header);
  };
  const openSortRange = () => {
    const target = controller.sortTarget();
    if (target) setSortRequest({ area: target.area, header: target.header, keys: [{ column: controller.selection.active.column }], note: target.widened ? WIDENED_NOTE : undefined });
  };
  const openDuplicates = () => {
    const target = controller.sortTarget();
    if (target) setDuplicatesRequest({ area: target.area, header: target.header, note: target.widened ? 'The cells next to your selection hold data, so the whole table is checked and its rows stay together. To check only your selection, change the cells below.' : undefined });
  };
  const openSplit = () => { const area = controller.splitTarget(); if (area) setSplitArea(area); };
  const cleanupMenu = (): MenuItem => ({ kind: 'submenu', label: 'Data cleanup', items: [
    { label: 'Remove duplicates…', onSelect: openDuplicates },
    { label: 'Split text to columns…', onSelect: openSplit },
    { label: 'Trim spaces', hint: 'At the ends of the text, and runs of spaces made one', onSelect: () => controller.trimSpaces() },
  ] });
  const activeColumn = controller.selection.active.column;
  // The filter the menus act on: the active cell's table's buttons, else the sheet's filter.
  const filterHere = controller.filterHere;
  const hereView = filterHere.view;
  const inFilterColumns = Boolean(hereView && activeColumn >= hereView.area.left && activeColumn <= hereView.area.right);
  // The table holding the active cell: its own menu, in the Data menu and the cell menu.
  const tableHere = controller.tableHere;
  const filterToggleLabel = filterHere.table ? (hereView ? 'Hide filter buttons' : 'Show filter buttons') : hereView ? 'Remove filter' : 'Create a filter';
  const sortFilterItems = (): MenuItem[] => [
    { label: `Sort A to Z by column ${columnName(activeColumn)}`, onSelect: () => quickSort(false) },
    { label: `Sort Z to A by column ${columnName(activeColumn)}`, onSelect: () => quickSort(true) },
    { kind: 'separator' },
    { label: 'Filter by this cell’s value', onSelect: () => controller.filterByActiveValue() },
    { label: filterToggleLabel, shortcut: mac ? '⇧⌘L' : 'Ctrl+Shift+L', disabled: Boolean(tableHere && !tableHere.table.header), onSelect: () => controller.toggleFilter() },
  ];
  // The rows a filter hides: the active cell's filter, else the first filter on the sheet that hides any.
  const filterStatus = controller.filterStatus;
  // The live dataset of the table holding the active cell, in the status line (the last send's problem first).
  const liveHere = (() => {
    const link = tableHere ? session.live.linkFor(tableHere.table) : undefined;
    if (!tableHere || !link) return null;
    const note = session.live.notes.get(link.table);
    const problem = note && (note.kind === 'failed' || note.kind === 'not-sent') ? note.text : null;
    const status = liveStatus(link);
    return { table: tableHere.table.name, name: link.dataset.name, tone: problem ? 'problem' : status.tone, text: problem ?? status.text };
  })();
  const filterColumnLabel = () => {
    const name = tableHere && hereView ? tableHere.table.columns[activeColumn - tableHere.area.left] : undefined;
    return name ? `Filter ${name}…` : `Filter column ${columnName(activeColumn)}…`;
  };
  const openLive = (table: string, then?: UseDestination) => { setMenu(null); setContext(null); setFilterMenu(null); setLiveFor({ table, ...(then ? { then } : {}) }); };
  const openReport = (table: string) => { setMenu(null); setContext(null); setFilterMenu(null); setReportFor(table); };
  const openMeanings = (table: string) => { setMenu(null); setContext(null); setFilterMenu(null); setMeaningsFor(table); };
  /** The live dataset line of Use in and of Data > Table: what it does here, and where it stands or what it needs. */
  const liveItem = (inTableMenu: boolean): MenuItem => {
    const links = session.live.state;
    if (!tableHere) return { label: 'Live dataset…', hint: 'Needs a table: its rows become the dataset. Choose this to make one from the selected cells.', onSelect: openMakeTable };
    const { table } = tableHere;
    if (links.phase === 'failed') return { label: 'Live dataset: try again', hint: links.problem, onSelect: () => void session.live.load().catch(() => undefined) };
    if (links.phase !== 'ready') return { label: 'Live dataset…', hint: 'Reading which tables are live datasets…', disabled: true, onSelect: () => undefined };
    const link = session.live.linkFor(table);
    if (link) return { label: inTableMenu ? 'Live dataset…' : `Live dataset: ${link.dataset.name}`, hint: liveStatus(link).text, onSelect: () => openLive(table.name) };
    return { label: inTableMenu ? 'Live dataset…' : `Live dataset from ${table.name}…`, hint: 'Each save of the sheet sends the table’s rows as a new version.', onSelect: () => openLive(table.name) };
  };
  /** Use in's feature lines (plan section 12, item 3): each says what it does or what it needs; one that needs something
   * opens what fixes it, and a table that is not a live dataset yet becomes one first. */
  const featureItems = (): MenuItem[] => {
    if (!onUseDataset) return [];
    const separator: MenuItem = { kind: 'separator' };
    // What all the lines need first is said once, above them, not on each line.
    if (!tableHere) return [separator, { kind: 'group', label: 'Each needs a table first: choose one to make it' }, ...['World Map…', 'Neural Map…', ...(reports ? ['Report…'] : []), 'Alert…', 'Ask…'].map((label): MenuItem => ({ label, onSelect: openMakeTable }))];
    const { table } = tableHere;
    const links = session.live.state;
    if (links.phase !== 'ready') return [];
    const link = session.live.linkFor(table);
    // Report needs the host's reports; a host without them shows the other lines.
    const lines = tableUseLines(controller.tableMeanings(table.name), link).filter(line => line.to !== 'report' || reports);
    return [separator, ...(link ? [] : [{ kind: 'group', label: 'Each makes the table a live dataset first' } as const]), ...lines.map((line): MenuItem => {
      const select = () => {
        if (line.ready) {
          if (!link) openLive(table.name, line.to);
          else if (line.to === 'report') openReport(table.name);
          else { setMenu(null); onUseDataset(datasetUseRequest(line.to, link)); }
        } else if (line.fix === 'meanings') openMeanings(table.name);
        else if (line.fix === 'places') { if (link) { setMenu(null); onUseDataset({ to: 'analytics', datasetId: link.dataset.id, tab: 'columns' }); } else openLive(table.name, line.to); }
      };
      return { label: line.label, hint: line.hint, needs: !line.ready, disabled: !line.ready && !line.fix, onSelect: select };
    })];
  };
  const tableMenu = (): MenuItem[] => {
    if (!tableHere) return [{ label: 'Make a table…', shortcut: `${mod}T`, onSelect: openMakeTable }];
    const { table } = tableHere;
    return [{ kind: 'submenu', label: `Table ${table.name}`, items: [
      { label: 'Rename…', onSelect: () => setTableRequest({ kind: 'rename', name: table.name }) },
      { label: 'Totals row', checked: Boolean(table.totals), onSelect: () => controller.setTotalsRow(!table.totals) },
      { label: 'Filter buttons', checked: table.header && table.buttons !== false, disabled: !table.header, onSelect: () => controller.toggleFilter() },
      { label: 'Column meanings…', onSelect: () => openMeanings(table.name) },
      liveItem(true),
      ...(session.live.linkFor(table) ? [{
        label: 'Write back to dataset now',
        hint: 'Send edited rows immediately as a new operator revision',
        onSelect: () => {
          void session.live.sendNow(table).then(note => {
            if (note) say(note.text);
          }).catch(problem => {
            say(`Writeback failed: ${problem instanceof Error ? problem.message : String(problem)}`);
          });
        },
      }] : []),
      { kind: 'separator' },
      { label: 'Convert to plain cells', onSelect: () => controller.convertTableToRange() },
    ] }];
  };

  // ---------- rows, columns and cells ----------
  const counted = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const lineCount = (axis: 'rows' | 'columns') => { const [from, to] = controller.lineSpan(axis); return to - from + 1; };
  const rowsText = () => counted(lineCount('rows'), 'row', 'rows');
  const columnsText = () => counted(lineCount('columns'), 'column', 'columns');
  const several = () => controller.selection.ranges.length > 1;
  const hideItems = (axis: 'rows' | 'columns'): MenuItem[] => {
    const hidden = controller.hiddenNear(axis).length;
    const name = axis === 'rows' ? 'row' : 'column';
    // Show appears only when there is something to show (no disabled placeholder).
    return [
      { label: several() ? `Hide ${axis}` : `Hide ${axis === 'rows' ? rowsText() : columnsText()}`, onSelect: () => controller.hideLines(axis) },
      ...(hidden ? [{ label: `Show ${counted(hidden, `hidden ${name}`, `hidden ${name}s`)}`, onSelect: () => controller.showLines(axis) }] : []),
    ];
  };
  const clipboardItems = (): MenuItem[] => [
    { label: 'Cut', shortcut: `${mod}X`, onSelect: () => copyByMenu(true) },
    { label: 'Copy', shortcut: `${mod}C`, onSelect: () => copyByMenu(false) },
    { label: 'Paste', shortcut: `${mod}V`, onSelect: () => void pasteByMenu({ what: 'all' }) },
    { kind: 'submenu' as const, label: 'Paste special', items: [
      { label: 'Values only', shortcut: mac ? '⇧⌘V' : 'Ctrl+Shift+V', onSelect: () => void pasteByMenu({ what: 'values' }) },
      { label: 'Formats only', shortcut: mac ? '⌥⌘V' : undefined, onSelect: () => void pasteByMenu({ what: 'formats' }) },
      { label: 'Formulas only', onSelect: () => void pasteByMenu({ what: 'formulas' }) },
      { label: 'Values and number formats', onSelect: () => void pasteByMenu({ what: 'valuesAndNumbers' }) },
      { label: 'Transposed', onSelect: () => void pasteByMenu({ what: 'all', transpose: true }) },
      { label: 'Column widths only', onSelect: () => void pasteByMenu({ what: 'columnWidths' }) },
      { label: 'Notes only', onSelect: () => void pasteByMenu({ what: 'notes' }) },
      { label: 'All except borders', onSelect: () => void pasteByMenu({ what: 'allButBorders' }) },
      { kind: 'separator' as const },
      { label: 'Paste link', onSelect: () => void pasteByMenu('links') },
      { label: 'Paste special…', shortcut: mac ? '⌃⌘V' : 'Ctrl+Alt+V', onSelect: () => void openPasteSpecial() },
    ] },
  ];
  const clearItem: MenuItem = { label: 'Clear contents', shortcut: mac ? '⌫' : 'Delete', onSelect: () => controller.clear('contents') };
  // Notes (C1d-3b): write or edit the active cell's note; delete the notes in the selection.
  const noteKey = mac ? '⇧F2' : 'Shift+F2';
  const openNote = () => gridApi.current?.openNote();
  const noteItems = (): MenuItem[] => {
    const active = controller.selection.active;
    const noted = controller.selectedNotes;
    return [
      { label: controller.noteAt(active.row, active.column) ? 'Edit note' : 'Insert note', shortcut: noteKey, onSelect: openNote },
      ...(noted ? [{ label: noted === 1 ? 'Delete note' : `Delete ${noted.toLocaleString('en-US')} notes`, onSelect: () => controller.deleteNotes() }] : []),
    ];
  };
  /** The hidden sheets, each shown again by a click (Google Sheets' View > Hidden sheets; Excel's Unhide). */
  const hiddenSheetsItem = (): MenuItem => {
    const hidden = controller.hiddenSheets;
    return {
      kind: 'submenu', label: hidden.length ? `Hidden sheets (${hidden.length})` : 'Hidden sheets', disabled: !hidden.length,
      items: hidden.map(sheet => ({ label: sheet.name, onSelect: () => controller.setSheetHidden(sheet.id, false) })),
    };
  };
  const sheetItems = (): MenuItem[] => {
    const sheet = controller.sheet;
    const lastShown = sheets.filter(item => !item.state).length <= 1;
    return [
      { label: 'Rename…', onSelect: () => setRenaming({ kind: 'sheet', id: sheet.id, text: sheet.name }) },
      { label: 'Duplicate', onSelect: () => { controller.duplicateSheet(sheet.id); } },
      { kind: 'separator' },
      { label: 'Move left', disabled: !controller.canMoveSheet(sheet.id, -1), onSelect: () => controller.moveSheetBy(sheet.id, -1) },
      { label: 'Move right', disabled: !controller.canMoveSheet(sheet.id, 1), onSelect: () => controller.moveSheetBy(sheet.id, 1) },
      { kind: 'submenu', label: 'Tab colour', items: [{ kind: 'swatches', label: `Tab colour for ${sheet.name}`, current: sheet.tabColor, onPick: color => controller.setTabColor(sheet.id, color) }] },
      { kind: 'separator' },
      { label: 'Hide', disabled: lastShown, onSelect: () => controller.setSheetHidden(sheet.id, true) },
      hiddenSheetsItem(),
      { kind: 'separator' },
      { label: 'Delete', disabled: lastShown, onSelect: () => deleteTab(sheet.id) },
    ];
  };
  /** Opens a tab's menu above it (its arrow, Shift+F10 or the menu key). */
  const openSheetMenu = (sheetId: string, from: HTMLElement) => {
    controller.showSheet(sheetId);
    const box = from.getBoundingClientRect();
    openContext('sheet', { x: box.left, y: box.top - 4 });
  };
  /** Drops a dragged tab before or after another. */
  const dropTab = () => {
    const drag = tabDrag;
    setTabDrag(null);
    if (!drag?.over) return;
    const from = sheets.findIndex(item => item.id === drag.id);
    const target = sheets.findIndex(item => item.id === drag.over!.id);
    if (from < 0 || target < 0) return;
    let to = drag.over.side === 'before' ? target : target + 1;
    if (from < to) to -= 1;
    controller.moveSheet(drag.id, to);
  };
  /** The arrow keys, Home and End move between the shown tabs (each shows its sheet, as in both suites). */
  const tabKey = (event: React.KeyboardEvent<HTMLButtonElement>, sheetId: string) => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); openSheetMenu(sheetId, event.currentTarget); return; }
    const shownTabs = sheets.filter(item => !item.state);
    const at = shownTabs.findIndex(item => item.id === sheetId);
    const to = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? shownTabs.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    const next = shownTabs[(to + shownTabs.length) % shownTabs.length];
    if (!next || next.id === sheetId) return;
    focusTab.current = true;
    controller.showSheet(next.id);
  };
  const contextItems = (kind: ContextKind): MenuItem[] => {
    if (kind === 'sheet') return sheetItems();
    if (kind === 'insert') return [
      { label: 'Insert cells, shifting right', onSelect: () => controller.insertCells('right') },
      { label: 'Insert cells, shifting down', onSelect: () => controller.insertCells('down') },
      { label: `Insert ${rowsText()} above`, onSelect: () => controller.insertLines('rows', 'before') },
      { label: `Insert ${columnsText()} left`, onSelect: () => controller.insertLines('columns', 'before') },
    ];
    if (kind === 'delete') return [
      { label: 'Delete cells, shifting left', onSelect: () => controller.deleteCells('left') },
      { label: 'Delete cells, shifting up', onSelect: () => controller.deleteCells('up') },
      { label: `Delete ${rowsText()}`, onSelect: () => controller.deleteLines('rows') },
      { label: `Delete ${columnsText()}`, onSelect: () => controller.deleteLines('columns') },
    ];
    if (kind === 'rows') return [
      ...clipboardItems(),
      { kind: 'separator' },
      { label: `Insert ${rowsText()} above`, onSelect: () => controller.insertLines('rows', 'before') },
      { label: `Insert ${rowsText()} below`, onSelect: () => controller.insertLines('rows', 'after') },
      { label: `Delete ${rowsText()}`, onSelect: () => controller.deleteLines('rows') },
      clearItem,
      { kind: 'separator' },
      ...hideItems('rows'),
    ];
    if (kind === 'columns') return [
      ...clipboardItems(),
      { kind: 'separator' },
      { label: `Sort the table A to Z by column ${columnName(activeColumn)}`, onSelect: () => quickSort(false) },
      { label: `Sort the table Z to A by column ${columnName(activeColumn)}`, onSelect: () => quickSort(true) },
      { kind: 'separator' },
      { label: `Insert ${columnsText()} left`, onSelect: () => controller.insertLines('columns', 'before') },
      { label: `Insert ${columnsText()} right`, onSelect: () => controller.insertLines('columns', 'after') },
      { label: `Delete ${columnsText()}`, onSelect: () => controller.deleteLines('columns') },
      clearItem,
      { kind: 'separator' },
      ...hideItems('columns'),
    ];
    return [
      ...clipboardItems(),
      { kind: 'separator' },
      { label: `Insert ${rowsText()} above`, onSelect: () => controller.insertLines('rows', 'before') },
      { label: `Insert ${columnsText()} left`, onSelect: () => controller.insertLines('columns', 'before') },
      { kind: 'submenu', label: 'Insert cells', items: [
        { label: 'Shifting right', onSelect: () => controller.insertCells('right') },
        { label: 'Shifting down', onSelect: () => controller.insertCells('down') },
      ] },
      { kind: 'separator' },
      { label: `Delete ${rowsText()}`, onSelect: () => controller.deleteLines('rows') },
      { label: `Delete ${columnsText()}`, onSelect: () => controller.deleteLines('columns') },
      { kind: 'submenu', label: 'Delete cells', items: [
        { label: 'Shifting left', onSelect: () => controller.deleteCells('left') },
        { label: 'Shifting up', onSelect: () => controller.deleteCells('up') },
      ] },
      { kind: 'separator' },
      { kind: 'submenu', label: 'Sort and filter', items: sortFilterItems() },
      ...tableMenu(),
      { kind: 'separator' },
      ...noteItems(),
      { label: 'Name these cells…', onSelect: () => setNamesOpen(true) },
      { label: 'Data validation…', onSelect: () => setRulesOpen({}) },
      { label: 'Conditional formatting…', onSelect: openFormatRules },
      { kind: 'submenu', label: 'Formula auditing', items: [
        { label: 'Trace precedents', hint: 'Show which cells this formula reads', onSelect: () => startTrace('precedents') },
        { label: 'Trace dependents', hint: 'Show which formulas read this cell', onSelect: () => startTrace('dependents') },
        ...(traceState ? [{ label: 'Remove trace arrows', onSelect: () => setTraceState(null) }] : []),
      ] },
      clearItem,
    ];
  };

  const menus: Record<string, () => MenuItem[]> = {
    file: () => [
      ...(onNewSheet ? [{ label: 'New sheet', onSelect: onNewSheet }] : []),
      ...(onOpenFile ? [{ label: 'Open a file…', onSelect: onOpenFile }] : []),
      { kind: 'separator' as const },
      { label: 'Save to Memory', shortcut: `${mod}S`, hint: original.saveHint, onSelect: () => void saveToMemory() },
      ...original.menuItems,
      ...(graphWorkbook?[]:together.menuItems),
      { label: 'Earlier versions…', hint: 'Browse saved Memory checkpoints and restore any version', onSelect: () => setVersionsOpen(true) },
      { label: 'Compare with a file…', hint: 'Review edits from a returning or external file and choose what to accept', onSelect: () => compareInputRef.current?.click() },
      { kind: 'submenu' as const, label: 'Download', items: [
        { label: 'Excel workbook (.xlsx)', onSelect: () => void download('xlsx') },
        { label: 'OpenDocument spreadsheet (.ods)', onSelect: () => void download('ods') },
        { label: 'CSV, this sheet only (.csv)', onSelect: () => void download('csv') },
      ] },
      { kind: 'separator' as const },
      { label: 'Rename…', onSelect: () => setRenaming({ kind: 'title', id: session.doc.id, text: session.doc.title }) },
    ],
    edit: () => [
      { label: session.undoLabel ? `Undo ${stepWords(session.undoLabel)}` : 'Undo', shortcut: `${mod}Z`, disabled: !session.canUndo, onSelect: () => controller.undo() },
      { label: session.redoLabel ? `Redo ${stepWords(session.redoLabel)}` : 'Redo', shortcut: mac ? '⇧⌘Z' : 'Ctrl+Y', disabled: !session.canRedo, onSelect: () => controller.redo() },
      { kind: 'separator' as const },
      ...clipboardItems(),
      { kind: 'separator' as const },
      { kind: 'submenu' as const, label: 'Fill', items: [
        { label: 'Down', shortcut: `${mod}D`, onSelect: () => controller.fill('down') },
        { label: 'Right', shortcut: `${mod}R`, onSelect: () => controller.fill('right') },
        { label: 'Up', onSelect: () => controller.fill('up') },
        { label: 'Left', onSelect: () => controller.fill('left') },
        { kind: 'separator' as const },
        { label: 'Series', onSelect: () => controller.fillSeries() },
      ] },
      { kind: 'submenu' as const, label: 'Clear', items: [
        { label: 'Contents', shortcut: mac ? '⌫' : 'Delete', onSelect: () => controller.clear('contents') },
        { label: 'Formatting', onSelect: () => controller.clear('formats') },
        { label: 'Contents and formatting', onSelect: () => controller.clear('all') },
        { label: 'Notes', disabled: !controller.selectedNotes, onSelect: () => controller.deleteNotes() },
      ] },
      { kind: 'submenu' as const, label: 'Delete', items: [
        { label: rowsText(), onSelect: () => controller.deleteLines('rows') },
        { label: columnsText(), onSelect: () => controller.deleteLines('columns') },
        { kind: 'separator' as const },
        { label: 'Cells, shifting up', onSelect: () => controller.deleteCells('up') },
        { label: 'Cells, shifting left', onSelect: () => controller.deleteCells('left') },
      ] },
      { label: 'Select all', shortcut: `${mod}A`, onSelect: () => controller.selectAll() },
      { kind: 'separator' as const },
      { label: 'Find…', shortcut: `${mod}F`, onSelect: () => openFind(false) },
      { label: 'Find and replace…', shortcut: mac ? '⇧⌘H' : 'Ctrl+H', onSelect: () => openFind(true) },
      { label: 'Go to a cell or name…', onSelect: () => { setNameText(''); win.requestAnimationFrame(() => nameRef.current?.focus()); } },
    ],
    insert: () => [
      { label: `${rowsText()} above`, onSelect: () => controller.insertLines('rows', 'before') },
      { label: `${rowsText()} below`, onSelect: () => controller.insertLines('rows', 'after') },
      { label: `${columnsText()} left`, onSelect: () => controller.insertLines('columns', 'before') },
      { label: `${columnsText()} right`, onSelect: () => controller.insertLines('columns', 'after') },
      { kind: 'submenu' as const, label: 'Cells', items: [
        { label: 'Shifting down', onSelect: () => controller.insertCells('down') },
        { label: 'Shifting right', onSelect: () => controller.insertCells('right') },
      ] },
      { kind: 'separator' as const },
      { label: 'Table…', shortcut: `${mod}T`, onSelect: openMakeTable },
      { label: (() => { const active = controller.selection.active; return controller.noteAt(active.row, active.column) ? 'Edit note' : 'Note'; })(), shortcut: noteKey, onSelect: openNote },
      { label: 'Dropdown', onSelect: () => setRulesOpen({ start: { kind: 'list', items: '' } }) },
      { kind: 'submenu' as const, label: 'Chart', items: [
        { label: 'Bar chart', onSelect: () => insertChart('bar') },
        { label: 'Line chart', onSelect: () => insertChart('line') },
      ] },
      { label: 'Sheet', onSelect: addTab },
      { label: 'Sum (AutoSum)', shortcut: mac ? '⇧⌘T' : 'Alt+=', onSelect: () => controller.autoSum() },
    ],
    format: () => [
      { kind: 'submenu' as const, label: 'Number', items: [
        ...NUMBER_FORMATS.map(format => ({ label: format.example ? `${format.label} · ${format.example}` : format.label, checked: format.code === formatCode, onSelect: () => controller.setNumberFormat(format.code, format.label) })),
        { kind: 'separator' as const },
        { label: 'More decimal places', onSelect: () => controller.changeDecimals(1) },
        { label: 'Fewer decimal places', onSelect: () => controller.changeDecimals(-1) },
        { kind: 'separator' as const },
        { label: 'Custom format…', checked: !knownFormat, onSelect: () => setFormatDialog(true) },
      ] },
      { kind: 'submenu' as const, label: 'Text', items: [
        { label: 'Bold', shortcut: `${mod}B`, checked: Boolean(style.font?.bold), onSelect: () => controller.toggleFont('bold') },
        { label: 'Italic', shortcut: `${mod}I`, checked: Boolean(style.font?.italic), onSelect: () => controller.toggleFont('italic') },
        { label: 'Underline', shortcut: `${mod}U`, checked: Boolean(style.font?.underline), onSelect: () => controller.toggleFont('underline') },
        { label: 'Strikethrough', shortcut: mac ? '⇧⌘X' : 'Ctrl+5', checked: Boolean(style.font?.strike), onSelect: () => controller.toggleFont('strike') },
        { kind: 'separator' as const },
        { label: 'Larger font size', shortcut: mac ? '⇧⌘.' : 'Ctrl+Shift+.', onSelect: () => controller.stepFontSize(1) },
        { label: 'Smaller font size', shortcut: mac ? '⇧⌘,' : 'Ctrl+Shift+,', onSelect: () => controller.stepFontSize(-1) },
      ] },
      { kind: 'submenu' as const, label: 'Align', items: [
        { label: 'Left', checked: style.align?.horizontal === 'left', onSelect: () => controller.setAlign('horizontal', style.align?.horizontal === 'left' ? undefined : 'left') },
        { label: 'Centre', checked: style.align?.horizontal === 'center', onSelect: () => controller.setAlign('horizontal', style.align?.horizontal === 'center' ? undefined : 'center') },
        { label: 'Right', checked: style.align?.horizontal === 'right', onSelect: () => controller.setAlign('horizontal', style.align?.horizontal === 'right' ? undefined : 'right') },
        { kind: 'separator' as const },
        { label: 'Top', checked: style.align?.vertical === 'top', onSelect: () => controller.setAlign('vertical', 'top') },
        { label: 'Middle', checked: style.align?.vertical === 'center', onSelect: () => controller.setAlign('vertical', 'center') },
        { label: 'Bottom', checked: !style.align?.vertical || style.align.vertical === 'bottom', onSelect: () => controller.setAlign('vertical', undefined) },
      ] },
      { label: 'Wrap text', checked: Boolean(style.align?.wrap), onSelect: () => controller.toggleWrap() },
      { label: merged ? 'Unmerge cells' : 'Merge cells', onSelect: toggleMerge },
      { kind: 'submenu' as const, label: 'Borders', items: BORDER_CHOICES.map(choice => ({ label: choice.label, onSelect: () => controller.setBorders(choice.kind, borderLine) })) },
      { kind: 'submenu' as const, label: 'Hide and show', items: [...hideItems('rows'), { kind: 'separator' as const }, ...hideItems('columns')] },
      { label: 'Conditional formatting…', onSelect: openFormatRules },
      { kind: 'separator' as const },
      { label: 'Copy formatting', checked: Boolean(controller.painter), onSelect: () => (controller.painter ? controller.stopPainter() : controller.startPainter()) },
      { label: 'Clear formatting', onSelect: () => controller.clear('formats') },
    ],
    data: () => [
      ...sortFilterItems().slice(0, 2),
      { label: 'Sort range…', onSelect: openSortRange },
      cleanupMenu(),
      { label: 'Named ranges…', onSelect: () => setNamesOpen(true) },
      { label: 'Data validation…', onSelect: () => setRulesOpen({}) },
      { kind: 'separator' as const },
      ...sortFilterItems().slice(3),
      ...(hereView && inFilterColumns ? [{ label: filterColumnLabel(), onSelect: () => openFilterMenu(activeColumn, undefined, filterHere.table) }] : []),
      ...(hereView ? [{ label: 'Reapply filter', onSelect: () => controller.reapplyFilter(filterHere.table) }] : []),
      ...(hereView && controller.filterCounts(filterHere.table) ? [{ label: 'Show all rows', onSelect: () => controller.clearFilterRules(filterHere.table) }] : []),
      { kind: 'separator' as const },
      ...tableMenu(),
    ],
    view: () => [
      { kind: 'submenu' as const, label: 'Freeze', items: [
        { label: 'Up to the current cell', onSelect: () => controller.freeze('here') },
        { label: 'Top row', onSelect: () => controller.freeze('row') },
        { label: 'First column', onSelect: () => controller.freeze('column') },
        { label: 'Unfreeze', disabled: !controller.sheet.freeze?.rows && !controller.sheet.freeze?.columns, onSelect: () => controller.freeze('none') },
      ] },
      { kind: 'submenu' as const, label: 'Zoom', items: [
        { label: 'Zoom in', disabled: controller.zoom >= MAX_ZOOM, onSelect: () => controller.stepZoom(1) },
        { label: 'Zoom out', disabled: controller.zoom <= MIN_ZOOM, onSelect: () => controller.stepZoom(-1) },
        { kind: 'separator' as const },
        ...zoomChoices(),
      ] },
      { label: 'Gridlines', checked: controller.gridlines, onSelect: () => controller.setGridlines(!controller.gridlines) },
      { label: 'Formula help', shortcut: mac ? '⇧F1' : 'Shift+F1', checked: formulaHelp, onSelect: toggleFormulaHelp },
      { kind: 'submenu' as const, label: 'Formula auditing', items: [
        { label: 'Trace precedents', hint: 'Show which cells this formula reads', onSelect: () => startTrace('precedents') },
        { label: 'Trace dependents', hint: 'Show which formulas read this cell', onSelect: () => startTrace('dependents') },
        { label: 'Remove trace arrows', disabled: !traceState, onSelect: () => setTraceState(null) },
      ] },
      hiddenSheetsItem(),
      { label: 'Cells in their file colours', checked: light, onSelect: () => setLight(value => !value) },
    ],
    help: () => [
      { label: 'Keyboard shortcuts', onSelect: () => setHelp('keys') },
      { label: 'Works like Excel and Google Sheets', onSelect: () => setHelp('parity') },
    ],
  };
  const menuNames: Array<[string, string]> = [['file', 'File'], ['edit', 'Edit'], ['insert', 'Insert'], ['format', 'Format'], ['data', 'Data'], ['view', 'View'], ['help', 'Help']];
  const openMenu = (name: string | null) => setMenu(name);
  const menubarKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    const at = menuNames.findIndex(([name]) => name === menu || `${ids}-menu-${name}` === (event.target as HTMLElement).id);
    if (at < 0) return;
    // Home and End only on the bar itself; inside an open menu they belong to its items.
    if ((event.key === 'Home' || event.key === 'End') && menu) return;
    event.preventDefault();
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? menuNames.length - 1
      : (at + (event.key === 'ArrowRight' ? 1 : -1) + menuNames.length) % menuNames.length;
    const next = menuNames[index][0];
    setBarIndex(index);
    if (menu) setMenu(next); else win.document.getElementById(`${ids}-menu-${next}`)?.focus();
  };

  // ---------- status ----------
  const stats = controller.stats();
  // As both suites: the figures take the active cell's number format; in General, about ten significant digits.
  const statStyle = controller.activeStyle;
  const statFormatted = statStyle.numFmt && statStyle.numFmt !== 'General' && statStyle.numFmt !== '@';
  const numberText = (value: number) => statFormatted ? shownCell(value, statStyle, 40).text
    : value.toLocaleString(undefined, { maximumFractionDigits: Math.max(0, 10 - Math.max(1, Math.floor(Math.log10(Math.abs(value) || 1)) + 1)) });
  const engine = session.engine.state;
  const save = session.save;
  const saveText = save.phase === 'new' ? 'Not saved yet'
    : save.phase === 'draft' ? 'Kept on this device · not in Memory yet'
    : save.phase === 'saving' ? 'Saving to Memory…'
    : save.phase === 'saved' ? `${save.confirmed ? 'Saved to Memory' : 'Sent to Memory, waiting for it to confirm'} · ${new Date(save.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : `Not saved to Memory: ${save.message}${save.draftKept ? ' The changes are kept on this device.' : ''}`;

  return (
    <div ref={rootRef} className="ge-sheet-editor ge-studio-editor" data-graph-sheet={!!graphSheet} data-active={active} onKeyDown={event => {
      // ⌘S anywhere in the editor (menus, the name box).
      if ((mac ? event.metaKey : event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 's') { event.preventDefault(); void saveToMemory(); }
      if (event.key === 'Escape' && aiOpen) { event.preventDefault(); setAiOpen(false); setAiPreview(null); keepFocus(); }
    }}>
      <div className="ge-sheet-menubar" hidden={!!graphSheet}>
        <div role="menubar" aria-label="Sheet menus" className="ge-sheet-menus" onKeyDown={menubarKeys}>
          {menuNames.map(([name, title], index) => (
            <MenuButton key={name} id={`${ids}-menu-${name}`} label={title} className="ge-sheet-menu-button" items={menus[name]} open={menu === name} onOpenChange={open => openMenu(open ? name : null)} keepFocus={keepFocus}
              inMenubar tabIndex={index === barIndex ? 0 : -1} onFocus={() => setBarIndex(index)} />
          ))}
        </div>
        {renaming?.kind === 'title' ? (
          <form className="ge-sheet-rename" onSubmit={event => { event.preventDefault(); commitRename(); }}>
            <input autoFocus onFocus={event => event.currentTarget.select()} aria-label="Sheet title" value={renaming.text} onChange={event => setRenaming({ ...renaming, text: event.target.value, problem: undefined })} onKeyDown={event => { if (event.key === 'Escape') { setRenaming(null); keepFocus(); } }} onBlur={commitRename} />
            {renaming.problem && <span role="alert">{renaming.problem}</span>}
          </form>
        ) : <span className="ge-sheet-spacer-flex" />}
        <div className="ge-sheet-save" data-phase={save.phase}>
          {!graphWorkbook&&together.line}
          {original.line}
          <span role="status" hidden={Boolean(original.line) && save.phase === 'saved'}>{saveText}</span>
          {(save.phase === 'draft' || save.phase === 'failed') && (
            <button type="button" className="ge-sheet-save-button" onClick={() => void saveToMemory()}>{save.phase === 'failed' ? 'Try again' : 'Save to Memory'}</button>
          )}
          <button type="button" className="ge-sheet-save-button" disabled={graphWorkbook} aria-pressed={aiOpen} onClick={() => { if (!aiOpen) { setFindOpen(null); setFormatOpen(null); } setAiOpen(!aiOpen); }}>AI Assist</button>
        </div>
      </div>

      <div className="ge-sheet-tools" hidden={!!graphSheet} role="toolbar" aria-label="Formatting">
        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label={session.undoLabel ? `Undo ${stepWords(session.undoLabel)}` : 'Undo'} title={`Undo (${mod}Z)`} disabled={!session.canUndo} onClick={run(() => controller.undo())}><Undo2 size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label={session.redoLabel ? `Redo ${stepWords(session.redoLabel)}` : 'Redo'} title={`Redo (${mac ? '⇧⌘Z' : 'Ctrl+Y'})`} disabled={!session.canRedo} onClick={run(() => controller.redo())}><Redo2 size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Copy formatting" aria-pressed={Boolean(controller.painter)}
            title={controller.painter ? 'Stop copying formatting (Esc)' : 'Copy formatting: click, then select the cells to give the look to (double-click to keep it on)'}
            onClick={event => {
              // A double-click keeps the painter on until Esc or another click (both suites).
              if (event.detail >= 2) controller.startPainter(true);
              else if (controller.painter) controller.stopPainter();
              else controller.startPainter(false);
              keepFocus();
            }}><Paintbrush size={15} /></button>
        </span>
        <span className="ge-sheet-tool-group">
          <select className="ge-sheet-format" aria-label="Number format" value={knownFormat ? NUMBER_FORMATS.indexOf(knownFormat) : 'custom'} onChange={event => {
            if (event.target.value === 'custom') return;
            if (event.target.value === 'write') { setFormatDialog(true); return; }
            const format = NUMBER_FORMATS[Number(event.target.value)]; controller.setNumberFormat(format.code, format.label); keepFocus();
          }}>
            {NUMBER_FORMATS.map((format, index) => <option key={format.label} value={index}>{format.label}</option>)}
            {!knownFormat && <option value="custom">{`Custom: ${formatCode}`}</option>}
            <option value="write">Custom format…</option>
          </select>
          <button type="button" className="ge-sheet-tool" aria-label="Fewer decimal places" title="Fewer decimal places" onClick={run(() => controller.changeDecimals(-1))}><DecimalsArrowLeft size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="More decimal places" title="More decimal places" onClick={run(() => controller.changeDecimals(1))}><DecimalsArrowRight size={15} /></button>
        </span>
        <FontControls controller={controller} doc={session.doc} keepFocus={keepFocus} />
        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label="Bold" title={`Bold (${mod}B)`} aria-pressed={Boolean(style.font?.bold)} onClick={run(() => controller.toggleFont('bold'))}><Bold size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Italic" title={`Italic (${mod}I)`} aria-pressed={Boolean(style.font?.italic)} onClick={run(() => controller.toggleFont('italic'))}><Italic size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Underline" title={`Underline (${mod}U)`} aria-pressed={Boolean(style.font?.underline)} onClick={run(() => controller.toggleFont('underline'))}><Underline size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Strikethrough" title={`Strikethrough (${mac ? '⇧⌘X' : 'Ctrl+5'})`} aria-pressed={Boolean(style.font?.strike)} onClick={run(() => controller.toggleFont('strike'))}><Strikethrough size={15} /></button>
          <ColorButton id={`${ids}-text-color`} label="Text colour" icon={<Baseline size={15} />} current={style.font?.color} automaticLabel="Automatic" onPick={color => controller.setColor('text', color)} open={menu === 'text-color'} onOpenChange={open => openMenu(open ? 'text-color' : null)} keepFocus={keepFocus} />
          <ColorButton id={`${ids}-fill-color`} label="Fill colour" icon={<PaintBucket size={15} />} current={style.fill?.color} automaticLabel="No fill" onPick={color => controller.setColor('fill', color)} open={menu === 'fill-color'} onOpenChange={open => openMenu(open ? 'fill-color' : null)} keepFocus={keepFocus} />
          <BordersButton id={`${ids}-borders`} line={borderLine} onLine={setBorderLine} onPick={kind => controller.setBorders(kind, borderLine)} swatches={SWATCHES}
            open={menu === 'borders'} onOpenChange={open => openMenu(open ? 'borders' : null)} keepFocus={keepFocus} />
        </span>
        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label="Align left" title="Align left" aria-pressed={style.align?.horizontal === 'left'} onClick={run(() => controller.setAlign('horizontal', style.align?.horizontal === 'left' ? undefined : 'left'))}><AlignLeft size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Centre" title="Centre" aria-pressed={style.align?.horizontal === 'center'} onClick={run(() => controller.setAlign('horizontal', style.align?.horizontal === 'center' ? undefined : 'center'))}><AlignCenter size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Align right" title="Align right" aria-pressed={style.align?.horizontal === 'right'} onClick={run(() => controller.setAlign('horizontal', style.align?.horizontal === 'right' ? undefined : 'right'))}><AlignRight size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Wrap text" title="Wrap text" aria-pressed={Boolean(style.align?.wrap)} onClick={run(() => controller.toggleWrap())}><WrapText size={15} /></button>
          <button type="button" className="ge-sheet-tool" aria-label={merged ? 'Unmerge cells' : 'Merge cells'} title={merged ? 'Unmerge cells' : 'Merge cells'} aria-pressed={merged} onClick={toggleMerge}><TableCellsMerge size={15} /></button>
          <span className="ge-sheet-divider" aria-hidden="true" />
          <button type="button" className="ge-sheet-tool" aria-label="Sum" title={`Sum (${mac ? '⇧⌘T' : 'Alt+='})`} onClick={run(() => controller.autoSum())}><Sigma size={15} /></button>
        </span>
        <span className="ge-sheet-tool-group is-use">
          <MenuButton id={`${ids}-use-in`} label="Use in" icon={<Waypoints size={15} />} className="ge-sheet-tool ge-sheet-use-in" title="Use this sheet’s data in other features"
            items={() => [liveItem(false), ...featureItems()]} open={menu === 'use-in'} onOpenChange={open => { if (open) void session.live.refresh(); openMenu(open ? 'use-in' : null); }} keepFocus={keepFocus} />
        </span>
      </div>

      <div className="ge-sheet-formula" hidden={!!graphSheet}>
        <input
          ref={nameRef}
          className="ge-sheet-name"
          aria-label="Name box: the selected cell, or a cell or name to go to; a new name names the selected cells"
          value={nameText ?? controller.nameBoxText}
          onFocus={event => { setNameText(controller.nameBoxText); setNameProblem(null); event.currentTarget.select(); }}
          onChange={event => { setNameText(event.target.value); setNameProblem(null); }}
          onBlur={() => setNameText(null)}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); const problem = controller.nameBoxEnter(nameText ?? ''); if (problem) setNameProblem(problem); else { setNameText(null); fieldRef.current?.focus({ preventScroll: true }); } }
            if (event.key === 'Escape') { event.preventDefault(); setNameText(null); setNameProblem(null); fieldRef.current?.focus({ preventScroll: true }); }
          }}
        />
        <span className="ge-sheet-fx" aria-hidden="true">fx</span>
        <div className="ge-sheet-bar-wrap">
          <textarea
            ref={barRef}
            className="ge-sheet-bar"
            aria-label="Formula bar: the content of the selected cell"
            value={barText}
            rows={1}
            spellCheck={false}
            onFocus={() => { if (!controller.edit) controller.beginEdit({ source: 'bar', mode: 'edit' }); else controller.editFrom('bar'); }}
            onChange={event => {
              if (!controller.edit) controller.beginEdit({ source: 'bar', mode: 'edit' });
              controller.setEditText(event.target.value, event.target.selectionStart ?? event.target.value.length);
            }}
            onSelect={event => { const bar = event.currentTarget; if (controller.edit && bar.selectionStart === bar.selectionEnd) controller.setCaret(bar.selectionStart); }}
            onKeyDown={event => {
              const handled = onKey(event.nativeEvent, 20);
              if (handled) { event.preventDefault(); if (!controller.edit) fieldRef.current?.focus({ preventScroll: true }); }
            }}
            onBlur={event => {
              // Leaving the bar for the grid keeps writing (a click on a cell points); anywhere else writes the cell.
              const next = event.relatedTarget as HTMLElement | null;
              if (next === fieldRef.current || !controller.edit || controller.edit.source !== 'bar') return;
              if (next?.closest('.ge-sheet-menu, .ge-sheet-complete')) return;
              controller.commitEdit(null);
            }}
            aria-autocomplete="list"
            aria-controls={completion && edit?.source === 'bar' ? `${ids}-bar-complete` : undefined}
            aria-activedescendant={completion && edit?.source === 'bar' ? `${ids}-bar-complete-${pick}` : undefined}
          />
          {completion && edit?.source === 'bar' && <CompletionList id={`${ids}-bar-complete`} completion={completion} pick={pick} onPick={acceptName} describe={describeFunction} style={{ left: 8, top: '100%' }} />}
          {hint && edit?.source === 'bar' && <FormulaHintCard hint={hint} style={{ left: 8, top: 'calc(100% + 2px)' }} />}
          {edit?.problem && edit.source === 'bar' && <div className="ge-sheet-problem" role="alert" style={{ left: 8, top: '100%' }}>{edit.problem}</div>}
        </div>
      </div>
      {nameProblem && <div className="ge-sheet-message" role="alert"><span>{nameProblem}</span><button type="button" aria-label="Dismiss" onClick={() => setNameProblem(null)}>×</button></div>}
      {restoreBanner && (
        <div className="ge-sheet-message" role="status">
          <span>
            {restoreBanner.text}
            {session.lastChange === restoreBanner.change && <button type="button" className="ge-sheet-message-link" onClick={() => { controller.undo(); setRestoreBanner(null); keepFocus(); }}>Undo</button>}
          </span>
          <button type="button" aria-label="Dismiss" onClick={() => setRestoreBanner(null)}>×</button>
        </div>
      )}
      {controller.message && <div className="ge-sheet-message" role="status"><span>{controller.message}</span><button type="button" aria-label="Dismiss" onClick={() => controller.clearMessage()}>×</button></div>}
      {traceResult && (
        <div className="ge-sheet-trace-bar" role="region" aria-label="Formula auditing">
          <span className="ge-sheet-trace-badge" data-mode={traceResult.mode} data-circular={traceResult.circular || undefined}>
            {traceResult.mode === 'precedents' ? 'Precedents' : 'Dependents'} of {traceResult.origin.address}
            {traceResult.depth > 1 ? ` · depth ${traceResult.depth}` : ''}
          </span>
          <span className="ge-sheet-trace-summary">
            {traceResult.targets.length === 0
              ? (traceResult.mode === 'precedents' ? 'No cell references in this formula.' : 'No formula reads this cell.')
              : `${traceResult.targets.length} ${traceResult.targets.length === 1 ? 'reference' : 'references'}${traceResult.circular ? ' · circular reference' : ''}`}
          </span>
          <div className="ge-sheet-trace-chips">
            {traceResult.targets.slice(0, 12).map((target, index) => (
              <button
                key={`${target.sheetId}:${target.label}:${index}`}
                type="button"
                className="ge-sheet-trace-chip"
                data-cross={target.crossSheet || undefined}
                onClick={() => {
                  if (target.sheetId !== controller.sheetId) controller.showSheet(target.sheetId);
                  controller.selectArea(target.area, { active: { row: target.area.top, column: target.area.left } });
                  keepFocus();
                }}
              >
                {target.label}
              </button>
            ))}
            {traceResult.targets.length > 12 && (
              <span className="ge-sheet-trace-more">{`+${traceResult.targets.length - 12} more`}</span>
            )}
          </div>
          <div className="ge-sheet-trace-actions">
            {traceResult.hasMore && (
              <button
                type="button"
                className="ge-sheet-trace-btn"
                onClick={() => setTraceState(previous => (previous ? { ...previous, depth: Math.min(10, previous.depth + 1) } : null))}
              >
                Step deeper
              </button>
            )}
            <button
              type="button"
              className="ge-sheet-trace-btn"
              onClick={() => setTraceState(previous => (previous ? { ...previous, mode: previous.mode === 'precedents' ? 'dependents' : 'precedents', depth: 1 } : null))}
            >
              {traceResult.mode === 'precedents' ? 'Show dependents' : 'Show precedents'}
            </button>
            <button
              type="button"
              className="ge-sheet-trace-btn"
              onClick={() => { setTraceState(null); keepFocus(); }}
            >
              Remove arrows
            </button>
          </div>
        </div>
      )}

      {graphSheet ? <section className="ge-sheet-graph-workspace">
        <div className="ge-sheet-graph-actions"><button type="button" className="ge-btn" disabled={!session.canUndo} onClick={()=>controller.undo()}>Undo</button>
          <button type="button" className="ge-btn" disabled={!session.canRedo} onClick={()=>controller.redo()}>Redo</button>
          <button type="button" className="ge-btn" onClick={()=>void saveToMemory()}>Save to Memory</button></div>
        <GraphReferenceBlock reference={graphSheet} binding={{kind:'sheet',documentId:session.doc.id,elementId:controller.sheetId}}
          active={active} onRemove={()=>{deleteTab(controller.sheetId);}}/>
      </section> : <SheetGrid
        session={session}
        controller={controller}
        light={light}
        gridlines={controller.gridlines}
        completion={completion}
        pick={pick}
        onPickCompletion={acceptName}
        describeFunction={describeFunction}
        hint={hint}
        onKey={onKey}
        fieldRef={fieldRef}
        label={session.doc.title}
        onMenu={request => openContext(request.kind, { x: request.clientX, y: request.clientY })}
        onFilterMenu={(column, anchor, table) => openFilterMenu(column, anchor, table)}
        marks={marks}
        proposed={proposedGrid}
        trace={gridTrace}
        apiRef={gridApi}
      />}
      {findOpen && (
        <SheetFindPanel controller={controller} find={find} settings={findSettings} onSettings={setFindSettings} replace={findOpen.replace}
          onReplace={open => setFindOpen({ ...findOpen, replace: open })} focusToken={findOpen.token} mac={mac} top={findTop} onClose={closeFind} />
      )}
      {formatOpen !== null && (
        <SheetFormatRulesPanel key={formatOpen} controller={controller} top={findTop} bottom={gridBottom} onClose={focusGrid => { setFormatOpen(null); if (focusGrid) keepFocus(); }} />
      )}
      {aiOpen && !graphWorkbook && (
        <div className="ge-ai-sheet-dock" style={{ position: 'absolute', top: findTop - 6, right: 0, bottom: gridBelow, zIndex: 35, display: 'flex' }}>
          <StudioAiDrawer
            target="sheet"
            getDocument={() => session.doc}
            workspaceKey={workspaceKey}
            onPreviewChange={(proposal, selectedIds) => setAiPreview(proposal ? { proposal, selectedIds } : null)}
            onClose={() => { setAiOpen(false); setAiPreview(null); keepFocus(); }}
            onApplySelected={(proposal, acceptedIds, count) => {
              const patch = applySelectedSheetChanges(session.doc, proposal, acceptedIds, session.measure);
              if (patch && session.apply(patch)) {
                setRestoreBanner({ text: `Applied ${count} ${count === 1 ? 'change' : 'changes'}.`, change: session.lastChange });
                setAiPreview(null);
                setAiOpen(false);
                keepFocus();
              }
            }}
          />
        </div>
      )}
      {context && (
        <ContextMenu key={`${context.kind}:${context.x}:${context.y}`} at={context} label={CONTEXT_LABELS[context.kind]} items={contextItems(context.kind)} id={`${ids}-context`}
          ownerId={context.kind === 'sheet' ? `${ids}-tab-menu` : undefined} onClose={focusGrid => { setContext(null); if (focusGrid) keepFocus(); }} />
      )}
      {filterMenu && controller.filterOf(filterMenu.table) && (
        <SheetFilterMenu key={`${controller.sheetId}:${filterMenu.table ?? ''}:${filterMenu.column}:${filterMenu.x}:${filterMenu.y}`} controller={controller} column={filterMenu.column}
          table={filterMenu.table} at={filterMenu} onClose={closeFilterMenu} />
      )}
      {meaningsFor && <SheetMeaningsDialog controller={controller} table={meaningsFor} onClose={focusGrid => { setMeaningsFor(null); if (focusGrid) keepFocus(); }} />}
      {liveFor && <SheetLiveDatasetDialog session={session} controller={controller} table={liveFor.table} then={onUseDataset ? liveFor.then : undefined} onUse={onUseDataset}
        onReport={reports ? () => setReportFor(liveFor.table) : undefined} onClose={focusGrid => { setLiveFor(null); if (focusGrid) keepFocus(); }} />}
      {reportFor && reports && (() => {
        const found = controller.sheet.tables?.find(item => item.name.toLowerCase() === reportFor.toLowerCase());
        const link = found ? session.live.linkFor(found) : undefined;
        // The table or its live dataset went meanwhile (undo, another window): nothing to add.
        if (!found || !link) return null;
        return <SheetReportDialog meanings={controller.tableMeanings(found.name)} link={link} table={found.name} sheet={session.doc.title} host={reports}
          onClose={focusGrid => { setReportFor(null); if (focusGrid) keepFocus(); }} />;
      })()}
      {pasteDialog && (
        <PasteSpecialDialog
          shape={pasteDialog.shape} target={controller.range} mac={mac}
          onPaste={options => { const { payload } = pasteDialog; setPasteDialog(null); controller.paste(payload, options); keepFocus(); }}
          onPasteLinks={() => { const { payload } = pasteDialog; setPasteDialog(null); controller.pasteLinks(payload); keepFocus(); }}
          onClose={focusGrid => { setPasteDialog(null); if (focusGrid) keepFocus(); }}
        />
      )}
      {formatDialog && <NumberFormatDialog controller={controller} presets={NUMBER_FORMATS.map(format => format.code)} onClose={focusGrid => { setFormatDialog(false); if (focusGrid) keepFocus(); }} />}
      {sortRequest && <SheetSortDialog controller={controller} request={sortRequest} onClose={focusGrid => { setSortRequest(null); if (focusGrid) keepFocus(); }} />}
      {duplicatesRequest && <SheetDuplicatesDialog controller={controller} request={duplicatesRequest} onClose={focusGrid => { setDuplicatesRequest(null); if (focusGrid) keepFocus(); }} />}
      {namesOpen && <SheetNamesDialog controller={controller} onClose={focusGrid => { setNamesOpen(false); if (focusGrid) keepFocus(); }} />}
      {rulesOpen && <SheetValidationDialog controller={controller} start={rulesOpen.start} onClose={focusGrid => { setRulesOpen(null); if (focusGrid) keepFocus(); }} />}
      {splitArea && <SheetSplitDialog controller={controller} area={splitArea} onClose={focusGrid => { setSplitArea(null); if (focusGrid) keepFocus(); }} />}
      {tableRequest && <SheetTableDialog controller={controller} request={tableRequest} onClose={focusGrid => { setTableRequest(null); if (focusGrid) keepFocus(); }} />}
      {compareDialog && (
        <SheetRevisionDialog
          baseDoc={session.doc}
          incomingDoc={compareDialog.incomingDoc}
          sourceLabel={compareDialog.sourceLabel}
          matchNote={compareDialog.matchNote}
          onApply={(patch, acceptedCount) => {
            setCompareDialog(null);
            if (session.apply(patch)) {
              if (!session.doc.sheets.some(sheet => sheet.id === controller.sheetId) && session.doc.sheets[0]) {
                controller.showSheet(session.doc.sheets[0].id);
              }
              say(`Accepted ${acceptedCount} ${acceptedCount === 1 ? 'change' : 'changes'} from ${compareDialog.sourceLabel}. You can undo this.`);
            }
            keepFocus();
          }}
          onClose={focusGrid => { setCompareDialog(null); if (focusGrid) keepFocus(); }}
        />
      )}
      {original.dialog}
      {!graphWorkbook&&together.dialog}
      {versionsOpen && (
        <SheetVersionsDialog
          currentDoc={session.doc}
          onRestore={(versionDoc, savedAt) => {
            setVersionsOpen(false);
            if(session.shared&&hasGraphWorksheet(versionDoc)){
              say('This version contains a protected graph. Open it in a local workbook after leaving the shared session.');
              keepFocus();return;
            }
            const stamp = formatRestoreTime(savedAt);
            const label = `Restore version from ${stamp}`;
            const patch = replaceDocument(session.doc, versionDoc, label);
            if (session.apply(patch)) {
              if (!session.doc.sheets.some(sheet => sheet.id === controller.sheetId) && session.doc.sheets[0]) {
                controller.showSheet(session.doc.sheets[0].id);
              }
              setRestoreBanner({ text: `Restored the version from ${stamp}.`, change: session.lastChange });
            }
            keepFocus();
          }}
          onClose={focusGrid => { setVersionsOpen(false); if (focusGrid) keepFocus(); }}
        />
      )}
      <input
        ref={compareInputRef}
        type="file"
        accept=".xlsx,.xlsm,.ods,.csv"
        hidden
        onChange={event => {
          const picked = event.target.files?.[0];
          event.target.value = '';
          if (picked) void compareWithFile(picked);
        }}
      />

      <div className="ge-sheet-foot">
        <div ref={tabsRef} className="ge-sheet-tabs" role="tablist" aria-label="Sheets">
          <button type="button" className="ge-sheet-tab-add" aria-label="Add a sheet" title="Add a sheet" onClick={addTab}><Plus size={14} /></button>
          {sheets.map(sheet => {
            if (sheet.state) return null;
            const shown = sheet.id === controller.sheetId;
            if (renaming?.kind === 'sheet' && renaming.id === sheet.id) {
              return (
                <form key={sheet.id} className="ge-sheet-tab is-renaming" onSubmit={event => { event.preventDefault(); commitRename(); }}>
                  <input autoFocus onFocus={event => event.currentTarget.select()} aria-label="Sheet name" value={renaming.text} onChange={event => setRenaming({ ...renaming, text: event.target.value, problem: undefined })} onKeyDown={event => { if (event.key === 'Escape') { setRenaming(null); keepFocus(); } }} onBlur={() => { if (renaming.problem) setRenaming(null); else commitRename(); }} />
                  {renaming.problem && <span role="alert" className="ge-sheet-tab-problem">{renaming.problem}</span>}
                </form>
              );
            }
            const over = tabDrag?.over?.id === sheet.id && tabDrag.id !== sheet.id ? tabDrag.over.side : undefined;
            return (
              <span key={sheet.id} className="ge-sheet-tab" data-shown={shown} data-drop={over} data-coloured={sheet.tabColor ? true : undefined}
                style={sheet.tabColor ? { '--ge-tab-colour': sheet.tabColor } as CSSProperties : undefined}
                onDragOver={event => {
                  if (!tabDrag || !event.dataTransfer.types.includes(TAB_DRAG)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  const box = event.currentTarget.getBoundingClientRect();
                  const side = event.clientX < box.left + box.width / 2 ? 'before' : 'after';
                  if (tabDrag.over?.id !== sheet.id || tabDrag.over.side !== side) setTabDrag({ id: tabDrag.id, over: { id: sheet.id, side } });
                }}
                onDrop={event => { event.preventDefault(); dropTab(); }}>
                <button type="button" role="tab" aria-selected={shown} tabIndex={shown ? 0 : -1} draggable
                  onClick={() => { controller.showSheet(sheet.id); keepFocus(); }}
                  onDoubleClick={() => {if(!sheet.graphReference)setRenaming({ kind: 'sheet', id: sheet.id, text: sheet.name });}}
                  onContextMenu={event => {
                    // Above the tab, from the pointer: the menu never covers the tab it belongs to.
                    event.preventDefault();
                    if(sheet.graphReference)return;
                    controller.showSheet(sheet.id);
                    openContext('sheet', { x: event.clientX, y: event.currentTarget.getBoundingClientRect().top - 4 });
                  }}
                  onKeyDown={event => tabKey(event, sheet.id)}
                  onDragStart={event => { event.dataTransfer.setData(TAB_DRAG, sheet.id); event.dataTransfer.effectAllowed = 'move'; setTabDrag({ id: sheet.id }); }}
                  onDragEnd={() => setTabDrag(null)}>
                  {sheet.name}
                </button>
                {shown && !sheet.graphReference && (
                  <button id={`${ids}-tab-menu`} type="button" className="ge-sheet-tab-menu" aria-haspopup="menu" aria-expanded={context?.kind === 'sheet'}
                    aria-label={`Actions for ${sheet.name}`} title={`Actions for ${sheet.name}`}
                    onClick={event => { if (context?.kind === 'sheet') { setContext(null); keepFocus(); } else openSheetMenu(sheet.id, event.currentTarget); }}>
                    <ChevronDown size={12} />
                  </button>
                )}
              </span>
            );
          })}
        </div>
        <div className="ge-sheet-status" role="status">
          {busy && <span>{busy}</span>}
          {controller.painter && <span className="is-mode">{controller.painter.sticky ? 'Copying formatting: select the cells to give the look to, as often as needed. Esc stops.' : 'Copying formatting: select the cells to give the look to. Esc stops.'}</span>}
          {(engine.phase === 'loading' || engine.phase === 'computing') && <span>Computing…</span>}
          {engine.phase === 'failed' && <span className="is-problem">{engine.message} <button type="button" onClick={() => void session.engine.load(session.doc).catch(() => undefined)}>Compute again</button></span>}
          {engine.missing.length > 0 && <span className="is-note" title="These cells show the value saved in the file until the function is computed here.">{`Not computed here yet: ${engine.missing.map(([name, count]) => `${name} (${count} ${count === 1 ? 'cell' : 'cells'})`).join(', ')}. The file's saved values are shown.`}</span>}
          {engine.truncated && <span className="is-note">A spilled result is larger than two million cells: only part of it is shown.</span>}
          {liveHere && (
            <button type="button" className="ge-sheet-live-status" data-tone={liveHere.tone} title={`${liveHere.name}: open where its live dataset stands`} onClick={() => openLive(liveHere.table)}>{liveHere.text}</button>
          )}
          {filterStatus && (
            <span>{`${filterStatus.shown.toLocaleString()} of ${filterStatus.total.toLocaleString()} rows shown${filterStatus.table ? ` in ${filterStatus.table}` : ''}`} <button type="button" onClick={() => { controller.clearFilterRules(filterStatus.table); keepFocus(); }}>Show all</button></span>
          )}
          {stats && stats.numbers > 0 && <span>{`Sum ${numberText(stats.sum)} · Average ${numberText(stats.average!)} · Count ${stats.count}`}</span>}
          {stats && stats.numbers === 0 && stats.count > 0 && <span>{`Count ${stats.count}`}</span>}
        </div>
        <div className="ge-sheet-zoom" role="group" aria-label="Zoom">
          <button type="button" className="ge-sheet-tool" aria-label="Zoom out" title="Zoom out" disabled={controller.zoom <= MIN_ZOOM} onClick={run(() => controller.stepZoom(-1))}><Minus size={13} /></button>
          <MenuButton id={`${ids}-zoom`} label={`${controller.zoom}%`} ariaLabel={`Zoom: ${controller.zoom}%`} title="Zoom" className="ge-sheet-zoom-level" items={zoomChoices}
            open={menu === 'zoom'} onOpenChange={open => openMenu(open ? 'zoom' : null)} keepFocus={keepFocus} />
          <button type="button" className="ge-sheet-tool" aria-label="Zoom in" title="Zoom in" disabled={controller.zoom >= MAX_ZOOM} onClick={run(() => controller.stepZoom(1))}><Plus size={13} /></button>
        </div>
      </div>
      {help && <SheetHelp view={help} mac={mac} functions={session.engine.functions} onClose={() => { setHelp(null); keepFocus(); }} />}
    </div>
  );
}
