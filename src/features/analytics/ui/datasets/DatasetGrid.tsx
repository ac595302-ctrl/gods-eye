import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, KeyRound } from 'lucide-react';
import { COLUMN_TYPES, type ColumnType, type DatasetCell, type EntityScheme } from '../../../../platform/datasets/shared/datasetVocabulary';
import type { DatasetColumn } from '../../../../platform/datasets/shared/datasetContract';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import {
  MEANING_GROUPS, SCHEMES_FOR, SCHEME_LABELS, TYPE_LABELS, UNIT_SUGGESTIONS, applyMeaning, cellText, meaningOf, meaningText, sameMeaning, type Meaning,
} from './datasetFormat';

/**
 * The live data table (F-407). Each column header opens its menu: the column's name, what it means to the other
 * features, its unit and, while setting up, whether it is part of the row key. The header shows the meaning under the
 * name, so a reader sees how each column is used without opening anything. Wide tables scroll sideways with soft edges;
 * text wraps in full.
 */
export type ColumnDraft = Pick<DatasetColumn, 'id' | 'name' | 'type' | 'role' | 'unit' | 'direction' | 'place' | 'entity' | 'confirmed' | 'sourceHeader'> & { missingSince?: number };
type Row = { key?: string; values: Record<string, DatasetCell>; since?: number; tone?: 'added' | 'removed' | 'changed'; changed?: ReadonlySet<string>; before?: Record<string, DatasetCell> };

export function DatasetGrid({ columns, rows, keyColumns, onEdit, keyEditable, onToggleKey, caption, empty, rowLabel }: {
  columns: readonly ColumnDraft[];
  rows: readonly Row[];
  keyColumns: readonly string[];
  /** Saves a column change; without it the headers only show. */
  onEdit?: (column: ColumnDraft) => Promise<void> | void;
  keyEditable?: boolean;
  onToggleKey?: (columnId: string) => void;
  caption: string;
  empty?: ReactNode;
  rowLabel?: (row: Row) => ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [menu, setMenu] = useState<{ column: ColumnDraft; anchor: HTMLElement } | null>(null);
  const measure = () => {
    const node = scroller.current;
    if (!node) return;
    setEdges({ left: node.scrollLeft > 2, right: node.scrollLeft + node.clientWidth < node.scrollWidth - 2 });
  };
  useLayoutEffect(measure, [columns.length, rows.length]);
  const ownerWindow = useOwnerWindow();
  useEffect(() => {
    const node = scroller.current;
    const Observer = (ownerWindow as Window & typeof globalThis).ResizeObserver;
    if (!node || typeof Observer === 'undefined') return;
    const observer = new Observer(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ownerWindow]);

  return <div className="live-data-grid" data-fade-left={edges.left || undefined} data-fade-right={edges.right || undefined}>
    <div className="live-data-grid-scroll" ref={scroller} onScroll={measure} tabIndex={0} aria-label={caption}>
      <table>
        <caption className="live-data-visually-hidden">{caption}</caption>
        <thead><tr>
          {rowLabel && <th scope="col" className="live-data-row-label-head"><span className="live-data-visually-hidden">Change</span></th>}
          {columns.map(column => {
            const key = keyColumns.includes(column.id);
            const label = <span className="live-data-head-text"><span className="live-data-head-name">{key && <KeyRound size={12} aria-label="Part of the row key" />}{column.name}</span><span className="live-data-head-meaning">{column.missingSince ? 'Not in the latest file' : meaningText(column as DatasetColumn)}{!column.confirmed && !column.missingSince ? ' · suggested' : ''}</span></span>;
            return <th key={column.id} scope="col" className={(column.role === 'measure' ? 'is-number ' : '') + (column.missingSince ? 'is-missing' : '')}>
              {onEdit || keyEditable
                ? <button type="button" className="live-data-head-button" aria-haspopup="dialog" aria-expanded={menu?.column.id === column.id} aria-label={`${column.name}: ${meaningText(column as DatasetColumn)}. Change column`} onClick={event => setMenu({ column, anchor: event.currentTarget })}>{label}<ChevronDown size={13} aria-hidden="true" /></button>
                : <div className="live-data-head-static">{label}</div>}
            </th>;
          })}
        </tr></thead>
        <tbody>
          {rows.map((row, index) => <tr key={row.key ?? index} className={row.tone ? `is-${row.tone}` : undefined}>
            {rowLabel && <th scope="row" className="live-data-row-label">{rowLabel(row)}</th>}
            {columns.map(column => {
              const text = cellText(row.values[column.id], column);
              const changed = row.changed?.has(column.id);
              const was = changed && row.before ? cellText(row.before[column.id], column) : '';
              return <td key={column.id} className={(column.role === 'measure' ? 'is-number' : column.type === 'date' || column.type === 'datetime' ? 'is-time' : '') + (changed ? ' is-changed' : '')}>
                {text || <span className="live-data-blank" aria-label="blank" />}
                {changed && ' '}{changed && <small className="live-data-was">{was ? `was ${was}` : 'was blank'}</small>}
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
      {!rows.length && empty}
    </div>
    {menu && <ColumnMenu column={menu.column} anchor={menu.anchor} keyed={keyColumns.includes(menu.column.id)} keyEditable={keyEditable} onToggleKey={onToggleKey}
      onClose={() => { const anchor = menu.anchor; setMenu(null); anchor.focus(); }}
      onSave={onEdit ? async next => { await onEdit(next); } : undefined} />}
  </div>;
}

export function ColumnMenu({ column, anchor, keyed, keyEditable, onToggleKey, onClose, onSave }: {
  column: ColumnDraft; anchor: HTMLElement; keyed: boolean; keyEditable?: boolean; onToggleKey?: (id: string) => void;
  onClose(): void; onSave?: (column: ColumnDraft) => Promise<void>;
}) {
  const ownerWindow = useOwnerWindow();
  const panel = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ColumnDraft>(column);
  const [advanced, setAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [place, setPlace] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ top: false, bottom: false });
  const measureBody = () => {
    const node = body.current;
    if (node) setFade({ top: node.scrollTop > 2, bottom: node.scrollTop + node.clientHeight < node.scrollHeight - 2 });
  };
  useLayoutEffect(measureBody, [place, draft.role, advanced, error]);
  const meaning = meaningOf(draft);
  const keyBlocked = draft.role === 'measure' || draft.role === 'note';

  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect(), width = 340, view = ownerWindow.innerWidth, height = ownerWindow.innerHeight;
    const left = Math.max(12, Math.min(rect.left, view - width - 12));
    const below = height - rect.bottom - 16, above = rect.top - 16;
    setPlace(below >= 320 || below >= above ? { top: rect.bottom + 6, left, maxHeight: below } : { top: Math.max(12, rect.top - 6 - Math.min(above, 560)), left, maxHeight: Math.min(above, 560) });
  }, [anchor, ownerWindow]);
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('input,button')?.focus();
    const down = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node) && !anchor.contains(event.target as Node)) onClose(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } };
    ownerWindow.document.addEventListener('pointerdown', down, true);
    ownerWindow.document.addEventListener('keydown', key);
    return () => { ownerWindow.document.removeEventListener('pointerdown', down, true); ownerWindow.document.removeEventListener('keydown', key); };
  }, [anchor, onClose, ownerWindow]);

  const choose = (next: Meaning) => setDraft(current => ({ ...applyMeaning(current, next), confirmed: true }));
  const changed = JSON.stringify({ ...draft, confirmed: true }) !== JSON.stringify({ ...column, confirmed: true }) || !column.confirmed;
  const save = async () => {
    if (!onSave) { onClose(); return; }
    if (!draft.name.trim()) { setError('A column needs a name.'); return; }
    setSaving(true); setError('');
    try { await onSave({ ...draft, name: draft.name.trim(), confirmed: true }); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The column could not be saved.'); setSaving(false); }
  };

  if (!place) return null;
  return createPortal(<div ref={panel} role="dialog" aria-label={`Column ${column.name}`} className="live-data-column-menu" style={{ top: place.top, left: place.left, maxHeight: place.maxHeight }}
    onKeyDown={event => { if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); void save(); } }}>
    <div className="live-data-column-menu-body" ref={body} onScroll={measureBody} data-fade-top={fade.top || undefined} data-fade-bottom={fade.bottom || undefined}>
    <label className="live-data-field"><span>Name</span><input value={draft.name} maxLength={120} disabled={!onSave} onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} /></label>
    {column.sourceHeader && column.sourceHeader !== draft.name && <p className="live-data-menu-note">In the file: “{column.sourceHeader}”</p>}
    <fieldset className="live-data-meanings" disabled={!onSave}>
      <legend>What it is</legend>
      {MEANING_GROUPS.map(group => <div key={group.label} className="live-data-meaning-group" role="group" aria-label={group.label}>
        <span className="live-data-meaning-group-label">{group.label}</span>
        {group.choices.map(choice => {
          const selected = sameMeaning(meaning, choice.meaning);
          return <button type="button" key={choice.label} className="live-data-meaning" aria-pressed={selected} onClick={() => choose(choice.meaning)}>
            <span><strong>{choice.label}</strong><small>{choice.hint}</small></span>{selected && <Check size={14} aria-hidden="true" />}
          </button>;
        })}
      </div>)}
    </fieldset>
    {meaning.role === 'entity' && SCHEMES_FOR[meaning.kind].length > 1 && <label className="live-data-field"><span>Identified by</span>
      <select aria-label="Identified by" value={meaning.scheme} disabled={!onSave} onChange={event => choose({ ...meaning, scheme: event.target.value as EntityScheme })}>{SCHEMES_FOR[meaning.kind].map(scheme => <option key={scheme} value={scheme}>{SCHEME_LABELS[scheme]}</option>)}</select></label>}
    {meaning.role === 'measure' && <div className="live-data-field-row">
      <label className="live-data-field"><span>Unit</span><input list="live-data-units" value={draft.unit ?? ''} maxLength={40} placeholder="None" disabled={!onSave} onChange={event => setDraft(current => { const next = { ...current }; if (event.target.value.trim()) next.unit = event.target.value; else delete next.unit; return next; })} /></label>
      <label className="live-data-field"><span>Higher is</span><select aria-label="Higher is" value={draft.direction ?? 'neutral'} disabled={!onSave} onChange={event => setDraft(current => ({ ...current, direction: event.target.value as ColumnDraft['direction'] }))}><option value="neutral">Neither</option><option value="up-good">Better</option><option value="up-bad">Worse</option></select></label>
      <datalist id="live-data-units">{UNIT_SUGGESTIONS.map(unit => <option key={unit} value={unit} />)}</datalist>
    </div>}
    {keyEditable && onToggleKey && <label className="live-data-check"><input type="checkbox" checked={keyed} disabled={keyBlocked && !keyed} onChange={() => onToggleKey(column.id)} /><span>Part of the row key{keyBlocked ? ' (a number or note cannot identify a row)' : ''}</span></label>}
    <button type="button" className="live-data-link" aria-expanded={advanced} onClick={() => setAdvanced(value => !value)}>Stored as {TYPE_LABELS[draft.type]}</button>
    {advanced && <label className="live-data-field"><span>Stored as</span><select aria-label="Stored as" value={draft.type} disabled={!onSave} onChange={event => setDraft(current => ({ ...current, type: event.target.value as ColumnType }))}>{COLUMN_TYPES.map(type => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}</select>
      <small>Changing it reads the latest file again; values that do not fit stay blank and are counted.</small></label>}
    {error && <p role="alert" className="live-data-menu-error">{error}</p>}
    </div>
    <div className="live-data-menu-actions">
      <button type="button" className="analytics-secondary" onClick={onClose}>{onSave ? 'Cancel' : 'Close'}</button>
      {onSave && <button type="button" className="analytics-primary" disabled={saving || !changed} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>}
    </div>
  </div>, ownerWindow.document.body);
}
