import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SheetController } from '../client/sheetController';
import { areaText, cellAddress, parseArea, type SheetValidation, type ValidationOperator } from '../shared/sheetDocument';
import type { Area } from '../shared/sheetGeometry';
import { describeRule, OPERATORS, RULE_KINDS, ruleFromInput, ruleInput, type RuleInput } from '../shared/sheetValidation';
import { DialogFrame, useDialogKeys } from './SheetCleanupDialogs';

/**
 * Data > Data validation (F-407 C1d-4a): one rule for what the selected cells take, as both suites set it. A list to
 * choose from (typed items, or the cells that hold them), whole numbers, numbers, dates, times, text lengths or a custom
 * formula; what happens to a value that breaks the rule (refused, or kept and marked); help shown while a cell is
 * selected; a message of your own. Saving is one step to undo; so is removing the rules. Insert > Dropdown opens it
 * with a list ready.
 */

const PLACEHOLDER: Partial<Record<SheetValidation['kind'], string>> = { whole: '10', decimal: '2.5', date: '2026-03-01', time: '9:00', length: '20' };
const INVALID_CHOICES: ReadonlyArray<{ value: '' | NonNullable<SheetValidation['invalid']>; label: string }> = [
  { value: '', label: 'Refuse it' },
  { value: 'warning', label: 'Keep it and warn' },
  { value: 'information', label: 'Keep it and inform' },
  { value: 'quiet', label: 'Keep it and only mark it' },
];
const readAreas = (text: string): Area[] | null => {
  const parts = text.split(/[,;]/).map(part => part.replace(/\$/g, '').trim().toUpperCase()).filter(Boolean);
  const areas = parts.map(part => parseArea(part));
  return areas.length && areas.every(Boolean) ? areas as Area[] : null;
};

export function SheetValidationDialog({ controller, start, onClose }: { controller: SheetController; start?: Partial<RuleInput>; onClose(focusGrid: boolean): void }) {
  const id = useId();
  const existing = controller.selectionRules;
  const selected = controller.selection.ranges.map(area => areaText(area)).join(', ');
  const [areasInput, setAreasInput] = useState(selected);
  // One rule over more cells than the selection: Excel offers to change it on all of them.
  const ruleCells = existing.length === 1 ? existing[0].areas.join(', ') : null;
  const areas = readAreas(areasInput);
  const first = areas?.[0] ? cellAddress(areas[0].top, areas[0].left) : 'the first cell';
  const [input, setInput] = useState<RuleInput>(() => ({ ...(existing.length === 1 && !start ? ruleInput(existing[0]) : { kind: 'list', items: '' }), ...start }));
  const [fromCells, setFromCells] = useState(() => input.source !== undefined && input.source !== '');
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (change: Partial<RuleInput>) => { setProblem(null); setInput(current => ({ ...current, ...change })); };
  const made = useMemo(() => ruleFromInput(controller.doc, controller.sheet.name, fromCells ? { ...input, items: undefined } : { ...input, source: undefined }, { dayFirst: controller.dayFirst }),
    [controller, input, fromCells, controller.session.getVersion()]);
  const issue = !areas ? 'Type the cells as areas, for example A2:A40 or A2:A40, C2:C40.' : 'problem' in made ? made.problem : null;
  const firstFieldRef = useRef<HTMLSelectElement | null>(null);

  const save = () => {
    setTried(true);
    if (issue || !areas || 'problem' in made) return;
    if (controller.setRule(made.rule, areas)) onClose(true);
    else { setProblem(controller.message); controller.clearMessage(); }
  };
  const remove = () => {
    if (!areas) { setTried(true); return; }
    if (controller.setRule(null, areas)) onClose(true);
    else { setProblem(controller.message); controller.clearMessage(); }
  };
  const keys = useDialogKeys(onClose, save);
  // The kind of rule first (the frame focuses its first control, the close button).
  useLayoutEffect(() => { firstFieldRef.current?.focus({ preventScroll: true }); }, []);

  const twoValues = input.operator === undefined || input.operator === 'between' || input.operator === 'notBetween';
  const numeric = input.kind !== 'list' && input.kind !== 'custom';
  const shownIssue = tried || problem ? problem ?? issue : null;
  return (
    <DialogFrame title="Data validation" closeLabel="Close data validation" onClose={onClose} keys={keys} className="ge-sheet-cleanup ge-sheet-rules"
      footer={<>
        {existing.length > 0 && <button type="button" className="ge-sheet-filter-button is-danger" onClick={remove}>Remove {existing.length === 1 ? 'rule' : 'rules'}</button>}
        <span className="ge-sheet-filter-gap" />
        <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Cancel</button>
        <button type="button" className="ge-sheet-filter-button is-primary" onClick={save}>Save rule</button>
      </>}>
      <label className="ge-sheet-dialog-field">
        <span>Cells</span>
        <input type="text" value={areasInput} spellCheck={false} aria-invalid={!areas || undefined} onChange={event => { setAreasInput(event.target.value); setProblem(null); }} />
      </label>
      {existing.length > 0 && (
        <p className="ge-sheet-dialog-note">
          {existing.length === 1 ? `These cells have a rule: ${describeRule(existing[0])}.` : `These cells have ${existing.length} rules (${existing.map(describeRule).join('; ')}). Saving sets one rule on all of them.`}
        </p>
      )}
      {ruleCells !== null && ruleCells !== selected && (
        <label className="ge-sheet-dialog-check">
          <input type="checkbox" checked={areasInput === ruleCells} onChange={event => { setProblem(null); setAreasInput(event.target.checked ? ruleCells : selected); }} />
          <span>Apply to every cell with this rule ({ruleCells})</span>
        </label>
      )}
      <div className="ge-sheet-cleanup-row">
        <label className="ge-sheet-dialog-field">
          <span>Allow</span>
          <select ref={firstFieldRef} value={input.kind} onChange={event => {
            const kind = event.target.value as SheetValidation['kind'];
            set({ kind, operator: kind === 'list' || kind === 'custom' ? undefined : input.operator ?? 'between', first: kind === 'custom' ? '=' : kind === input.kind ? input.first : '', second: kind === input.kind ? input.second : '' });
          }}>
            {RULE_KINDS.map(item => <option key={item.kind} value={item.kind}>{item.label}</option>)}
          </select>
        </label>
        {input.kind === 'list' && (
          <label className="ge-sheet-dialog-field">
            <span>Items come from</span>
            <select value={fromCells ? 'cells' : 'typed'} onChange={event => { setProblem(null); setFromCells(event.target.value === 'cells'); }}>
              <option value="typed">Items typed here</option>
              <option value="cells">Cells on a sheet</option>
            </select>
          </label>
        )}
        {numeric && (
          <label className="ge-sheet-dialog-field">
            <span>{input.kind === 'length' ? 'Length is' : 'Value is'}</span>
            <select value={input.operator ?? 'between'} onChange={event => set({ operator: event.target.value as ValidationOperator })}>
              {OPERATORS.map(item => <option key={item.operator} value={item.operator}>{item.label}</option>)}
            </select>
          </label>
        )}
      </div>
      {input.kind === 'list' && !fromCells && (
        <label className="ge-sheet-dialog-field">
          <span>Items, separated by commas</span>
          <input type="text" className="is-prose" value={input.items ?? ''} placeholder="Open, Closed, On hold" spellCheck={false} onChange={event => set({ items: event.target.value })} />
        </label>
      )}
      {input.kind === 'list' && fromCells && (
        <label className="ge-sheet-dialog-field">
          <span>Cells that hold the items</span>
          <input type="text" value={input.source ?? ''} placeholder="=$D$2:$D$20 or a name" spellCheck={false} onChange={event => set({ source: event.target.value })} />
        </label>
      )}
      {input.kind === 'list' && (
        <label className="ge-sheet-dialog-check">
          <input type="checkbox" checked={input.arrow !== false} onChange={event => set({ arrow: event.target.checked ? undefined : false })} />
          <span>Show a button on the cell that opens the list (Alt+Down Arrow opens it too)</span>
        </label>
      )}
      {numeric && (
        <div className="ge-sheet-cleanup-row">
          <label className="ge-sheet-dialog-field">
            <span>{twoValues ? 'Lowest' : input.kind === 'length' ? 'Characters' : 'Value'}</span>
            <input type="text" value={input.first ?? ''} placeholder={PLACEHOLDER[input.kind]} spellCheck={false} onChange={event => set({ first: event.target.value })} />
          </label>
          {twoValues && (
            <label className="ge-sheet-dialog-field">
              <span>Highest</span>
              <input type="text" value={input.second ?? ''} placeholder={PLACEHOLDER[input.kind]} spellCheck={false} onChange={event => set({ second: event.target.value })} />
            </label>
          )}
        </div>
      )}
      {numeric && <p className="ge-sheet-dialog-hint">Type a value, or a formula that starts with =, such as =$F$1 or =TODAY().</p>}
      {input.kind === 'custom' && (
        <>
          <label className="ge-sheet-dialog-field">
            <span>Formula, as written for {first}</span>
            <input type="text" value={input.first ?? ''} placeholder={`=${first}>0`} spellCheck={false} onChange={event => set({ first: event.target.value })} />
          </label>
          <p className="ge-sheet-dialog-hint">A value passes when the formula is TRUE. Each other cell reads the formula moved to it, as a copied formula moves.</p>
        </>
      )}
      <label className="ge-sheet-dialog-field">
        <span>If a value breaks the rule</span>
        <select value={input.invalid ?? ''} onChange={event => set({ invalid: (event.target.value || undefined) as SheetValidation['invalid'] })}>
          {INVALID_CHOICES.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
        </select>
      </label>
      <p className="ge-sheet-dialog-hint">{input.invalid ? 'A kept value is outlined on the sheet until it is changed.' : 'The cell stays as it was and says why. Values that are already there, or pasted in, are outlined.'}</p>
      <details className="ge-sheet-rules-messages" open={Boolean(input.help || input.helpTitle || input.error || input.errorTitle) || undefined}>
        <summary>Help and messages</summary>
        <label className="ge-sheet-dialog-field">
          <span>Help title</span>
          <input type="text" className="is-prose" value={input.helpTitle ?? ''} maxLength={32} spellCheck onChange={event => set({ helpTitle: event.target.value })} />
        </label>
        <label className="ge-sheet-dialog-field">
          <span>Help shown when a cell is selected</span>
          <textarea id={`${id}-help`} className="is-prose" rows={2} value={input.help ?? ''} maxLength={255} spellCheck onChange={event => set({ help: event.target.value })} />
        </label>
        <label className="ge-sheet-dialog-field">
          <span>Message for a value that breaks the rule (the app says what the rule takes when this is empty)</span>
          <textarea className="is-prose" rows={2} value={input.error ?? ''} maxLength={225} spellCheck onChange={event => set({ error: event.target.value })} />
        </label>
      </details>
      {shownIssue && <p className="ge-sheet-filter-problem" role="alert">{shownIssue}</p>}
    </DialogFrame>
  );
}
