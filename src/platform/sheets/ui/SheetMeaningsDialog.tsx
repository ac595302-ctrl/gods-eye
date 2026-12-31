import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { ColumnMeaning } from '../../datasets/shared/datasetMeanings';
import type { SheetController } from '../client/sheetController';
import { sameColumnMeaning } from '../shared/sheetMeanings';
import { SheetMeaningFields } from './SheetMeaningFields';

/** What each column of a table means to the other features (F-407 C1d-2, Data > Table > Column meanings): every
 * column with the meaning kept for it or the app's suggestion, to check in one place. Keeping them keeps every meaning
 * shown, as one step to undo; Cancel keeps nothing. */

/** At most this many columns are listed; a column's own menu sets the others. */
const SHOWN_COLUMNS = 200;

export function SheetMeaningsDialog({ controller, table, onClose }: { controller: SheetController; table: string; onClose(focusGrid: boolean): void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const [items] = useState(() => controller.tableMeanings(table));
  const [drafts, setDrafts] = useState<ColumnMeaning[]>(() => items.map(item => item.meaning));
  useLayoutEffect(() => { ref.current?.querySelector<HTMLElement>('select')?.focus({ preventScroll: true }); }, []);

  const shown = items.slice(0, SHOWN_COLUMNS);
  // Kept at Apply: each shown column that is still a suggestion, or whose meaning was changed.
  const changes = shown.flatMap((item, index) => (!item.confirmed || !sameColumnMeaning(drafts[index], item.meaning) ? [[item.name, drafts[index]] as const] : []));
  const suggested = shown.filter(item => !item.confirmed).length;

  const apply = () => {
    if (!changes.length) return;
    if (controller.setColumnMeanings(table, Object.fromEntries(changes), 'Column meanings')) onClose(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); apply(); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const controls = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select, input') ?? [])];
    const index = controls.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); controls[0]?.focus(); }
  };

  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog ge-sheet-meanings" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} onKeyDown={onKeyDown}>
        <header>
          <h2 id={`${id}-title`}>{`Column meanings in ${table}`}</h2>
          <button type="button" className="ge-sheet-help-close" aria-label="Close column meanings" onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">
          <p id={`${id}-hint`} className="ge-sheet-dialog-hint">
            {suggested
              ? `Other features read a table by what its columns mean. ${suggested === 1 ? 'One column has a meaning suggested from its name and values' : `${suggested.toLocaleString('en-US')} columns have meanings suggested from their names and values`}: check, change or keep ${suggested === 1 ? 'it' : 'them'}.`
              : 'Other features read a table by what its columns mean. Each meaning here is kept with the table.'}
          </p>
          <ul className="ge-sheet-meanings-list" aria-label="Columns">
            {shown.map((item, index) => (
              <li key={item.name}>
                <div className="ge-sheet-meanings-name">
                  <span>{item.name}</span>
                  {!item.confirmed && sameColumnMeaning(drafts[index], item.meaning) && <small>Suggested</small>}
                </div>
                <SheetMeaningFields meaning={drafts[index]} label={`${item.name} is`} idBase={`${id}-${index}`}
                  onChange={next => setDrafts(previous => previous.map((draft, at) => (at === index ? next : draft)))} />
              </li>
            ))}
          </ul>
          {items.length > shown.length && (
            <p className="ge-sheet-dialog-hint">{`The first ${SHOWN_COLUMNS.toLocaleString('en-US')} of ${items.length.toLocaleString('en-US')} columns are listed. A column’s own menu, under its filter button, sets the others.`}</p>
          )}
        </div>
        <footer className="ge-sheet-filter-foot">
          <span className="ge-sheet-filter-gap" />
          <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
          <button type="button" className="ge-sheet-filter-button is-primary" disabled={!changes.length} onClick={apply}>Keep these meanings</button>
        </footer>
      </div>
    </div>
  );
}
