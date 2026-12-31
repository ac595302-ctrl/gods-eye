import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SheetController } from '../client/sheetController';
import type { DefinedName } from '../shared/sheetDocument';
import { NAME_MOST_CHARACTERS, nameProblem, nameTarget, refersToFormula } from '../shared/sheetNames';
import { DialogFrame, useDialogKeys } from './SheetCleanupDialogs';

/**
 * Data > Named ranges (F-407 C1d-3c): the workbook's names in one place, as Excel's Name Manager and Google Sheets'
 * Named ranges panel show them. Add a name for the selected cells (or any cells, a number or a formula), go to the cells
 * a name stands for, rename it (formulas that use it follow), change what it stands for, or delete it. Each change is
 * one step to undo. How many formulas use a name is shown before you rename or delete it.
 */

/** More names than this get a find box above the list. */
const FIND_FROM = 8;
const keyOf = (item: Pick<DefinedName, 'name' | 'sheet'>) => `${item.sheet ?? ''}\u0000${item.name}`;
const formulas = (n: number) => `${n.toLocaleString('en-US')} formula${n === 1 ? '' : 's'}`;
const problemOf = (work: () => unknown): string | null => { try { work(); return null; } catch (problem) { return (problem as Error).message; } };

type Editing = { key: string; item: DefinedName; name: string; refersTo: string };

export function SheetNamesDialog({ controller, onClose }: { controller: SheetController; onClose(focusGrid: boolean): void }) {
  const id = useId();
  const version = controller.session.getVersion();
  const doc = controller.doc;
  const names = controller.definedNames;
  const counts = useMemo(() => controller.nameUseCounts(), [controller, version]);
  const sheetName = controller.sheet.name;

  // ---------- adding ----------
  const [name, setName] = useState('');
  const [refersTo, setRefersTo] = useState(() => `=${controller.selectionFormula}`);
  const [scope, setScope] = useState('');
  const [tried, setTried] = useState(false);
  const nameIssue = name.trim() ? nameProblem(doc, name, scope || undefined) : tried ? 'Type a name.' : null;
  const refersIssue = useMemo(() => (refersTo.trim() || tried ? problemOf(() => refersToFormula(doc, refersTo, sheetName, name.trim() || undefined)) : null), [doc, refersTo, sheetName, name, tried]);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  const add = () => {
    setTried(true);
    if (!name.trim() || nameIssue || refersIssue) return;
    if (controller.addName({ name, refersTo, sheet: scope || undefined })) {
      // Said here, not again in the message line behind the dialog.
      setOutcome(controller.message);
      controller.clearMessage();
      setProblem(null);
      setName('');
      setRefersTo(`=${controller.selectionFormula}`);
      setTried(false);
      nameRef.current?.focus();
    } else { setProblem(controller.message); controller.clearMessage(); }
  };

  // ---------- the list ----------
  const [find, setFind] = useState('');
  const shown = find.trim() ? names.filter(item => `${item.name} ${item.formula}`.toLowerCase().includes(find.trim().toLowerCase())) : names;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [focusAfter, setFocusAfter] = useState<string | null>(null);
  const keys = useDialogKeys(focusGrid => {
    if (editing) { setFocusAfter(editing.key); setEditing(null); return; }
    if (confirming) { setFocusAfter(confirming); setConfirming(null); return; }
    onClose(focusGrid);
  }, () => {
    const active = keys.ref.current?.ownerDocument.activeElement as HTMLElement | null;
    // Enter in the find box only finds; in a row being edited it saves; in the form above it adds.
    if (!active || active.classList.contains('ge-sheet-names-find')) return;
    const inEdit = active.closest('.is-editing');
    if (inEdit && editing) save(); else if (!inEdit) add();
  });
  // The name field first (the frame focuses its first control, the close button).
  useLayoutEffect(() => { nameRef.current?.focus({ preventScroll: true }); }, []);
  // Back to the row's Edit button after editing or deleting is called off; to the name field when the row is gone.
  useLayoutEffect(() => {
    if (focusAfter === null) return;
    const row = [...(keys.ref.current?.querySelectorAll<HTMLElement>('[data-name-key]') ?? [])].find(item => item.dataset.nameKey === focusAfter);
    (row?.querySelector<HTMLElement>('.ge-sheet-names-edit') ?? nameRef.current)?.focus({ preventScroll: false });
    setFocusAfter(null);
  }, [focusAfter, keys.ref]);

  const editNameIssue = editing && editing.name.trim() !== editing.item.name ? nameProblem(doc, editing.name, editing.item.sheet, editing.item) : editing && !editing.name.trim() ? 'Type a name.' : null;
  const editRefersIssue = useMemo(() => (editing ? problemOf(() => refersToFormula(doc, editing.refersTo, editing.item.sheet ?? sheetName, editing.name.trim() || undefined)) : null), [doc, editing, sheetName]);
  const [editProblem, setEditProblem] = useState<string | null>(null);
  const save = () => {
    if (!editing || editNameIssue || editRefersIssue) return;
    const current = controller.currentName(editing.item);
    if (!current) { setEditProblem(`The name “${editing.item.name}” is no longer in this workbook.`); return; }
    if (controller.changeName(current, { name: editing.name, refersTo: editing.refersTo })) {
      setOutcome(controller.message);
      controller.clearMessage();
      setFocusAfter(keyOf({ name: editing.name.trim(), sheet: current.sheet }));
      setEditing(null);
      setEditProblem(null);
    } else { setEditProblem(controller.message); controller.clearMessage(); }
  };
  const remove = (item: DefinedName) => {
    const current = controller.currentName(item);
    if (current && controller.deleteName(current)) { setOutcome(controller.message); controller.clearMessage(); setConfirming(null); setFocusAfter(''); }
    else { setProblem(controller.message); controller.clearMessage(); setConfirming(null); }
  };
  const goTo = (item: DefinedName) => {
    const missing = controller.goToName(item);
    if (missing) setOutcome(missing); else onClose(true);
  };

  return (
    <DialogFrame title="Named ranges" closeLabel="Close named ranges" onClose={onClose} keys={keys} wide className="ge-sheet-cleanup ge-sheet-names"
      footer={<>
        <span className="ge-sheet-dialog-hint">Undo takes back each change.</span>
        <span className="ge-sheet-filter-gap" />
        <button type="button" className="ge-sheet-filter-button is-primary" onClick={() => onClose(true)}>Done</button>
      </>}>
      <p className="ge-sheet-dialog-hint">A name stands for cells in formulas: =SUM(Sales) rather than =SUM(Sheet1!$B$2:$B$40). You can also select cells and type a new name in the name box.</p>
      <section className="ge-sheet-names-add" aria-label="Add a name">
        <label className="ge-sheet-dialog-field">
          <span>Name</span>
          <input ref={nameRef} type="text" className="ge-sheet-names-text" value={name} maxLength={NAME_MOST_CHARACTERS} spellCheck={false} placeholder="For example Sales"
            aria-invalid={Boolean(nameIssue) || undefined} aria-describedby={nameIssue ? `${id}-name-problem` : undefined}
            onChange={event => { setName(event.target.value); setProblem(null); setOutcome(null); }} />
        </label>
        <label className="ge-sheet-dialog-field">
          <span>Stands for</span>
          <input type="text" value={refersTo} spellCheck={false} aria-invalid={Boolean(refersIssue) || undefined} aria-describedby={refersIssue ? `${id}-refers-problem` : undefined}
            onChange={event => { setRefersTo(event.target.value); setProblem(null); setOutcome(null); }} />
        </label>
        <div className="ge-sheet-dialog-field">
          <label htmlFor={`${id}-scope`}>Works in</label>
          <select id={`${id}-scope`} value={scope} onChange={event => setScope(event.target.value)}>
            <option value="">The whole workbook</option>
            {doc.sheets.map(sheet => <option key={sheet.id} value={sheet.name}>{`${sheet.name} only`}</option>)}
          </select>
        </div>
        <button type="button" className="ge-sheet-filter-button" onClick={add}>Add</button>
      </section>
      {nameIssue && <p id={`${id}-name-problem`} className="ge-sheet-filter-problem" role="alert">{nameIssue}</p>}
      {refersIssue && <p id={`${id}-refers-problem`} className="ge-sheet-filter-problem" role="alert">{refersIssue}</p>}
      {problem && <p className="ge-sheet-filter-problem" role="alert">{problem}</p>}
      {outcome && <p className="ge-sheet-cleanup-outcome" role="status">{outcome}</p>}

      <section className="ge-sheet-names-all" aria-labelledby={`${id}-list`}>
        <h3 id={`${id}-list`}>{names.length ? `Names in this workbook (${names.length.toLocaleString('en-US')})` : 'Names in this workbook'}</h3>
        {names.length > FIND_FROM && (
          <input type="text" className="ge-sheet-names-find" value={find} spellCheck={false} placeholder="Find a name" aria-label="Find a name" onChange={event => setFind(event.target.value)} />
        )}
        {!names.length && <p className="ge-sheet-names-empty">No names yet. Add one above, or select cells and type a name in the name box.</p>}
        {names.length > 0 && !shown.length && <p className="ge-sheet-names-empty">{`No name has “${find.trim()}” in it.`}</p>}
        {shown.length > 0 && (
          <ul className="ge-sheet-names-list">
            {shown.map(item => {
              const key = keyOf(item);
              const uses = counts.get(item) ?? 0;
              const scopeText = item.sheet ? `${item.sheet} only` : 'Whole workbook';
              if (editing?.key === key) {
                const renaming = editing.name.trim() !== item.name && uses > 0;
                return (
                  <li key={key} data-name-key={key} className="is-editing" aria-label={`Edit ${item.name}`}>
                    <div className="ge-sheet-names-fields">
                      <label className="ge-sheet-dialog-field">
                        <span>Name</span>
                        <input type="text" className="ge-sheet-names-text" value={editing.name} maxLength={NAME_MOST_CHARACTERS} spellCheck={false} autoFocus aria-invalid={Boolean(editNameIssue) || undefined}
                          onChange={event => { setEditing({ ...editing, name: event.target.value }); setEditProblem(null); }} />
                      </label>
                      <label className="ge-sheet-dialog-field">
                        <span>Stands for</span>
                        <input type="text" value={editing.refersTo} spellCheck={false} aria-invalid={Boolean(editRefersIssue) || undefined}
                          onChange={event => { setEditing({ ...editing, refersTo: event.target.value }); setEditProblem(null); }} />
                      </label>
                    </div>
                    <p className="ge-sheet-dialog-hint">{`Works in: ${scopeText}. To change where it works, delete it and add it again.`}</p>
                    {renaming && !editNameIssue && <p className="ge-sheet-dialog-note">{uses === 1 ? `Saving writes “${editing.name.trim()}” in the formula that uses “${item.name}”.` : `Saving writes “${editing.name.trim()}” in the ${formulas(uses)} that use “${item.name}”.`}</p>}
                    {(editNameIssue || editRefersIssue || editProblem) && <p className="ge-sheet-filter-problem" role="alert">{editNameIssue ?? editRefersIssue ?? editProblem}</p>}
                    <div className="ge-sheet-names-row-actions">
                      <button type="button" className="ge-sheet-filter-button" onClick={() => { setFocusAfter(key); setEditing(null); setEditProblem(null); }}>Cancel</button>
                      <button type="button" className="ge-sheet-filter-button is-primary" disabled={Boolean(editNameIssue || editRefersIssue)} onClick={save}>Save</button>
                    </div>
                  </li>
                );
              }
              if (confirming === key) {
                return (
                  <li key={key} data-name-key={key} className="is-confirming">
                    <p className="ge-sheet-dialog-note" role="alert">{`${formulas(uses)} use${uses === 1 ? 's' : ''} “${item.name}”. After the delete ${uses === 1 ? 'it shows' : 'they show'} #NAME? until a name “${item.name}” is added again.`}</p>
                    <div className="ge-sheet-names-row-actions">
                      <button type="button" className="ge-sheet-filter-button" autoFocus onClick={() => { setFocusAfter(key); setConfirming(null); }}>Keep it</button>
                      <button type="button" className="ge-sheet-filter-button is-danger" onClick={() => remove(item)}>Delete name</button>
                    </div>
                  </li>
                );
              }
              const target = nameTarget(doc, item);
              return (
                <li key={key} data-name-key={key}>
                  <div className="ge-sheet-names-head">
                    <strong className="ge-sheet-names-name">{item.name}</strong>
                    <span className="ge-sheet-names-scope">{scopeText}</span>
                  </div>
                  <code className="ge-sheet-names-formula">{`=${item.formula.replace(/^=/, '')}`}</code>
                  <span className="ge-sheet-names-uses">{uses ? `Used by ${formulas(uses)}` : 'No formula uses it yet'}</span>
                  <div className="ge-sheet-names-actions">
                    {target && <button type="button" className="ge-sheet-filter-link" aria-label={`Go to ${item.name}`} onClick={() => goTo(item)}>Go to</button>}
                    <button type="button" className="ge-sheet-filter-link ge-sheet-names-edit" aria-label={`Edit ${item.name}`}
                      onClick={() => { setConfirming(null); setEditProblem(null); setEditing({ key, item, name: item.name, refersTo: `=${item.formula.replace(/^=/, '')}` }); }}>Edit</button>
                    <button type="button" className="ge-sheet-filter-link is-danger" aria-label={`Delete ${item.name}`}
                      onClick={() => { setEditing(null); if (uses) setConfirming(key); else remove(item); }}>Delete</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </DialogFrame>
  );
}
