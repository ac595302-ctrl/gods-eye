import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { SheetDocument } from '../shared/sheetDocument';
import { applySheetDiff, diffSheetDocuments, type CellDiffKind, type SheetDiffItem } from '../shared/sheetDiff';
import type { SheetPatch } from '../shared/sheetOps';

/** Review & selectively accept changes from a returning or compared workbook file (F-407 C1d-5).
 * Shows added, changed and removed cells and sheets before anything touches the current workbook; applying creates
 * one undoable patch. */

export type SheetRevisionDialogProps = {
  baseDoc: SheetDocument;
  incomingDoc: SheetDocument;
  sourceLabel: string;
  matchNote?: string;
  onApply(patch: SheetPatch, acceptedCount: number): void;
  onClose(focusGrid: boolean): void;
};

type FilterKind = 'all' | CellDiffKind;

export function SheetRevisionDialog({ baseDoc, incomingDoc, sourceLabel, matchNote, onApply, onClose }: SheetRevisionDialogProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const diff = useMemo(() => diffSheetDocuments(baseDoc, incomingDoc), [baseDoc, incomingDoc]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(diff.items.map(item => item.id)));
  const [filter, setFilter] = useState<FilterKind>('all');

  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true });
  }, []);

  const visibleItems = useMemo(() => {
    if (filter === 'all') return diff.items;
    return diff.items.filter(item => item.kind === filter);
  }, [diff.items, filter]);

  const toggle = (itemId: string) => {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(itemId)) next.delete(itemId); else next.add(itemId);
      return next;
    });
  };

  const selectAllVisible = (checked: boolean) => {
    setSelected(previous => {
      const next = new Set(previous);
      for (const item of visibleItems) {
        if (checked) next.add(item.id); else next.delete(item.id);
      }
      return next;
    });
  };

  const apply = () => {
    const patch = applySheetDiff(baseDoc, incomingDoc, selected, `Accept changes from ${sourceLabel}`);
    if (patch) onApply(patch, selected.size);
    else onClose(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])') ?? [])];
    const index = items.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
  };

  const { summary } = diff;
  const counts: Record<FilterKind, number> = {
    all: summary.total,
    added: summary.addedCells + summary.addedSheets,
    changed: summary.changedCells,
    removed: summary.removedCells + summary.removedSheets,
  };

  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog ge-sheet-revision-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <header>
          <h2 id={`${id}-title`}>Review changes from {sourceLabel}</h2>
          <button type="button" className="ge-sheet-help-close" aria-label="Close revision review" onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">
          {matchNote && <p className="ge-sheet-dialog-note">{matchNote}</p>}
          {summary.total === 0 ? (
            <p className="ge-sheet-dialog-hint">No differences found between this sheet and {sourceLabel}. Every cell and sheet matches.</p>
          ) : (
            <>
              <div className="ge-sheet-revision-summary" role="status">
                <span>{summary.total.toLocaleString('en-US')} {summary.total === 1 ? 'difference' : 'differences'} found:</span>
                {counts.added > 0 && <span className="ge-sheet-diff-badge is-added">+{counts.added} added</span>}
                {counts.changed > 0 && <span className="ge-sheet-diff-badge is-changed">{counts.changed} changed</span>}
                {counts.removed > 0 && <span className="ge-sheet-diff-badge is-removed">-{counts.removed} removed</span>}
              </div>

              <div className="ge-sheet-revision-controls">
                <div className="ge-sheet-revision-filters" role="group" aria-label="Filter changes">
                  {(['all', 'added', 'changed', 'removed'] as const).map(kind => (
                    <button
                      key={kind}
                      type="button"
                      className={`ge-sheet-filter-button${filter === kind ? ' is-primary' : ''}`}
                      aria-pressed={filter === kind}
                      onClick={() => setFilter(kind)}
                    >
                      {kind === 'all' ? 'All' : kind === 'added' ? 'Added' : kind === 'changed' ? 'Changed' : 'Removed'} ({counts[kind]})
                    </button>
                  ))}
                </div>
                <div className="ge-sheet-revision-bulk">
                  <button type="button" className="ge-sheet-filter-button" onClick={() => selectAllVisible(true)}>Select shown</button>
                  <button type="button" className="ge-sheet-filter-button" onClick={() => selectAllVisible(false)}>Clear shown</button>
                </div>
              </div>

              <ul className="ge-sheet-revision-list" aria-label="Changes to accept">
                {visibleItems.map((item: SheetDiffItem) => {
                  const checked = selected.has(item.id);
                  return (
                    <li key={item.id} className={`ge-sheet-revision-item is-${item.kind}`}>
                      <label className="ge-sheet-revision-row">
                        <input type="checkbox" checked={checked} onChange={() => toggle(item.id)} />
                        <span className="ge-sheet-revision-main">
                          <span className="ge-sheet-revision-head">
                            <strong className="ge-sheet-revision-loc">
                              {item.scope === 'sheet' ? `Sheet “${item.sheetName}”` : `${item.sheetName}!${item.address}`}
                            </strong>
                            <span className={`ge-sheet-diff-badge is-${item.kind}`}>{item.detail}</span>
                          </span>
                          {item.scope === 'cell' && (
                            <span className="ge-sheet-revision-values">
                              {item.kind !== 'added' && (
                                <span className="ge-sheet-revision-before">
                                  <small>Current:</small> <code>{item.beforeText || '(empty)'}</code>
                                </span>
                              )}
                              {item.kind !== 'removed' && (
                                <span className="ge-sheet-revision-after">
                                  <small>Incoming:</small> <code>{item.afterText || '(empty)'}</code>
                                </span>
                              )}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
        <footer>
          <span className="ge-sheet-dialog-hint">{selected.size} of {summary.total} selected · undoable with undo</span>
          <div className="ge-sheet-dialog-actions">
            <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
            {summary.total > 0 && (
              <button type="button" className="ge-sheet-filter-button is-primary" disabled={selected.size === 0} onClick={apply}>
                Accept {selected.size} {selected.size === 1 ? 'change' : 'changes'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
