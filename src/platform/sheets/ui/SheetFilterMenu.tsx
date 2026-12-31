import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDownAZ, ArrowDownZA } from 'lucide-react';
import { useOwnerWindow } from '../../windows/ownerWindow';
import type { ColumnMeaning } from '../../datasets/shared/datasetMeanings';
import type { SheetController } from '../client/sheetController';
import type { FilterCondition, FilterRule } from '../shared/sheetDocument';
import { sameColumnMeaning } from '../shared/sheetMeanings';
import { columnName } from '../shared/formula/values';
import { SheetMeaningFields, choiceOf } from './SheetMeaningFields';

/** A column's filter (F-407 C1c-3): sort the filter's rows by it, keep the rows that pass a test (one or two, joined by
 * And or Or), or keep the rows whose value is ticked. A row is shown when it passes the test and its value is ticked;
 * the other columns' rules apply as well. In a table (C1d-2) it also says what the column means to the other features:
 * the app's suggestion until the person keeps or changes it. Nothing changes until Apply, as one step to undo; Esc or
 * Cancel leave the column as it was. */

type Kind = FilterCondition['kind'] | 'none';
type Draft = { kind: Kind; text: string; text2: string; count: string; percent: boolean };

/** The tests in the order people look for them: empty, text, numbers and dates, then the column's own figures. */
export const FILTER_TESTS: Array<{ kind: Kind; label: string; needs?: 'text' | 'value' | 'two' | 'count' }> = [
  { kind: 'none', label: 'No test' },
  { kind: 'empty', label: 'Is empty' },
  { kind: 'notEmpty', label: 'Is not empty' },
  { kind: 'contains', label: 'Text contains', needs: 'text' },
  { kind: 'notContains', label: 'Text does not contain', needs: 'text' },
  { kind: 'startsWith', label: 'Text starts with', needs: 'text' },
  { kind: 'endsWith', label: 'Text ends with', needs: 'text' },
  { kind: 'textIs', label: 'Text is exactly', needs: 'text' },
  { kind: 'eq', label: 'Is equal to', needs: 'value' },
  { kind: 'ne', label: 'Is not equal to', needs: 'value' },
  { kind: 'gt', label: 'Is greater than', needs: 'value' },
  { kind: 'ge', label: 'Is greater than or equal to', needs: 'value' },
  { kind: 'lt', label: 'Is less than', needs: 'value' },
  { kind: 'le', label: 'Is less than or equal to', needs: 'value' },
  { kind: 'between', label: 'Is between', needs: 'two' },
  { kind: 'notBetween', label: 'Is not between', needs: 'two' },
  { kind: 'top', label: 'Is in the top', needs: 'count' },
  { kind: 'bottom', label: 'Is in the bottom', needs: 'count' },
  { kind: 'aboveAverage', label: 'Is above average' },
  { kind: 'belowAverage', label: 'Is below average' },
];
const needsOf = (kind: Kind) => FILTER_TESTS.find(test => test.kind === kind)?.needs;
/** The most values listed at once; a search finds the rest. */
export const FILTER_LIST_LIMIT = 500;

const emptyDraft = (): Draft => ({ kind: 'none', text: '', text2: '', count: '10', percent: false });
function draftOf(condition: FilterCondition | undefined): Draft {
  const draft = emptyDraft();
  if (!condition) return draft;
  draft.kind = condition.kind;
  if ('text' in condition) draft.text = condition.text;
  if ('value' in condition) draft.text = condition.value;
  if ('value2' in condition) draft.text2 = condition.value2;
  if ('count' in condition) { draft.count = String(condition.count); draft.percent = Boolean(condition.percent); }
  return draft;
}
/** A test from what was typed, or a reason it cannot be one yet. */
export function conditionOf(draft: Draft): FilterCondition | { problem: string } | null {
  const needs = needsOf(draft.kind);
  if (draft.kind === 'none') return null;
  if (needs === 'text') return draft.text ? { kind: draft.kind as 'contains', text: draft.text } : { problem: 'Type the text to look for.' };
  if (needs === 'value') return draft.text.trim() ? { kind: draft.kind as 'eq', value: draft.text.trim() } : { problem: 'Type the value to compare with.' };
  if (needs === 'two') return draft.text.trim() && draft.text2.trim() ? { kind: draft.kind as 'between', value: draft.text.trim(), value2: draft.text2.trim() } : { problem: 'Type both values.' };
  if (needs === 'count') {
    const count = Number(draft.count);
    if (!Number.isFinite(count) || count <= 0) return { problem: 'Type how many (a number above 0).' };
    if (draft.percent && count > 100) return { problem: 'A percent is at most 100.' };
    return { kind: draft.kind as 'top', count: draft.percent ? count : Math.floor(count), ...(draft.percent ? { percent: true as const } : {}) };
  }
  return { kind: draft.kind } as FilterCondition;
}

type Props = {
  controller: SheetController;
  column: number;
  /** The table whose filter buttons opened it; none for the sheet's filter. */
  table?: string;
  /** Where the menu's top-right corner goes, in the editor's coordinates (under the filter button). */
  at: { x: number; y: number };
  onClose(focusGrid: boolean): void;
};

export function SheetFilterMenu({ controller, column, table, at, onClose }: Props) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  // Read once when the menu opens, so its drafts are measured against what was there.
  const [view] = useState(() => controller.filterOf(table));
  const area = view?.area ?? null;
  const rule: FilterRule | undefined = view?.rules[String(column)];
  const heading = area ? controller.headerTexts({ ...area, left: column, right: column })[0] : '';
  const title = heading ? `${heading} (column ${columnName(column)})` : `Column ${columnName(column)}`;
  // The values the other columns' rules leave, read once when the menu opens.
  const list = useMemo(() => controller.filterValues(column, table), [controller, column, table]);
  // What the column means: kept with the table, or the app's suggestion.
  const [meaningItem] = useState(() => (table ? controller.tableMeanings(table).find(item => item.column === column) ?? null : null));
  const [meaning, setMeaning] = useState<ColumnMeaning | null>(meaningItem?.meaning ?? null);
  const [meaningKept, setMeaningKept] = useState(Boolean(meaningItem?.confirmed));

  const [first, setFirst] = useState<Draft>(() => draftOf(rule?.conditions?.[0]));
  const [second, setSecond] = useState<Draft | null>(() => (rule?.conditions?.[1] ? draftOf(rule.conditions[1]) : null));
  const [any, setAny] = useState(Boolean(rule?.any));
  const [search, setSearch] = useState('');
  // Values are kept by their shown text, ignoring case (as each suite's list groups them).
  const [unticked, setUnticked] = useState<Set<string>>(() => {
    if (!rule?.values) return new Set();
    const kept = new Set(rule.values.map(text => text.toLowerCase()));
    return new Set(list.values.map(item => item.text.toLowerCase()).filter(text => !kept.has(text)));
  });
  const [blanksTicked, setBlanksTicked] = useState(() => (rule?.values ? Boolean(rule.blanks) : true));
  const [problem, setProblem] = useState<string | null>(null);
  // The filter controls as opened: when they are the same at Apply, the rule stays as it is (and is applied again).
  const filterDraft = JSON.stringify([first, second, any, [...unticked].sort(), blanksTicked]);
  const openedDraft = useRef(filterDraft);

  const needle = search.trim().toLowerCase();
  const matching = useMemo(() => (needle ? list.values.filter(item => item.text.toLowerCase().includes(needle)) : list.values), [list, needle]);
  const shown = matching.slice(0, FILTER_LIST_LIMIT);
  const blanksShown = list.blanks > 0 && (!needle || 'blanks'.includes(needle) || '(blanks)'.includes(needle));

  // ---------- placing it inside the editor ----------
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number }>({ left: Math.max(4, at.x - 300), top: at.y, maxHeight: 480 });
  useLayoutEffect(() => {
    const box = ref.current, host = box?.offsetParent as HTMLElement | null;
    if (!box || !host) return;
    const width = box.offsetWidth;
    const left = Math.max(4, Math.min(at.x - width, host.clientWidth - width - 4));
    const room = host.clientHeight - at.y - 6;
    // Below the button when there is room for the tests and a few values; otherwise from the editor's top.
    const top = room >= 320 ? at.y : Math.max(4, host.clientHeight - Math.min(560, host.clientHeight - 8) - 4);
    setPlace({ left, top, maxHeight: Math.max(220, host.clientHeight - top - 6) });
  }, [at.x, at.y]);
  useLayoutEffect(() => { ref.current?.querySelector<HTMLElement>('button, select, input')?.focus({ preventScroll: true }); }, []);
  // A click outside closes it, as a menu does; the grid keeps the keyboard.
  const win = useOwnerWindow();
  useEffect(() => {
    const away = (event: PointerEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) onClose(false); };
    win.document.addEventListener('pointerdown', away, true);
    return () => win.document.removeEventListener('pointerdown', away, true);
  }, [win, onClose]);

  // ---------- keys: Esc closes, Tab stays inside ----------
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type !== 'checkbox') { event.preventDefault(); apply(); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select, input') ?? [])];
    const index = items.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
  };

  const sort = (descending: boolean) => {
    if (!area) return;
    onClose(true);
    controller.sortWith(area, [{ column, descending }], true);
  };
  /** The meaning to keep at Apply: a new choice, or a suggestion the person kept. */
  const meaningToKeep = (): ColumnMeaning | undefined => {
    if (!meaningItem || !meaning || !meaningKept) return undefined;
    return meaningItem.confirmed && sameColumnMeaning(meaning, meaningItem.meaning) ? undefined : meaning;
  };
  const setTicked = (texts: string[], ticked: boolean) => {
    setUnticked(previous => {
      const next = new Set(previous);
      for (const text of texts) { if (ticked) next.delete(text.toLowerCase()); else next.add(text.toLowerCase()); }
      return next;
    });
    setProblem(null);
  };
  const allShownTicked = shown.every(item => !unticked.has(item.text.toLowerCase())) && (!blanksShown || blanksTicked);

  function apply() {
    const kept = meaningToKeep();
    if (filterDraft === openedDraft.current) {
      onClose(true);
      // The rule as it was, applied again to the values now (as both suites do on OK).
      if (table) controller.applyTableColumn(table, column, kept ? { meaning: kept } : {});
      else controller.setFilterRule(column, rule);
      return;
    }
    const tests: FilterCondition[] = [];
    for (const draft of second ? [first, second] : [first]) {
      const made = conditionOf(draft);
      if (!made) continue;
      if ('problem' in made) { setProblem(made.problem); return; }
      tests.push(made);
    }
    const everyValue = unticked.size === 0 && (list.blanks === 0 || blanksTicked);
    let values: string[] | undefined;
    let blanks: true | undefined;
    if (!everyValue) {
      values = list.values.filter(item => !unticked.has(item.text.toLowerCase())).map(item => item.text);
      // Values the other columns' rules hide stay chosen as they were.
      const listed = new Set(list.values.map(item => item.text.toLowerCase()));
      for (const text of rule?.values ?? []) if (!listed.has(text.toLowerCase())) values.push(text);
      blanks = (list.blanks > 0 ? blanksTicked : Boolean(rule?.blanks)) || undefined;
      if (!values.length && !blanks) { setProblem('Tick at least one value, or choose Select all.'); return; }
    }
    const next: FilterRule = {
      ...(values ? { values } : {}), ...(blanks ? { blanks } : {}),
      ...(tests.length ? { conditions: tests } : {}), ...(tests.length > 1 && any ? { any: true as const } : {}),
    };
    onClose(true);
    if (table) controller.applyTableColumn(table, column, { rule: next, ...(kept ? { meaning: kept } : {}) });
    else controller.setFilterRule(column, next);
  }

  const conditionRow = (draft: Draft, change: (next: Draft) => void, label: string) => {
    const needs = needsOf(draft.kind);
    return (
      <div className="ge-sheet-filter-test">
        <select aria-label={label} value={draft.kind} onChange={event => { change({ ...draft, kind: event.target.value as Kind }); setProblem(null); }}>
          {FILTER_TESTS.map(test => <option key={test.kind} value={test.kind}>{test.label}</option>)}
        </select>
        {(needs === 'text' || needs === 'value' || needs === 'two') && (
          <input aria-label={needs === 'two' ? `${label}: from` : `${label}: value`} value={draft.text} placeholder={needs === 'text' ? 'Text' : needs === 'two' ? 'From' : 'Value'} spellCheck={false}
            onChange={event => { change({ ...draft, text: event.target.value }); setProblem(null); }} />
        )}
        {needs === 'two' && (
          <input aria-label={`${label}: to`} value={draft.text2} placeholder="To" spellCheck={false} onChange={event => { change({ ...draft, text2: event.target.value }); setProblem(null); }} />
        )}
        {needs === 'count' && (
          <span className="ge-sheet-filter-count">
            <input aria-label={`${label}: how many`} inputMode="decimal" value={draft.count} onChange={event => { change({ ...draft, count: event.target.value }); setProblem(null); }} />
            <select aria-label={`${label}: items or percent`} value={draft.percent ? 'percent' : 'items'} onChange={event => change({ ...draft, percent: event.target.value === 'percent' })}>
              <option value="items">values</option>
              <option value="percent">percent</option>
            </select>
          </span>
        )}
      </div>
    );
  };

  return (
    <div ref={ref} className="ge-sheet-filter" role="dialog" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}
      style={{ left: place.left, top: place.top, maxHeight: place.maxHeight }}>
      <h2 id={`${id}-title`} className="ge-sheet-filter-title">{title}</h2>
      <div className="ge-sheet-filter-sort">
        <button type="button" onClick={() => sort(false)}><ArrowDownAZ size={14} aria-hidden="true" />Sort A to Z</button>
        <button type="button" onClick={() => sort(true)}><ArrowDownZA size={14} aria-hidden="true" />Sort Z to A</button>
      </div>

      {meaningItem && meaning && (
        <section className="ge-sheet-filter-section" aria-labelledby={`${id}-meaning`}>
          <h3 id={`${id}-meaning`}>This column is</h3>
          <SheetMeaningFields meaning={meaning} label="This column is" idBase={id} onChange={next => { setMeaning(next); setMeaningKept(true); }} />
          {meaningKept ? (
            <p className="ge-sheet-filter-note">{`${choiceOf(meaning)?.hint ?? 'Kept with the table'}.`}</p>
          ) : (
            <p className="ge-sheet-filter-note">
              Suggested from the column’s name and values.{' '}
              <button type="button" className="ge-sheet-filter-link is-inline" onClick={() => setMeaningKept(true)}>Keep it</button>
            </p>
          )}
        </section>
      )}

      <section className="ge-sheet-filter-section" aria-labelledby={`${id}-tests`}>
        <h3 id={`${id}-tests`}>Show rows where the value</h3>
        {conditionRow(first, setFirst, 'Test')}
        {second ? (
          <>
            <div className="ge-sheet-filter-join" role="radiogroup" aria-label="Join the two tests">
              <label><input type="radio" name={`${id}-join`} checked={!any} onChange={() => setAny(false)} />And</label>
              <label><input type="radio" name={`${id}-join`} checked={any} onChange={() => setAny(true)} />Or</label>
              <button type="button" className="ge-sheet-filter-link" onClick={() => { setSecond(null); setProblem(null); }}>Remove the second test</button>
            </div>
            {conditionRow(second, setSecond, 'Second test')}
          </>
        ) : first.kind !== 'none' && (
          <button type="button" className="ge-sheet-filter-link" onClick={() => setSecond(emptyDraft())}>Add a second test</button>
        )}
      </section>

      <section className="ge-sheet-filter-section ge-sheet-filter-values" aria-labelledby={`${id}-values`}>
        <h3 id={`${id}-values`}>Values shown</h3>
        <input className="ge-sheet-filter-search" type="search" aria-label="Search the values" placeholder="Search the values" value={search} spellCheck={false} onChange={event => setSearch(event.target.value)} />
        <div className="ge-sheet-filter-bulk">
          <button type="button" className="ge-sheet-filter-link" disabled={allShownTicked} onClick={() => { setTicked(shown.map(item => item.text), true); if (blanksShown) setBlanksTicked(true); }}>{needle ? 'Tick the values found' : 'Select all'}</button>
          <button type="button" className="ge-sheet-filter-link" onClick={() => { setTicked(shown.map(item => item.text), false); if (blanksShown) setBlanksTicked(false); }}>{needle ? 'Untick the values found' : 'Clear'}</button>
        </div>
        <ul className="ge-sheet-filter-list" aria-label="Values">
          {blanksShown && (
            <li><label><input type="checkbox" checked={blanksTicked} onChange={event => { setBlanksTicked(event.target.checked); setProblem(null); }} /><span className="ge-sheet-filter-value is-blank">(Blanks)</span><span className="ge-sheet-filter-n">{list.blanks.toLocaleString()}</span></label></li>
          )}
          {shown.map(item => (
            <li key={item.text.toLowerCase()}>
              <label>
                <input type="checkbox" checked={!unticked.has(item.text.toLowerCase())} onChange={event => setTicked([item.text], event.target.checked)} />
                <span className="ge-sheet-filter-value">{item.text}</span>
                <span className="ge-sheet-filter-n">{item.count.toLocaleString()}</span>
              </label>
            </li>
          ))}
          {!shown.length && !blanksShown && <li className="ge-sheet-filter-none">{needle ? 'No value has that text.' : 'This column has no values in the rows shown.'}</li>}
        </ul>
        {matching.length > shown.length && <p className="ge-sheet-filter-note">{`The first ${FILTER_LIST_LIMIT.toLocaleString()} of ${matching.length.toLocaleString()} values are listed. Search to find the others.`}</p>}
      </section>

      {problem && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
      <footer className="ge-sheet-filter-foot">
        {rule && <button type="button" className="ge-sheet-filter-link" onClick={() => { onClose(true); controller.setFilterRule(column, undefined, table); }}>Clear this column’s filter</button>}
        <span className="ge-sheet-filter-gap" />
        <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
        <button type="button" className="ge-sheet-filter-button is-primary" onClick={apply}>Apply</button>
      </footer>
    </div>
  );
}
