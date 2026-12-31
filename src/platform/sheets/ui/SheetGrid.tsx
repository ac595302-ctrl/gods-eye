import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useOwnerWindow } from '../../windows/ownerWindow';
import { htmlTableCells, type Cell, type SheetController } from '../client/sheetController';
import type { SheetSession } from '../client/sheetSession';
import { referencePieces } from '../shared/formula/references';
import { MAX_COLUMNS, MAX_ROWS } from '../shared/formula/values';
import { readableText, shownCell } from '../shared/sheetDisplay';
import { parseAddress, parseArea, storedToScalar, cellAddress, type CellStyle } from '../shared/sheetDocument';
import type { Area, SheetGeometry } from '../shared/sheetGeometry';
import { lineStyle } from '../shared/sheetOps';
import { HANDLE, REFERENCE_COLORS, SheetViewport, cellFont, filterButtonBox, headerHeight, headerWidth, listButtonBox, paintSheet, sheetTheme, wrapLines } from './sheetPaint';
import { useAppLook } from '../../theme/useAppLook';
import { lookColour } from '../../theme/appLook';
import { CellListPopup, RuleHelpCard, helpPlace, listPlace } from './SheetCellList';
import { MAX_ZOOM, MIN_ZOOM, clampZoom } from '../client/sheetView';
import { DEFAULT_FONT, linePixels } from '../shared/sheetText';
import type { Completion, KeyLike } from './sheetKeys';
import type { FormulaHint } from './functionHelp';
import { NoteBox, NoteCard, notePlace } from './SheetNoteBox';
import { noteCell } from '../shared/sheetNotes';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { lazy } from '../../lazyView';
// Charts load only for a sheet that has one.
const SheetCharts = lazy(() => import('./SheetCharts'));

/** The grid of a Sheet (F-407 C1c): a canvas that draws only what is in view, a native scroller over it (so wheels,
 * trackpads and momentum behave as everywhere else), and one text field that always has the keyboard. The field is
 * invisible until a person writes in a cell; then it sits over the cell, grows with the text and colours the
 * references of a formula as the grid outlines them. Everything a person does goes to the controller. */

export type SheetGridProps = {
  session: SheetSession;
  controller: SheetController;
  light: boolean;
  gridlines: boolean;
  /** The functions offered while a formula is written (null when the list is closed). */
  completion: Completion | null;
  pick: number;
  onPickCompletion(name: string): void;
  /** What a function in the list does (null until the descriptions have loaded). */
  describeFunction?(name: string): string | null;
  /** The argument hint for the call at the caret (null when hidden, or when the list or a problem shows). */
  hint?: FormulaHint | null;
  /** One key; the editor owns the key map (it also serves the formula bar). True when handled. */
  onKey(event: KeyLike, page: number): boolean;
  /** The text field, so the editor can give the grid the keyboard again. */
  fieldRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  label: string;
  /** A right-click (or Control-click on a Mac) on the cells or a header: the editor opens its menu there. */
  onMenu?(request: GridMenuRequest): void;
  /** A click on a filter button: the editor opens that column's filter menu under it (client coordinates); `table` names
   * the table whose button it is (none for the sheet's own filter). */
  onFilterMenu?(column: number, anchor: { clientX: number; clientY: number }, table?: string): void;
  /** The matches of the open search, drawn on their sheet. */
  marks?: { sheetId: string; cells: ReadonlyArray<{ row: number; column: number }> } | null;
  /** Proposed AI Assist cell changes drawn directly on the grid canvas. */
  proposed?: {
    sheetId: string;
    cells: ReadonlyArray<{ row: number; column: number; text: string }>;
    areas: ReadonlyArray<Area>;
  } | null;
  /** Active formula audit trace (precedents or dependents), drawn on its sheet. */
  trace?: { sheetId: string; mode: 'precedents' | 'dependents'; circular?: boolean; links: ReadonlyArray<{ from: Area; to: Area; step: number }> } | null;
  /** Filled by the grid: what the editor asks of it (Zoom to selection needs the grid's size). */
  apiRef?: React.MutableRefObject<SheetGridApi | null>;
};
export type SheetGridApi = {
  zoomToSelection(): void;
  /** Opens the note box on the active cell (Shift+F2, Insert > Note, the cell menu). */
  openNote(): void;
  /** Opens the active cell's list (Alt+Down Arrow, the button on the cell); false when the cell has no list. */
  openList(): boolean;
};
export type GridMenuRequest = { clientX: number; clientY: number; kind: 'cells' | 'rows' | 'columns' };

type Drag =
  | { kind: 'cells' }
  | { kind: 'columns'; from: number; add: boolean }
  | { kind: 'rows'; from: number; add: boolean }
  | { kind: 'resize'; axis: 'columns' | 'rows'; index: number; origin: number; size: number; now: number }
  | { kind: 'fill'; source: Area; target: Area };
type Tip = { x: number; y: number; text: string };
/** The cell a note box writes: a sheet's cell (a merged area's first cell). */
type NoteTarget = { sheetId: string; row: number; column: number };
const EDGE = 4;
const PAD = 3;
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const reducedMotion = (win: Window) => Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** The cells a reference of a formula points at on the shown sheet (null when it names another sheet). */
function referenceArea(text: string, spill: boolean, resultSpill: (row: number, column: number) => [number, number] | undefined): Area | null {
  const plain = text.replace(/\$/g, '').toUpperCase();
  const columns = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(plain);
  if (columns) {
    const a = parseAddress(`${columns[1]}1`), b = parseAddress(`${columns[2]}1`);
    return a && b ? { top: 0, bottom: MAX_ROWS - 1, left: Math.min(a.column, b.column), right: Math.max(a.column, b.column) } : null;
  }
  const rows = /^(\d+):(\d+)$/.exec(plain);
  if (rows) return { top: Math.min(+rows[1], +rows[2]) - 1, bottom: Math.max(+rows[1], +rows[2]) - 1, left: 0, right: MAX_COLUMNS - 1 };
  const area = parseArea(plain);
  if (!area) return null;
  if (spill) {
    const corner = resultSpill(area.top, area.left);
    if (corner) return { ...area, bottom: corner[0], right: corner[1] };
  }
  return area;
}

/** The area the fill handle covers when dragged to a cell: the source grown towards the cell along the axis on which the
 * cell is further away (both suites fill one way at a time). */
export function fillTarget(source: Area, cell: Cell): Area {
  const below = cell.row > source.bottom ? cell.row - source.bottom : 0, above = cell.row < source.top ? source.top - cell.row : 0;
  const right = cell.column > source.right ? cell.column - source.right : 0, left = cell.column < source.left ? source.left - cell.column : 0;
  const down = Math.max(below, above), across = Math.max(right, left);
  if (!down && !across) return source;
  if (down >= across) return below ? { ...source, bottom: cell.row } : { ...source, top: cell.row };
  return right ? { ...source, right: cell.column } : { ...source, left: cell.column };
}
const sameArea = (a: Area, b: Area) => a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

export function SheetGrid({ session, controller, light, gridlines, completion, pick, onPickCompletion, describeFunction, hint, onKey, fieldRef, label, onMenu, onFilterMenu, marks, proposed, trace, apiRef }: SheetGridProps) {
  const win = useOwnerWindow();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const autoScrollRef = useRef(0);
  const frameRef = useRef(0);
  const marqueeOffset = useRef(0);
  const headerWidthRef = useRef(headerWidth(99));
  const scrolls = useRef(new Map<string, { x: number; y: number }>());
  const shownSheet = useRef<string | null>(null);
  const revealed = useRef('');
  const marksRef = useRef(marks ?? null);
  marksRef.current = marks ?? null;
  const proposedRef = useRef(proposed ?? null);
  proposedRef.current = proposed ?? null;
  const traceRef = useRef(trace ?? null);
  traceRef.current = trace ?? null;
  const tipTimer = useRef(0);
  /** The zoom the grid last showed for its sheet, and the cell to put at the top left after the next zoom change. */
  const zoomShown = useRef<{ sheetId: string; zoom: number; geometry: SheetGeometry } | null>(null);
  const zoomAnchor = useRef<Cell | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollTick, setScrollTick] = useState(0);
  const [guide, setGuide] = useState<{ axis: 'columns' | 'rows'; at: number; text: string } | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [noteOpen, setNoteOpen] = useState<NoteTarget | null>(null);
  /** The cell whose note shows while the pointer rests on it. */
  const [noteHover, setNoteHover] = useState<Cell | null>(null);
  /** The cell whose list is open. */
  const [listOpen, setListOpen] = useState<NoteTarget | null>(null);
  const sessionVersion = useSyncExternalStore(session.subscribe, session.getVersion);
  const controllerVersion = useSyncExternalStore(controller.subscribe, controller.getVersion);
  const look = useAppLook();
  const theme = useMemo(() => sheetTheme(light, look), [light, look]);
  const mac = useMemo(isMac, []);

  // ---------- measuring text ----------
  const measure = useMemo(() => {
    const context = win.document.createElement('canvas').getContext('2d');
    const cache = new Map<string, number>();
    let current = '';
    return (font: string, text: string) => {
      const key = `${font}\u0000${text}`;
      let width = cache.get(key);
      if (width === undefined) {
        if (!context) return text.length * 7;
        if (current !== font) { context.font = font; current = font; }
        width = context.measureText(text).width;
        if (cache.size > 50_000) cache.clear();
        cache.set(key, width);
      }
      return width;
    };
  }, [win]);

  const sheetId = controller.sheetId;
  const sheet = controller.sheet;
  // Everything on screen is in pixels at the sheet's zoom: the geometry is made at that size in whole pixels.
  const zoom = controller.zoom / 100;
  const geometry = session.geometry(sheetId, zoom);
  const freeze = sheet.freeze ?? { rows: 0, columns: 0 };
  const edit = controller.edit;

  const viewport = useCallback(() => {
    const scroller = scrollerRef.current;
    const id = controller.sheetId;
    const shown = controller.sheet;
    const z = controller.zoom / 100;
    return new SheetViewport(session.geometry(id, z), shown.freeze ?? { rows: 0, columns: 0 }, { x: scroller?.scrollLeft ?? 0, y: scroller?.scrollTop ?? 0 }, rootRef.current?.clientWidth ?? 0, rootRef.current?.clientHeight ?? 0, headerWidthRef.current, headerHeight(z));
  }, [controller, session]);

  // ---------- the references of the formula being written ----------
  const references = useMemo(() => {
    if (!edit || !edit.text.startsWith('=')) return { pieces: [] as Array<{ at: number; end: number; color: string }>, areas: [] as Array<{ area: Area; color: string }> };
    const pieces = referencePieces(edit.text.slice(1)) ?? [];
    const editSheet = session.doc.sheets.find(item => item.id === edit.sheetId);
    const out = { pieces: [] as Array<{ at: number; end: number; color: string }>, areas: [] as Array<{ area: Area; color: string }> };
    pieces.forEach((piece, index) => {
      const color = lookColour(REFERENCE_COLORS[index % REFERENCE_COLORS.length], light ? 'surface' : 'ink', look);
      out.pieces.push({ at: piece.start + 1, end: piece.end + 1, color });
      const target = piece.sheet === null ? editSheet : session.doc.sheets.find(item => item.name.toLowerCase() === piece.sheet!.toLowerCase());
      if (!target || target.id !== sheetId) return;
      const area = referenceArea(piece.text, piece.spill, (row, column) => session.engine.result(sheetId, row, column)?.spill);
      if (area) out.areas.push({ area, color });
    });
    return out;
    // The text, the sheet shown and the engine's results decide the references.
  }, [edit, sheetId, session, sessionVersion, light, look]);

  // ---------- the scrolled area: it grows as a person goes further, up to the last row and column ----------
  const ensureExtent = useCallback((x: number, y: number) => {
    const spacer = spacerRef.current, root = rootRef.current;
    if (!spacer || !root) return;
    const z = controller.zoom / 100;
    const g = session.geometry(controller.sheetId, z);
    const used = controller.extent();
    const width = root.clientWidth, height = root.clientHeight;
    const wide = Math.min(g.columns.start(MAX_COLUMNS), Math.max(g.columns.end(Math.min(MAX_COLUMNS - 1, used.columns + 2)), x + width) + width);
    const tall = Math.min(g.rows.start(MAX_ROWS), Math.max(g.rows.end(Math.min(MAX_ROWS - 1, used.rows + 10)), y + height) + height * 2);
    const w = Math.ceil(headerWidthRef.current + wide), h = Math.ceil(headerHeight(z) + tall);
    if (spacer.offsetWidth < w || Math.abs(spacer.offsetWidth - w) > width * 4) spacer.style.width = `${w}px`;
    if (spacer.offsetHeight < h || Math.abs(spacer.offsetHeight - h) > height * 4) spacer.style.height = `${h}px`;
  }, [controller, session]);

  // ---------- the fill handle: on the selection's corner when one area is selected and no cell is being written ----------
  const handleArea = useCallback((): Area | null => {
    const selection = controller.selection;
    return controller.edit || selection.ranges.length !== 1 ? null : selection.ranges[0];
  }, [controller]);
  const handleAt = (view: SheetViewport, x: number, y: number): boolean => {
    const area = handleArea();
    if (!area) return false;
    const box = view.rect(area);
    const cx = box.x + box.w - 1, cy = box.y + box.h - 1;
    if (cx <= headerWidthRef.current || cy <= view.headerHeight) return false;
    return Math.abs(x - cx) <= HANDLE && Math.abs(y - cy) <= HANDLE;
  };

  // ---------- painting ----------
  const paint = useCallback(() => {
    const canvas = canvasRef.current, root = rootRef.current, scroller = scrollerRef.current;
    if (!canvas || !root || !scroller) return;
    const width = root.clientWidth, height = root.clientHeight;
    if (!width || !height) return;
    const ratio = win.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const id = controller.sheetId;
    const shown = controller.sheet;
    const z = controller.zoom / 100;
    const g = session.geometry(id, z);
    const scroll = { x: scroller.scrollLeft, y: scroller.scrollTop };
    const frozenRows = shown.freeze?.rows ?? 0;
    const lastRow = g.rows.indexAt(g.rows.start(frozenRows) + scroll.y + height);
    headerWidthRef.current = headerWidth(Math.max(lastRow, 99), z);
    const current = controller.edit;
    const marquee = controller.marquee && controller.marquee.sheetId === id ? { area: controller.marquee.area, offset: marqueeOffset.current } : null;
    const drag = dragRef.current;
    paintSheet({
      ctx, width, height, doc: session.doc, sheet: shown, geometry: g, scroll, headerWidth: headerWidthRef.current,
      value: (row, column) => session.value(id, row, column),
      result: (row, column) => session.engine.result(id, row, column),
      selection: controller.selection,
      editing: current && current.sheetId === id ? { row: current.row, column: current.column } : null,
      marquee, references: references.areas, theme, gridlines, measure,
      marks: marksRef.current?.sheetId === id ? marksRef.current.cells : null,
      proposed: proposedRef.current?.sheetId === id ? { cells: proposedRef.current.cells, areas: proposedRef.current.areas } : null,
      trace: traceRef.current?.sheetId === id ? { mode: traceRef.current.mode, circular: traceRef.current.circular, links: traceRef.current.links } : null,
      invalid: shown.validations?.length ? (row, column) => controller.invalidAt(row, column) : undefined,
      ruleLook: controller.formatRulesOf(shown).length ? (row, column) => controller.ruleLook(row, column) : undefined,
      listButton: controller.listButtonHere,
      handle: handleArea(), fillPreview: drag?.kind === 'fill' && !sameArea(drag.source, drag.target) ? drag.target : null,
      zoom: z,
    });
  }, [controller, session, win, references, theme, gridlines, measure, handleArea]);
  const schedule = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = win.requestAnimationFrame(() => { frameRef.current = 0; paint(); });
  }, [paint, win]);
  useEffect(() => () => { if (frameRef.current) win.cancelAnimationFrame(frameRef.current); frameRef.current = 0; }, [win]);

  // ---------- size ----------
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const read = () => setSize(previous => (previous.width === root.clientWidth && previous.height === root.clientHeight ? previous : { width: root.clientWidth, height: root.clientHeight }));
    read();
    const Observer = (win as Window & typeof globalThis).ResizeObserver;
    if (!Observer) return;
    const observer = new Observer(read);
    observer.observe(root);
    return () => observer.disconnect();
  }, [win]);

  // ---------- a sheet shown again keeps its own scroll; the cell being worked on stays in view ----------
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (shownSheet.current !== sheetId) {
      if (shownSheet.current) scrolls.current.set(shownSheet.current, { x: scroller.scrollLeft, y: scroller.scrollTop });
      const back = scrolls.current.get(sheetId) ?? { x: 0, y: 0 };
      ensureExtent(back.x, back.y);
      scroller.scrollLeft = back.x; scroller.scrollTop = back.y;
      shownSheet.current = sheetId;
      revealed.current = '';
    } else if (zoomShown.current && zoomShown.current.sheetId === sheetId && zoomShown.current.zoom !== zoom) {
      // A new zoom keeps the cell at the top left where it is (as Excel does), or puts the asked-for cell there.
      const before = zoomShown.current.geometry;
      const frozen = controller.sheet.freeze ?? { rows: 0, columns: 0 };
      const anchor = zoomAnchor.current ?? {
        row: before.rows.indexAt(before.rows.start(frozen.rows) + scroller.scrollTop),
        column: before.columns.indexAt(before.columns.start(frozen.columns) + scroller.scrollLeft),
      };
      zoomAnchor.current = null;
      scrollToCorner(anchor);
    }
    zoomShown.current = { sheetId, zoom, geometry };
    ensureExtent(scroller.scrollLeft, scroller.scrollTop);
    const selection = controller.selection;
    const pointing = controller.edit?.point && controller.edit.point.sheetId === sheetId ? controller.edit.point.focus : null;
    const target = pointing ?? (controller.showsActiveCell ? selection.active : selection.focus);
    const key = `${sheetId}:${target.row}:${target.column}:${selection.ranges.length}`;
    if (key !== revealed.current && !dragRef.current) {
      revealed.current = key;
      reveal(target, { rows: !controller.isWholeColumns(), columns: !controller.isWholeRows() });
    }
    schedule();
    // Every change of the document, the selection or the size repaints.
  }, [sessionVersion, controllerVersion, size, sheetId, schedule]);
  useEffect(() => { schedule(); }, [schedule, light, gridlines, references, marks, proposed, trace]);

  /** Scrolls so a cell is at the top left of the scrolling part (below and right of frozen panes). */
  function scrollToCorner(cell: Cell) {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const g = session.geometry(controller.sheetId, controller.zoom / 100);
    const frozen = controller.sheet.freeze ?? { rows: 0, columns: 0 };
    const x = Math.max(0, g.columns.start(Math.max(cell.column, frozen.columns)) - g.columns.start(frozen.columns));
    const y = Math.max(0, g.rows.start(Math.max(cell.row, frozen.rows)) - g.rows.start(frozen.rows));
    ensureExtent(x, y);
    scroller.scrollLeft = x; scroller.scrollTop = y;
  }

  function reveal(cell: Cell, axes: { rows: boolean; columns: boolean }) {
    const scroller = scrollerRef.current, root = rootRef.current;
    if (!scroller || !root) return;
    const z = controller.zoom / 100;
    const g = session.geometry(controller.sheetId, z);
    const frozen = controller.sheet.freeze ?? { rows: 0, columns: 0 };
    const width = root.clientWidth, height = root.clientHeight, hw = headerWidthRef.current;
    let x = scroller.scrollLeft, y = scroller.scrollTop;
    if (axes.columns && cell.column >= frozen.columns) {
      const fw = g.columns.start(frozen.columns);
      const most = g.columns.start(cell.column) - fw;
      const least = hw + g.columns.end(cell.column) - width;
      if (x > most) x = most; else if (x < least) x = Math.min(most, least);
    }
    if (axes.rows && cell.row >= frozen.rows) {
      const fh = g.rows.start(frozen.rows);
      const most = g.rows.start(cell.row) - fh;
      const least = headerHeight(z) + g.rows.end(cell.row) - height;
      if (y > most) y = most; else if (y < least) y = Math.min(most, least);
    }
    x = Math.max(0, x); y = Math.max(0, y);
    if (x !== scroller.scrollLeft || y !== scroller.scrollTop) {
      ensureExtent(x, y);
      scroller.scrollLeft = x; scroller.scrollTop = y;
    }
  }

  // ---------- zoom by Ctrl + wheel or a trackpad pinch (which the browser sends as a wheel with Ctrl) ----------
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let exact = controller.zoom;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      // In pixels whatever the device says: a mouse notch is some 50 to 120, a pinch sends many small steps.
      const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
      if (pixels === 0) return;
      if (Math.round(exact) !== controller.zoom) exact = controller.zoom;
      // A notch is one tenth, as a browser zooms; a pinch follows the fingers.
      const factor = Math.abs(pixels) >= 40 ? (pixels < 0 ? 1.1 : 1 / 1.1) : Math.exp(-pixels * 0.01);
      exact = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, exact * factor));
      controller.setZoom(Math.round(exact));
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [controller]);

  // ---------- what the editor asks of the grid ----------
  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      zoomToSelection() {
        const root = rootRef.current;
        if (!root) return;
        const area = controller.zoomArea;
        const at100 = session.geometry(controller.sheetId);
        const wide = Math.max(1, at100.columns.end(area.right) - at100.columns.start(area.left));
        const tall = Math.max(1, at100.rows.end(area.bottom) - at100.rows.start(area.top));
        // Twice: the row numbers' width and the column letters' height change with the zoom.
        let percent = controller.zoom;
        for (let pass = 0; pass < 2; pass += 1) {
          const z = percent / 100;
          const room = { w: root.clientWidth - headerWidth(Math.max(area.bottom + 1, 99), z) - 2, h: root.clientHeight - headerHeight(z) - 2 };
          percent = clampZoom(Math.floor(Math.min(room.w / wide, room.h / tall) * 100));
        }
        const corner = { row: area.top, column: area.left };
        if (percent === controller.zoom) scrollToCorner(corner);
        else { zoomAnchor.current = corner; controller.setZoom(percent); }
      },
      openList() {
        if (controller.edit && !controller.commitEdit(null)) return false;
        const cell = controller.listButtonHere ?? (controller.listHere?.cell ?? null);
        if (!cell) return false;
        reveal(cell, { rows: true, columns: true });
        setNoteHover(null);
        setListOpen({ sheetId: controller.sheetId, ...cell });
        return true;
      },
      openNote() {
        if (controller.edit && !controller.commitEdit(null)) return;
        const at = noteCell(controller.sheet, controller.selection.active.row, controller.selection.active.column);
        reveal(at, { rows: true, columns: true });
        setNoteHover(null);
        setNoteOpen({ sheetId: controller.sheetId, ...at });
      },
    };
    return () => { apiRef.current = null; };
  });

  const onScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    ensureExtent(scroller.scrollLeft, scroller.scrollTop);
    setTip(null);
    setNoteHover(null);
    schedule();
    // The text field follows its cell.
    setScrollTick(tick => tick + 1);
  };

  // ---------- the copied area's moving border ----------
  const marqueeShown = Boolean(controller.marquee && controller.marquee.sheetId === sheetId);
  useEffect(() => {
    if (!marqueeShown || reducedMotion(win)) return;
    // Visibility-owned: the border stops moving while its window is hidden or the person is away.
    const timer = startVisibilityOwnedInterval(() => { marqueeOffset.current = (marqueeOffset.current + 1) % 8; schedule(); }, 90, { ownerWindow: win, runOnResume: false });
    return () => timer.stop();
  }, [marqueeShown, schedule, win]);

  // ---------- pointer ----------
  const local = (event: { clientX: number; clientY: number }) => {
    const box = rootRef.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  /** The edge of a column or row header under the pointer, for resizing. */
  const edgeAt = (view: SheetViewport, x: number, y: number): { axis: 'columns' | 'rows'; index: number } | null => {
    const g = view.geometry, hw = headerWidthRef.current, hh = view.headerHeight;
    if (y < hh && x >= hw) {
      const { column } = view.hit(x, y);
      if (column < 0) return null;
      if (Math.abs(x - (view.x(column) + g.columns.size(column))) <= EDGE) return { axis: 'columns', index: column };
      if (column > 0 && Math.abs(x - view.x(column)) <= EDGE) return { axis: 'columns', index: g.columns.step(column, -1) };
    }
    if (x < hw && y >= hh) {
      const { row } = view.hit(x, y);
      if (row < 0) return null;
      if (Math.abs(y - (view.y(row) + g.rows.size(row))) <= EDGE) return { axis: 'rows', index: row };
      if (row > 0 && Math.abs(y - view.y(row)) <= EDGE) return { axis: 'rows', index: g.rows.step(row, -1) };
    }
    return null;
  };
  /** The filter button under a point (the sheet's filter or a table's): its column, box and table, or null. */
  const filterButtonAt = (view: SheetViewport, x: number, y: number): { column: number; box: { x: number; y: number; w: number; h: number }; table?: string } | null => {
    if (x < headerWidthRef.current || y < view.headerHeight) return null;
    const hit = view.hit(x, y);
    const filter = controller.filterAt(hit.row, hit.column);
    if (!filter || hit.row !== filter.area.top) return null;
    const box = filterButtonBox(view, filter.area.top, hit.column);
    return box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h ? { column: hit.column, box, table: filter.table } : null;
  };
  const focusField = () => {
    if (controller.edit?.source === 'bar') return;
    fieldRef.current?.focus({ preventScroll: true });
  };
  const insideSelection = (cell: Cell) => controller.selection.ranges.some(area => cell.row >= area.top && cell.row <= area.bottom && cell.column >= area.left && cell.column <= area.right);
  /** The cell under a point, kept inside the cells' part of the grid (for drags past its edge). */
  const cellAt = (view: SheetViewport, x: number, y: number): Cell => {
    const root = rootRef.current!;
    const hit = view.hit(Math.max(headerWidthRef.current + 1, Math.min(root.clientWidth - 1, x)), Math.max(view.headerHeight + 1, Math.min(root.clientHeight - 1, y)));
    return { row: Math.max(0, hit.row), column: Math.max(0, hit.column) };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 2) return;
    const point = local(event);
    const view = viewport();
    // Focusing the cells closes an open note box, which keeps what was written.
    focusField();
    setTip(null);
    setNoteHover(null);
    const add = mac ? event.metaKey : event.ctrlKey;
    const hit = view.hit(point.x, point.y);
    // A right-click, or a Control-click on a Mac, selects what is under it (unless it is selected already) for the menu.
    if (event.button === 2 || (mac && event.ctrlKey)) {
      // While a cell is being written the click neither points nor opens the menu.
      if (controller.edit) return;
      const range = controller.range;
      if (point.y < view.headerHeight && point.x >= headerWidthRef.current && hit.column >= 0) {
        if (!(controller.isWholeColumns(range) && hit.column >= range.left && hit.column <= range.right)) controller.selectColumns(hit.column, hit.column);
      } else if (point.x < headerWidthRef.current && point.y >= view.headerHeight && hit.row >= 0) {
        if (!(controller.isWholeRows(range) && hit.row >= range.top && hit.row <= range.bottom)) controller.selectRows(hit.row, hit.row);
      } else if (hit.row >= 0 && hit.column >= 0 && !insideSelection(hit)) controller.select(hit);
      return;
    }
    // The button on a list cell opens its list (a second click closes it).
    const listCell = controller.listButtonHere;
    if (listCell) {
      const box = listButtonBox(view, geometry.mergeAt(listCell.row, listCell.column) ?? { top: listCell.row, left: listCell.column, bottom: listCell.row, right: listCell.column });
      if (box && point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) {
        event.preventDefault();
        const open = listOpen && listOpen.sheetId === controller.sheetId && listOpen.row === listCell.row && listOpen.column === listCell.column;
        setListOpen(open ? null : { sheetId: controller.sheetId, ...listCell });
        return;
      }
    }
    const button = !controller.edit && onFilterMenu ? filterButtonAt(view, point.x, point.y) : null;
    if (button) {
      // The selection stays where it is (both suites); the menu opens under the button.
      const root = rootRef.current!.getBoundingClientRect();
      onFilterMenu!(button.column, { clientX: root.left + button.box.x + button.box.w, clientY: root.top + button.box.y + button.box.h + 2 }, button.table);
      return;
    }
    if (event.pointerType !== 'touch' && handleAt(view, point.x, point.y)) {
      dragRef.current = { kind: 'fill', source: controller.range, target: controller.range };
      pointerRef.current = point;
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const edge = edgeAt(view, point.x, point.y);
    if (edge) {
      const g = view.geometry;
      const sizeNow = edge.axis === 'columns' ? g.columns.size(edge.index) : g.rows.size(edge.index);
      dragRef.current = { kind: 'resize', axis: edge.axis, index: edge.index, origin: edge.axis === 'columns' ? point.x : point.y, size: sizeNow, now: sizeNow };
      event.currentTarget.setPointerCapture(event.pointerId);
      showGuide(dragRef.current);
      return;
    }
    if (point.x < headerWidthRef.current && point.y < view.headerHeight) { controller.selectAll(); return; }
    if (event.pointerType === 'touch') {
      if (hit.row >= 0 && hit.column >= 0) { controller.select(hit); if (controller.painter) controller.paintFormats(); }
      return;
    }
    if (point.y < view.headerHeight) {
      controller.selectColumns(hit.column, hit.column, { extend: event.shiftKey, add });
      dragRef.current = { kind: 'columns', from: event.shiftKey ? controller.selection.active.column : hit.column, add };
    } else if (point.x < headerWidthRef.current) {
      controller.selectRows(hit.row, hit.row, { extend: event.shiftKey, add });
      dragRef.current = { kind: 'rows', from: event.shiftKey ? controller.selection.active.row : hit.row, add };
    } else {
      controller.select(hit, { extend: event.shiftKey, add });
      dragRef.current = { kind: 'cells' };
    }
    pointerRef.current = point;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const dragTo = (point: { x: number; y: number }) => {
    const drag = dragRef.current;
    if (!drag) return;
    const view = viewport();
    const cell = cellAt(view, point.x, point.y);
    if (drag.kind === 'fill') {
      const target = fillTarget(drag.source, cell);
      if (!sameArea(target, drag.target)) { drag.target = target; schedule(); }
    } else if (drag.kind === 'cells') {
      const current = controller.edit?.point?.focus ?? controller.selection.focus;
      if (current.row !== cell.row || current.column !== cell.column) controller.select(cell, { extend: true });
    } else if (drag.kind === 'columns') {
      if (controller.range.right !== Math.max(drag.from, cell.column) || controller.range.left !== Math.min(drag.from, cell.column)) controller.selectColumns(drag.from, cell.column, { last: true });
    } else if (drag.kind === 'rows') {
      if (controller.range.bottom !== Math.max(drag.from, cell.row) || controller.range.top !== Math.min(drag.from, cell.row)) controller.selectRows(drag.from, cell.row, { last: true });
    }
  };
  /** While a drag is past the edge, the grid scrolls towards the pointer, faster the further it is. */
  const autoScroll = useCallback(() => {
    autoScrollRef.current = 0;
    const drag = dragRef.current, point = pointerRef.current, scroller = scrollerRef.current, root = rootRef.current;
    if (!drag || drag.kind === 'resize' || !point || !scroller || !root) return;
    const view = viewport();
    const left = headerWidthRef.current + view.frozenWidth, top = view.headerHeight + view.frozenHeight;
    const dx = drag.kind === 'rows' ? 0 : point.x < left ? point.x - left : point.x > root.clientWidth ? point.x - root.clientWidth : 0;
    const dy = drag.kind === 'columns' ? 0 : point.y < top ? point.y - top : point.y > root.clientHeight ? point.y - root.clientHeight : 0;
    if (!dx && !dy) return;
    const speed = (d: number) => Math.sign(d) * Math.min(80, 4 + Math.abs(d) * 0.6);
    const x = Math.max(0, scroller.scrollLeft + speed(dx)), y = Math.max(0, scroller.scrollTop + speed(dy));
    ensureExtent(x, y);
    scroller.scrollLeft = x; scroller.scrollTop = y;
    dragTo(point);
    autoScrollRef.current = win.requestAnimationFrame(autoScroll);
  }, [viewport, ensureExtent, win]);
  useEffect(() => () => { if (autoScrollRef.current) win.cancelAnimationFrame(autoScrollRef.current); }, [win]);

  const showGuide = (drag: Extract<Drag, { kind: 'resize' }>) => {
    const view = viewport();
    const start = drag.axis === 'columns' ? view.x(drag.index) : view.y(drag.index);
    // Sizes are said at 100 %, as the sheet keeps them.
    const at100 = Math.round(drag.now / (controller.zoom / 100));
    const text = drag.axis === 'columns' ? `Width: ${at100} pixels` : `Height: ${at100} pixels`;
    setGuide({ axis: drag.axis, at: start + drag.now, text });
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const point = local(event);
    const drag = dragRef.current;
    if (drag?.kind === 'resize') {
      const delta = (drag.axis === 'columns' ? point.x : point.y) - drag.origin;
      const z = controller.zoom / 100;
      drag.now = Math.max(Math.max(2, 8 * z), Math.min((drag.axis === 'columns' ? 2000 : 1200) * z, drag.size + delta));
      showGuide(drag);
      return;
    }
    if (drag) {
      pointerRef.current = point;
      dragTo(point);
      if (!autoScrollRef.current) autoScrollRef.current = win.requestAnimationFrame(autoScroll);
      return;
    }
    // Hover: the resize cursor on header edges, and what the engine says about a cell after a short rest.
    const view = viewport();
    const edge = edgeAt(view, point.x, point.y);
    const scroller = scrollerRef.current;
    const overButton = Boolean(filterButtonAt(view, point.x, point.y));
    if (scroller) scroller.style.cursor = edge ? (edge.axis === 'columns' ? 'col-resize' : 'row-resize') : overButton ? 'default' : handleAt(view, point.x, point.y) ? 'crosshair' : point.x > headerWidthRef.current && point.y > view.headerHeight ? (controller.painter ? 'copy' : 'cell') : 'default';
    win.clearTimeout(tipTimer.current);
    const hit = view.hit(point.x, point.y);
    if (tip) setTip(null);
    // A note stays shown while the pointer is on its cell (or merged area); it goes when the pointer leaves.
    const noted = hit.row >= 0 && hit.column >= 0 && !edge ? noteCell(controller.sheet, hit.row, hit.column) : null;
    if (noteHover && (!noted || noted.row !== noteHover.row || noted.column !== noteHover.column)) setNoteHover(null);
    if (hit.row < 0 || hit.column < 0 || edge) return;
    tipTimer.current = win.setTimeout(() => {
      if (noted && controller.noteAt(noted.row, noted.column)) setNoteHover(noted);
      const result = session.engine.result(controller.sheetId, hit.row, hit.column);
      const box = view.rect(view.geometry.mergeAt(hit.row, hit.column) ?? { top: hit.row, left: hit.column, bottom: hit.row, right: hit.column });
      const text = result?.reason ?? result?.note;
      if (text) { setTip({ x: box.x + Math.min(box.w, 24), y: box.y + box.h + 4, text: `${cellAddress(hit.row, hit.column)}: ${text}` }); return; }
      // A table column's name: what the column means to the other features.
      const meaning = controller.meaningAt(hit.row, hit.column);
      if (meaning) setTip({ x: box.x + Math.min(box.w, 24), y: box.y + box.h + 4, text: meaning });
    }, 300);
  };
  const onPointerLeave = () => { win.clearTimeout(tipTimer.current); if (tip) setTip(null); if (noteHover) setNoteHover(null); };
  useEffect(() => () => win.clearTimeout(tipTimer.current), [win]);

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    pointerRef.current = null;
    if (autoScrollRef.current) { win.cancelAnimationFrame(autoScrollRef.current); autoScrollRef.current = 0; }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (drag?.kind === 'fill') {
      // The toggle key swaps a series and copies: Option on a Mac, Ctrl elsewhere (both suites).
      if (!sameArea(drag.source, drag.target)) controller.fillTo(drag.target, mac ? event.altKey : event.ctrlKey);
      schedule();
    }
    // Copying formatting: the cells just selected take the look picked up.
    if ((drag?.kind === 'cells' || drag?.kind === 'rows' || drag?.kind === 'columns') && controller.painter) controller.paintFormats();
    if (drag?.kind === 'resize') {
      setGuide(null);
      if (Math.round(drag.now) !== Math.round(drag.size)) {
        const targets = controller.resizeTargets(drag.axis, drag.index);
        // The drag is in pixels at this zoom; the sheet keeps sizes at 100 %.
        const at100 = drag.now / (controller.zoom / 100);
        if (drag.axis === 'columns') controller.resizeColumns(targets, at100);
        else controller.resizeRows(targets, Math.round((at100 * 72) / 96 * 100) / 100);
      }
    }
    revealed.current = '';
  };

  /** Double-click: a header edge fits the columns to their content, or the rows to their text; a cell opens for
   * writing. */
  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const point = local(event);
    const view = viewport();
    const edge = edgeAt(view, point.x, point.y);
    if (edge?.axis === 'columns') { fitColumns(controller.resizeTargets('columns', edge.index)); return; }
    if (edge?.axis === 'rows') { controller.resizeRows(controller.resizeTargets('rows', edge.index), undefined); return; }
    if (point.x > headerWidthRef.current && point.y > view.headerHeight && !controller.edit) { controller.beginEdit({ mode: 'edit' }); focusField(); }
  };
  const fitColumns = (columns: number[]) => {
    const id = controller.sheetId, shown = controller.sheet, doc = session.doc;
    const wanted = new Set(columns.slice(0, 500));
    const widest = new Map<number, number>();
    const consider = (row: number, column: number, style: CellStyle | undefined) => {
      const value = session.value(id, row, column);
      if (value === undefined || value === null || value === '') return;
      const shownText = shownCell(storedToScalar(value), style, 255).text;
      const font = cellFont(doc, style).css;
      const width = Math.max(...shownText.split('\n').map(line => measure(font, line)));
      widest.set(column, Math.max(widest.get(column) ?? 0, width));
    };
    let scanned = 0;
    for (const [address, cell] of Object.entries(shown.cells)) {
      if (++scanned > 400_000) break;
      const at = parseAddress(address);
      if (!at || !wanted.has(at.column) || session.geometry(id).mergeAt(at.row, at.column)) continue;
      const s = cell.s ?? lineStyle(shown, at.row, at.column);
      consider(at.row, at.column, s ? doc.styles[s] : undefined);
    }
    for (const key of session.engine.sheetResults(id).keys()) {
      const row = Math.floor(key / MAX_COLUMNS), column = key % MAX_COLUMNS;
      if (!wanted.has(column) || shown.cells[cellAddress(row, column)]) continue;
      const s = lineStyle(shown, row, column);
      consider(row, column, s ? doc.styles[s] : undefined);
    }
    const sizes = new Map<number, number>();
    for (const column of wanted) sizes.set(column, widest.has(column) ? Math.ceil(widest.get(column)! + PAD * 2 + 4) : 64);
    controller.fitColumns(sizes);
  };

  // ---------- the text field ----------
  const view = useMemo(() => new SheetViewport(geometry, freeze, { x: scrollerRef.current?.scrollLeft ?? 0, y: scrollerRef.current?.scrollTop ?? 0 }, size.width, size.height, headerWidthRef.current, headerHeight(zoom)),
    // The scroll position, the size and the zoom move the field.
    [geometry, freeze, size, scrollTick, controllerVersion, zoom]);
  const active = controller.selection.active;
  const fieldCell = edit && edit.sheetId === sheetId ? { row: edit.row, column: edit.column } : active;
  const fieldArea = geometry.mergeAt(fieldCell.row, fieldCell.column) ?? { top: fieldCell.row, left: fieldCell.column, bottom: fieldCell.row, right: fieldCell.column };
  const cellBox = view.rect(fieldArea);
  const fieldCellData = sheet.cells[cellAddress(fieldCell.row, fieldCell.column)];
  const fieldStyleIndex = fieldCellData?.s ?? lineStyle(sheet, fieldCell.row, fieldCell.column);
  const fieldStyle = fieldStyleIndex ? session.doc.styles[fieldStyleIndex] : undefined;
  const font = cellFont(session.doc, fieldStyle, zoom);
  const pad = zoom === 1 ? PAD : Math.max(1, Math.round(PAD * zoom));
  const writing = Boolean(edit && edit.sheetId === sheetId);
  let box = { x: cellBox.x, y: cellBox.y, w: cellBox.w, h: cellBox.h };
  // The field spaces lines as the grid paints them (the row's line height), so text keeps its place when writing starts.
  const lineHeight = Math.max(Math.round(font.px * 1.25), linePixels(fieldStyle?.font?.size ?? (session.doc.font ?? DEFAULT_FONT).size) * zoom);
  if (writing && edit) {
    const room = Math.max(cellBox.w, size.width - cellBox.x - 2);
    const widest = Math.max(...edit.text.split('\n').map(line => measure(font.css, line)));
    const width = fieldStyle?.align?.wrap ? cellBox.w : Math.max(cellBox.w, Math.min(room, widest + pad * 2 + 10));
    const lines = wrapLines(edit.text, Math.max(8, width - pad * 2 - 2), text => measure(font.css, text)).length;
    box = { ...box, w: width, h: Math.max(cellBox.h, lines * lineHeight) };
  }
  const fill = fieldStyle?.fill?.color;
  const fieldStyleCss: CSSProperties = {
    left: box.x, top: box.y, width: Math.max(2, box.w), height: Math.max(2, box.h),
    font: font.css, lineHeight: `${lineHeight}px`, paddingTop: 0, paddingBottom: 0,
    ...(zoom === 1 ? {} : { paddingLeft: pad, paddingRight: pad }),
    color: readableText(fieldStyle?.font?.color, fill, theme),
    caretColor: readableText(fieldStyle?.font?.color, fill, theme),
    background: fill ?? theme.surface,
  };
  const formula = writing && edit!.text.startsWith('=') && references.pieces.length > 0;

  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field || !edit || edit.source !== 'cell') return;
    const doc = field.ownerDocument;
    if (doc.activeElement !== field) return;
    if (field.selectionStart === field.selectionEnd && field.selectionEnd !== edit.caret) field.setSelectionRange(edit.caret, edit.caret);
  });

  const onFieldKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const view = viewport();
    const page = Math.max(1, Math.floor((size.height - view.headerHeight - view.frozenHeight) / Math.max(8, view.geometry.rows.base)) - 1);
    if (onKey(event.nativeEvent, page)) { event.preventDefault(); event.stopPropagation(); }
  };
  const onFieldChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    const caret = event.target.selectionStart ?? value.length;
    if (!controller.edit) { if (value) controller.beginEdit({ text: value }); return; }
    controller.setEditText(value, caret);
  };
  const onFieldSelect = (event: React.SyntheticEvent<HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    if (controller.edit && field.selectionStart === field.selectionEnd) controller.setCaret(field.selectionStart);
  };
  const onCompositionStart = () => { if (!controller.edit) controller.beginEdit({ text: '' }); };
  const onCopy = (event: React.ClipboardEvent<HTMLTextAreaElement>, cut: boolean) => {
    if (controller.edit) return;
    event.preventDefault();
    const payload = controller.copy(cut);
    if (!payload) return;
    event.clipboardData.setData('text/plain', payload.text);
    event.clipboardData.setData('text/html', payload.html);
  };
  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (controller.edit) return;
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    const html = event.clipboardData.getData('text/html');
    const Parser = (win as Window & typeof globalThis).DOMParser;
    const cells = html && !html.includes('data-source="gods-eye-sheet"') ? htmlTableCells(html, source => new Parser().parseFromString(source, 'text/html')) : null;
    controller.paste({ text, html, cells: cells ?? undefined });
  };
  const onFieldFocus = () => { if (controller.edit && controller.edit.source !== 'cell' && controller.edit.sheetId === controller.sheetId) controller.editFrom('cell'); };
  const onFieldPointerDown = () => {
    // A click inside the text being written places the caret there: arrows now move the caret (Edit mode).
    if (controller.edit?.mode === 'enter') controller.toggleEditMode();
  };

  // ---------- what a screen reader hears ----------
  const activeValue = session.value(sheetId, active.row, active.column);
  const activeStyleIndex = sheet.cells[cellAddress(active.row, active.column)]?.s ?? lineStyle(sheet, active.row, active.column);
  const activeNote = controller.noteAt(active.row, active.column);
  const activeInvalid = controller.invalidReason(active.row, active.column);
  const ruleHelp = controller.ruleHelpHere;
  const hasList = controller.listButtonHere !== null;
  const spoken = `${cellAddress(active.row, active.column)}${activeValue === undefined || activeValue === null || activeValue === '' ? ', empty' : `, ${shownCell(storedToScalar(activeValue), activeStyleIndex ? session.doc.styles[activeStyleIndex] : undefined, 255).text}`}${activeInvalid ? `, not valid: ${activeInvalid}` : ''}${hasList ? ', has a list: Alt+Down Arrow opens it' : ''}${ruleHelp ? `, ${ruleHelp.title ? `${ruleHelp.title}: ` : ''}${ruleHelp.text}` : ''}${activeNote ? `, note: ${activeNote.text}` : ''}`;

  // ---------- a cell's list and help text ----------
  const activeArea = geometry.mergeAt(active.row, active.column) ?? { top: active.row, left: active.column, bottom: active.row, right: active.column };
  const listTarget = listOpen && listOpen.sheetId === sheetId && !writing && listOpen.row === activeArea.top && listOpen.column === activeArea.left ? listOpen : null;
  const listHere = listTarget ? controller.listHere : null;
  const closeList = useCallback((back: boolean) => {
    setListOpen(null);
    if (back && controller.edit?.source !== 'bar') fieldRef.current?.focus({ preventScroll: true });
  }, [controller, fieldRef]);
  const listCurrent = listHere ? (() => { const value = session.value(sheetId, listHere.cell.row, listHere.cell.column); return value === undefined || value === null || value === '' ? null : shownCell(storedToScalar(value), undefined, 255).text; })() : null;

  // ---------- notes ----------
  const noteTarget = noteOpen && noteOpen.sheetId === sheetId ? noteOpen : null;
  const noteBox = (cell: Cell) => view.rect(geometry.mergeAt(cell.row, cell.column) ?? { top: cell.row, left: cell.column, bottom: cell.row, right: cell.column });
  const hoverNote = noteHover && !writing && !(noteTarget && noteTarget.row === noteHover.row && noteTarget.column === noteHover.column) ? controller.noteAt(noteHover.row, noteHover.column) : undefined;
  /** Keeps a note box's text on its own cell (the sheet may have changed since it opened). */
  const noteDone = (target: NoteTarget, text: string, back: boolean) => {
    if (!controller.writeNote(target.row, target.column, text, target.sheetId)) return false;
    setNoteOpen(current => (current && current.sheetId === target.sheetId && current.row === target.row && current.column === target.column ? null : current));
    if (back) focusField();
    return true;
  };

  const listId = `sheet-complete-${session.doc.id}`;
  return (
    <div ref={rootRef} className={`ge-sheet-grid${light ? ' is-light' : ''}`}>
      <canvas ref={canvasRef} className="ge-sheet-canvas" aria-hidden="true" />
      <div
        ref={scrollerRef}
        className="ge-sheet-scroller"
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerLeave}
        onMouseDown={event => event.preventDefault()}
        onDoubleClick={onDoubleClick}
        onContextMenu={event => {
          event.preventDefault();
          if (!onMenu || controller.edit) return;
          const point = local(event);
          const hh = headerHeight(controller.zoom / 100);
          const kind = point.y < hh && point.x >= headerWidthRef.current ? 'columns' : point.x < headerWidthRef.current && point.y >= hh ? 'rows' : 'cells';
          onMenu({ clientX: event.clientX, clientY: event.clientY, kind });
        }}
      >
        <div ref={spacerRef} className="ge-sheet-spacer" />
      </div>
      {sheet.charts?.length ? (
        <Suspense fallback={null}>
          <SheetCharts session={session} sheet={sheet} version={sessionVersion} view={view} zoom={zoom} width={size.width} height={size.height} scroller={scrollerRef} onRelease={focusField} />
        </Suspense>
      ) : null}
      {formula && edit && (
        <div className="ge-sheet-field-mirror" aria-hidden="true" style={{ ...fieldStyleCss, background: fieldStyleCss.background }}>
          {colouredText(edit.text, references.pieces)}
        </div>
      )}
      <textarea
        ref={fieldRef}
        className={`ge-sheet-field${writing ? ' is-writing' : ''}${formula ? ' is-formula' : ''}`}
        style={writing ? { ...fieldStyleCss, ...(formula ? { color: 'transparent', background: 'transparent' } : {}) } : { left: cellBox.x, top: cellBox.y, width: Math.max(2, cellBox.w), height: Math.max(2, cellBox.h) }}
        value={edit ? edit.text : ''}
        onChange={onFieldChange}
        onKeyDown={onFieldKeyDown}
        onSelect={onFieldSelect}
        onCompositionStart={onCompositionStart}
        onCopy={event => onCopy(event, false)}
        onCut={event => onCopy(event, true)}
        onPaste={onPaste}
        onPointerDown={onFieldPointerDown}
        onFocus={onFieldFocus}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-label={`${label}, cell ${cellAddress(active.row, active.column)}`}
        aria-roledescription="spreadsheet"
        aria-autocomplete="list"
        aria-controls={completion && edit?.source === 'cell' ? listId : undefined}
        aria-activedescendant={completion && edit?.source === 'cell' ? `${listId}-${pick}` : undefined}
        aria-invalid={edit?.problem ? true : undefined}
        wrap="soft"
        rows={1}
      />
      {completion && edit?.source === 'cell' && writing && (
        <CompletionList id={listId} completion={completion} pick={pick} onPick={onPickCompletion} describe={describeFunction} style={{ left: box.x, top: box.y + box.h + 2 }} />
      )}
      {hint && edit?.source === 'cell' && writing && <FormulaHintCard hint={hint} style={hintPlace(box, size)} />}
      {edit?.problem && edit.source === 'cell' && writing && (
        <div className="ge-sheet-problem" role="alert" style={{ left: box.x, top: box.y + box.h + 2 }}>{edit.problem}</div>
      )}
      {guide && (
        <>
          <div className={`ge-sheet-guide is-${guide.axis}`} style={guide.axis === 'columns' ? { left: guide.at - 1 } : { top: guide.at - 1 }} />
          <div className="ge-sheet-tip" style={guide.axis === 'columns' ? { left: guide.at + 6, top: 4 } : { left: 4, top: guide.at + 6 }}>{guide.text}</div>
        </>
      )}
      {tip && <div className="ge-sheet-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
      {hoverNote && noteHover && <NoteCard note={hoverNote} style={notePlace(noteBox(noteHover), size)} />}
      {ruleHelp && !writing && !listTarget && !noteTarget && <RuleHelpCard help={ruleHelp} style={helpPlace(noteBox(active), size)} />}
      {listTarget && listHere && (
        <CellListPopup
          key={`${listTarget.sheetId}:${listTarget.row}:${listTarget.column}`}
          id={`sheet-list-${session.doc.id}`}
          address={cellAddress(listTarget.row, listTarget.column)}
          items={listHere.items}
          current={listCurrent}
          style={listPlace(noteBox(listTarget), size)}
          onChoose={item => { controller.chooseListItem(item); closeList(true); }}
          onClose={closeList}
        />
      )}
      {noteTarget && (
        <NoteBox
          key={`${noteTarget.sheetId}:${noteTarget.row}:${noteTarget.column}`}
          address={cellAddress(noteTarget.row, noteTarget.column)}
          note={controller.noteAt(noteTarget.row, noteTarget.column)}
          style={notePlace(noteBox(noteTarget), size, 200)}
          onDone={(text, back) => noteDone(noteTarget, text, back)}
          onDelete={() => noteDone(noteTarget, '', true)}
        />
      )}
      <div className="ge-sheet-spoken" aria-live="polite">{writing ? hint?.spoken ?? '' : spoken}</div>
    </div>
  );
}

function colouredText(text: string, pieces: Array<{ at: number; end: number; color: string }>) {
  const out: React.ReactNode[] = [];
  let at = 0;
  pieces.forEach((piece, index) => {
    if (piece.at > at) out.push(text.slice(at, piece.at));
    out.push(<span key={index} style={{ color: piece.color }}>{text.slice(piece.at, piece.end)}</span>);
    at = piece.end;
  });
  out.push(text.slice(at));
  // A last empty line still takes its height, as in the text field.
  if (text.endsWith('\n')) out.push(' ');
  return out;
}

/** The functions that start with the name being typed; the chosen one's description below them, as both suites show it. */
export function CompletionList({ id, completion, pick, onPick, describe, style }: { id: string; completion: Completion; pick: number; onPick(name: string): void; describe?(name: string): string | null; style?: CSSProperties }) {
  const picked = completion.items[Math.min(pick, completion.items.length - 1)];
  const about = picked ? describe?.(picked) ?? null : null;
  return (
    <div className="ge-sheet-complete" style={style}>
      <ul id={id} role="listbox" aria-label={completion.defined?.length ? 'Names and functions' : 'Functions'}>
        {completion.items.map((name, index) => (
          <li
            key={name}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === pick}
            aria-describedby={index === pick && about ? `${id}-about` : undefined}
            className={index === pick ? 'is-picked' : undefined}
            onMouseDown={event => { event.preventDefault(); onPick(name); }}
          >
            <strong>{name.slice(0, completion.prefix.length)}</strong>{name.slice(completion.prefix.length)}
          </li>
        ))}
      </ul>
      {about && <p id={`${id}-about`} className="ge-sheet-complete-about">{about}</p>}
    </div>
  );
}

/** Under the cell, or above it when the cell is near the bottom of the grid; inside the grid's width. */
function hintPlace(box: { x: number; y: number; w: number; h: number }, size: { width: number; height: number }): CSSProperties {
  const left = Math.max(4, Math.min(box.x, size.width - HINT_WIDTH - 4));
  const below = size.height - (box.y + box.h);
  return below < 96 && box.y > below ? { left, top: box.y - 2, transform: 'translateY(-100%)' } : { left, top: box.y + box.h + 2 };
}
const HINT_WIDTH = 420;

/** The argument hint: the function's syntax with the argument at the caret marked, and what that argument is. It never
 * takes the pointer, so the cells under it can still be clicked into the formula. A screen reader hears `hint.spoken`. */
export function FormulaHintCard({ hint, style }: { hint: FormulaHint; style?: CSSProperties }) {
  return (
    <div className="ge-sheet-hint" style={style} aria-hidden="true" data-function={hint.name}>
      <div className="ge-sheet-hint-syntax">
        {hint.segments.map((segment, index) => <span key={index} className={`is-${segment.kind}`}>{segment.text}</span>)}
      </div>
      {hint.tooMany ? <p className="ge-sheet-hint-note is-warning">{hint.tooMany}</p>
        : hint.current ? <p className="ge-sheet-hint-note"><b>{hint.current.name}</b>{hint.current.about}</p>
          : <p className="ge-sheet-hint-note">{hint.summary}</p>}
    </div>
  );
}

