import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, X } from 'lucide-react';
import { useOwnerWindow } from '../../windows/ownerWindow';
import type { SheetController } from '../client/sheetController';
import { nextHit, replaceReport, type FindHit, type FindOptions, type FindResult } from '../shared/sheetFind';

/** Find and replace (F-407 C1c-3): a panel over the top right of the grid, as in both suites' web apps. Typing finds as
 * you type and moves to the first match from the selected cell; Enter goes to the next match and Shift+Enter to the one
 * before; matches on the sheet are marked. Replace changes the selected match and goes on; Replace all is one undo step
 * and says what it could not change. The search reads what cells show, or formulas when that box is ticked. */

export type FindWithin = 'sheet' | 'selection' | 'workbook';
export type FindSettings = FindOptions & { replacement: string; within: FindWithin };
export const NEW_FIND: FindSettings = { text: '', replacement: '', within: 'sheet', matchCase: false, wholeCell: false, formulas: false, regex: false };
/** Replace all changes at most this many cells at once (as the other large edits), so one step stays undoable. */
const REPLACE_ALL_LIMIT = 200_000;

const optionsOf = (settings: FindSettings): FindOptions =>
  ({ text: settings.text, matchCase: settings.matchCase, wholeCell: settings.wholeCell, formulas: settings.formulas, regex: settings.regex });
const sameHit = (a: FindHit, b: FindHit) => a.sheetId === b.sheetId && a.row === b.row && a.column === b.column;

export type SheetFind = {
  result: FindResult | { problem: string } | null;
  /** The match at the selected cell, or -1. */
  current: number;
  step(backwards: boolean): boolean;
  replaceOne(): void;
  replaceAll(): void;
  report: string | null;
  clearReport(): void;
};

/** The search the panel shows, kept up to date as the sheet changes. Nothing is searched while the panel is closed. */
export function useSheetFind(controller: SheetController, settings: FindSettings, open: boolean, version: number): SheetFind {
  const win = useOwnerWindow();
  const [result, setResult] = useState<FindResult | { problem: string } | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const within = settings.within;
  const selectionKey = within === 'selection' ? JSON.stringify(controller.selection.ranges) : '';
  const searchKey = JSON.stringify([settings.text, settings.matchCase, settings.wholeCell, settings.formulas, settings.regex, within, selectionKey]);
  const lastKey = useRef('');
  const keepSelection = within === 'selection';

  useEffect(() => {
    if (!open) { lastKey.current = ''; return; }
    if (!settings.text) { setResult(null); lastKey.current = searchKey; return; }
    // A short pause lets quick typing finish before the sheet is read; after an edit the count is read again at once.
    const timer = win.setTimeout(() => {
      const found = controller.find(optionsOf(settings), within);
      setResult(found);
      const fresh = lastKey.current !== searchKey;
      lastKey.current = searchKey;
      if (!fresh || 'problem' in found || !found.hits.length) return;
      // A new search moves to the first match from the selected cell (the cell itself when it matches).
      const here = { sheetId: controller.sheetId, ...controller.selection.active };
      if (found.hits.some(hit => sameHit(hit, here))) return;
      const index = nextHit(found.hits, controller.doc.sheets.map(sheet => sheet.id), here);
      controller.goToHit(found.hits[index], keepSelection);
    }, lastKey.current === searchKey ? 0 : 90);
    return () => win.clearTimeout(timer);
    // settings is read through searchKey; version re-reads after edits and computed results.
  }, [open, searchKey, version, controller, win]); // eslint-disable-line react-hooks/exhaustive-deps

  const hits = result && !('problem' in result) ? result.hits : [];
  const active = controller.selection.active;
  const current = hits.findIndex(hit => hit.sheetId === controller.sheetId && hit.row === active.row && hit.column === active.column);

  const step = (backwards: boolean): boolean => {
    if (!hits.length) return false;
    const here = { sheetId: controller.sheetId, ...controller.selection.active };
    controller.goToHit(hits[nextHit(hits, controller.doc.sheets.map(sheet => sheet.id), here, backwards)], keepSelection);
    return true;
  };
  const replaceOne = () => {
    if (!hits.length) return;
    // As in both suites: Replace first goes to a match, then changes the one selected.
    if (current < 0) { step(false); return; }
    const outcome = controller.replace([hits[current]], optionsOf(settings), settings.replacement);
    if ('problem' in outcome) { setReport(outcome.problem); return; }
    setReport(outcome.changed ? null : replaceReport(outcome));
    step(false);
  };
  const replaceAll = () => {
    const found = controller.find(optionsOf(settings), within, REPLACE_ALL_LIMIT);
    if ('problem' in found) { setReport(found.problem); return; }
    if (found.more) { setReport(`More than ${REPLACE_ALL_LIMIT.toLocaleString('en-US')} cells match: replace them in parts (select an area and choose Selection).`); return; }
    const outcome = controller.replace(found.hits, optionsOf(settings), settings.replacement);
    setReport('problem' in outcome ? outcome.problem : replaceReport(outcome, found.hidden));
  };
  return { result, current, step, replaceOne, replaceAll, report, clearReport: () => setReport(null) };
}

type Props = {
  controller: SheetController;
  find: SheetFind;
  settings: FindSettings;
  onSettings(next: FindSettings): void;
  replace: boolean;
  onReplace(open: boolean): void;
  /** Changes each time Find is asked for again, so the text is selected again. */
  focusToken: number;
  mac: boolean;
  /** Where the grid starts in the editor: the panel sits just below its top edge. */
  top: number;
  onClose(): void;
};

export function SheetFindPanel({ controller, find, settings, onSettings, replace, onReplace, focusToken, mac, top, onClose }: Props) {
  const findRef = useRef<HTMLInputElement | null>(null);
  const replaceRef = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => { findRef.current?.focus({ preventScroll: true }); findRef.current?.select(); }, [focusToken]);
  const change = (part: Partial<FindSettings>) => { onSettings({ ...settings, ...part }); find.clearReport(); };
  const selectionIsArea = controller.selectionIsArea;

  const result = find.result;
  const problem = result && 'problem' in result ? result.problem : null;
  const found = result && !('problem' in result) ? result : null;
  const count = useMemo(() => {
    if (!settings.text || !found) return '';
    const total = found.hits.length;
    if (!total) return 'No matches';
    const all = found.more ? `more than ${total.toLocaleString('en-US')}` : total.toLocaleString('en-US');
    return find.current >= 0 ? `${(find.current + 1).toLocaleString('en-US')} of ${all}` : `${found.more ? 'More than ' + total.toLocaleString('en-US') : all} ${total === 1 && !found.more ? 'match' : 'matches'}`;
  }, [settings.text, found, find.current]); // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenNote = found && found.hidden > 0
    ? `${found.hidden.toLocaleString('en-US')} more in hidden rows, columns or sheets (not shown).`
    : null;
  const nextKey = mac ? '⌘G' : 'F3';
  const previousKey = mac ? '⇧⌘G' : 'Shift+F3';

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    const again = (mac && event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'g') || (!mac && event.key === 'F3');
    if (again) { event.preventDefault(); find.step(event.shiftKey); return; }
    if ((mac ? event.metaKey : event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); findRef.current?.select(); return; }
    if (event.key === 'Enter' && target === findRef.current) { event.preventDefault(); event.stopPropagation(); find.step(event.shiftKey); return; }
    if (event.key === 'Enter' && target === replaceRef.current) { event.preventDefault(); event.stopPropagation(); find.replaceOne(); }
  };

  return (
    <div className="ge-sheet-find" role="search" aria-label="Find and replace" style={{ top }} onKeyDown={onKeyDown}>
      <div className="ge-sheet-find-row">
        <button type="button" className="ge-sheet-find-icon" aria-expanded={replace} aria-label={replace ? 'Hide replace' : 'Show replace'}
          title={replace ? 'Hide replace' : `Show replace (${mac ? '⇧⌘H' : 'Ctrl+H'})`} onClick={() => onReplace(!replace)}>
          {replace ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <input ref={findRef} type="text" className="ge-sheet-find-input" aria-label="Find" placeholder="Find" value={settings.text} spellCheck={false}
          aria-invalid={problem ? true : undefined} onChange={event => change({ text: event.target.value })} />
        <span className="ge-sheet-find-count" aria-live="polite">{count}</span>
        <button type="button" className="ge-sheet-find-icon" aria-label="Previous match" title={`Previous match (Shift+Enter, ${previousKey})`} disabled={!found?.hits.length} onClick={() => find.step(true)}><ChevronUp size={15} /></button>
        <button type="button" className="ge-sheet-find-icon" aria-label="Next match" title={`Next match (Enter, ${nextKey})`} disabled={!found?.hits.length} onClick={() => find.step(false)}><ChevronDown size={15} /></button>
        <button type="button" className="ge-sheet-find-icon" aria-label="Close find" title="Close (Esc)" onClick={onClose}><X size={14} /></button>
      </div>
      {replace && (
        <div className="ge-sheet-find-row is-replace">
          <input ref={replaceRef} type="text" className="ge-sheet-find-input" aria-label="Replace with" placeholder="Replace with" value={settings.replacement} spellCheck={false}
            onChange={event => change({ replacement: event.target.value })} />
          <button type="button" className="ge-sheet-filter-button" disabled={!found?.hits.length} onClick={find.replaceOne}>Replace</button>
          <button type="button" className="ge-sheet-filter-button" disabled={!found?.hits.length} onClick={find.replaceAll}>Replace all</button>
        </div>
      )}
      <div className="ge-sheet-find-options">
        <select aria-label="Look in" value={settings.within} onChange={event => change({ within: event.target.value as FindWithin })}>
          <option value="sheet">This sheet</option>
          <option value="selection" disabled={!selectionIsArea && settings.within !== 'selection'}>The selection</option>
          <option value="workbook">All sheets</option>
        </select>
        <label><input type="checkbox" checked={Boolean(settings.matchCase)} onChange={event => change({ matchCase: event.target.checked })} />Match case</label>
        <label><input type="checkbox" checked={Boolean(settings.wholeCell)} onChange={event => change({ wholeCell: event.target.checked })} />Whole cell</label>
        <label><input type="checkbox" checked={Boolean(settings.formulas)} onChange={event => change({ formulas: event.target.checked })} />Search in formulas</label>
        <label><input type="checkbox" checked={Boolean(settings.regex)} onChange={event => change({ regex: event.target.checked })} />Regular expression</label>
      </div>
      {problem && settings.text && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
      {hiddenNote && <p className="ge-sheet-find-note">{hiddenNote}</p>}
      {find.report && <p className="ge-sheet-find-report" role="status">{find.report}</p>}
    </div>
  );
}
