import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Bold, ChevronDown, ChevronLeft, ChevronUp, Italic, Strikethrough, Trash2, Underline, X } from 'lucide-react';
import type { SheetController } from '../client/sheetController';
import { areaText, ICON_COUNTS, type IconSetName, type RuleStyle, type SheetFormatRule, type ValidationOperator } from '../shared/sheetDocument';
import { BAR_COLORS, describeFormatRule, ICON_SET_LABELS, SCALE_PRESETS, STYLE_PRESETS } from '../shared/sheetFormatRules';
import {
  FORMAT_CHOICES, formatRuleFromInput, formatRuleInput, newFormatInput, PERIODS, POINT_TYPES, stepsFor, TEXT_OPERATORS, withChoice,
  type FormatChoice, type FormatRuleInput, type PointInput, type TextOperator,
} from '../shared/sheetFormatInput';
import { OPERATORS } from '../shared/sheetValidation';
import { ICON_SETS } from './sheetIcons';

/**
 * Format > Conditional formatting (F-407 C1d-4b): a panel over the right of the grid, as in both suites, so the sheet
 * stays in view. It lists the rules on the selected cells (or the whole sheet) in the order they apply, each with how it
 * looks and where; a rule opens to change it, moves up or down, or is deleted. A rule being written shows on the grid
 * as it will look before it is saved. Each change is one step to undo.
 */

type Props = { controller: SheetController; top: number; bottom?: number; onClose(focusGrid: boolean): void };
type View = { kind: 'list' } | { kind: 'edit'; index: number | null; input: FormatRuleInput };

const FILLS = ['#ffc7ce', '#ffeb9c', '#c6efce', '#ddebf7', '#e4dfec', '#fce4d6', '#d9d9d9', '#fff2cc'];
const TEXTS = ['#9c0006', '#9c5700', '#006100', '#1f4e79', '#7030a0', '#c00000', '#000000', '#ffffff'];
/** Colour names for the swatches' labels (screen readers and hover). */
const COLOUR_NAMES: Record<string, string> = {
  '#ffc7ce': 'light red', '#ffeb9c': 'light yellow', '#c6efce': 'light green', '#ddebf7': 'light blue', '#e4dfec': 'light purple', '#fce4d6': 'light orange',
  '#d9d9d9': 'light grey', '#fff2cc': 'cream', '#9c0006': 'dark red', '#9c5700': 'dark yellow', '#006100': 'dark green', '#1f4e79': 'dark blue',
  '#7030a0': 'purple', '#c00000': 'red', '#000000': 'black', '#ffffff': 'white',
};

export function IconGlyph({ set, index, size = 14 }: { set: IconSetName; index: number; size?: number }) {
  const glyph = ICON_SETS[set]?.[index];
  if (!glyph) return null;
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false" className="ge-sheet-cf-icon">
      {glyph.map((layer, at) => <path key={at} d={layer.d} fill={layer.fill} />)}
    </svg>
  );
}

/** How a rule looks, small: a sample of its text style and fill, its scale, a bar, or its icons. */
function RuleSwatch({ rule }: { rule: SheetFormatRule }) {
  if (rule.kind === 'scale') return <span className="ge-sheet-cf-swatch" style={{ background: `linear-gradient(90deg, ${rule.points.map(point => point.color).join(', ')})` }} />;
  if (rule.kind === 'bar') return <span className="ge-sheet-cf-swatch is-bar"><span style={{ background: rule.gradient ? `linear-gradient(90deg, ${rule.color}, ${rule.color}26)` : rule.color }} /></span>;
  if (rule.kind === 'icons') {
    const count = ICON_COUNTS[rule.set];
    return <span className="ge-sheet-cf-swatch is-icons">{Array.from({ length: count }, (_, index) => <IconGlyph key={index} set={rule.set} index={count - 1 - index} size={12} />)}</span>;
  }
  return <span className="ge-sheet-cf-swatch is-text" style={sampleStyle(rule.style)}>Aa</span>;
}
const sampleStyle = (style: RuleStyle): CSSProperties => ({
  ...(style.fill ? { background: style.fill } : {}),
  ...(style.color ? { color: style.color } : style.fill ? { color: '#1c2733' } : {}),
  fontWeight: style.bold ? 700 : 500,
  fontStyle: style.italic ? 'italic' : undefined,
  textDecoration: [style.underline ? 'underline' : '', style.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
  ...(style.border ? { borderColor: style.border } : {}),
});

export function SheetFormatRulesPanel({ controller, top, bottom, onClose }: Props) {
  const sheetRules = controller.sheet.formatRules ?? [];
  const selected = controller.selection.ranges.map(area => areaText(area)).join(', ');
  const [scope, setScope] = useState<'selection' | 'sheet'>('selection');
  // With no rule on the selection, the panel opens on a new rule for it (as both suites do).
  const [view, setView] = useState<View>(() => (controller.selectionFormatRules.length ? { kind: 'list' } : { kind: 'edit', index: null, input: newFormatInput(selected) }));
  const listed = scope === 'sheet' ? sheetRules.map((rule, index) => ({ rule, index })) : controller.selectionFormatRules;
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Each row keyed by its rule (and how many same rules came before), so a moved row keeps its place in the page.
  const seen = new Map<string, number>();
  const rows = listed.map(item => {
    const text = JSON.stringify(item.rule);
    const count = (seen.get(text) ?? 0) + 1;
    seen.set(text, count);
    return { ...item, key: `${count}:${text}` };
  });
  // The keys stay in the panel when the button that had them goes (a deleted row) or turns off (a row moved to an end).
  const refocus = useRef<{ key?: string; position: number; part: 'up' | 'down' | 'delete' } | null>(null);
  useLayoutEffect(() => {
    const want = refocus.current;
    const root = rootRef.current;
    if (!want || !root) return;
    refocus.current = null;
    const items = [...root.querySelectorAll<HTMLElement>('.ge-sheet-cf-list > li')];
    const row = items.find(item => want.key !== undefined && item.dataset.rule === want.key) ?? items[Math.min(want.position, items.length - 1)];
    const choices = row ? [`[data-part=${want.part}]`, '[data-part=up]', '[data-part=down]', '.ge-sheet-cf-rule'].map(selector => row.querySelector<HTMLButtonElement>(selector)) : [];
    const target = choices.find(button => button && !button.disabled) ?? root.querySelector<HTMLButtonElement>('[data-add]');
    target?.focus({ preventScroll: true });
  });
  // Moving goes past the next rule in the list shown (in "Selected cells", rules on other cells are passed over).
  const move = (position: number, step: -1 | 1) => {
    const from = rows[position], past = rows[position + step];
    if (!from || !past) return;
    refocus.current = { key: from.key, position: position + step, part: step < 0 ? 'up' : 'down' };
    controller.moveFormatRule(from.index, past.index);
  };
  const remove = (position: number) => {
    refocus.current = { position, part: 'delete' };
    controller.deleteFormatRule(rows[position].index);
  };

  // The rule being written shows on the grid; the panel stops showing it when it closes.
  useEffect(() => () => controller.previewFormatRule(null), [controller]);
  const close = (focusGrid: boolean) => { controller.previewFormatRule(null); onClose(focusGrid); };
  const toList = () => { controller.previewFormatRule(null); setView({ kind: 'list' }); };
  const edit = (index: number | null) => {
    const rule = index === null ? null : sheetRules[index];
    setView({ kind: 'edit', index, input: rule ? formatRuleInput(rule, controller.holdsDates(rule.areas)) : newFormatInput(selected) });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    if (view.kind === 'edit' && (listed.length || view.index !== null)) toList(); else close(true);
  };
  // The first control takes the keys when the panel opens or changes view.
  useLayoutEffect(() => { rootRef.current?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true }); }, [view.kind]);

  return (
    <div ref={rootRef} className="ge-sheet-find ge-sheet-cf" role="dialog" aria-label="Conditional formatting" style={{ top, maxHeight: bottom ? Math.max(160, bottom - top - 8) : `calc(100% - ${top + 14}px)` }} onKeyDown={onKeyDown}>
      {view.kind === 'list' ? (
        <>
          <div className="ge-sheet-cf-head">
            <h2>Conditional formatting</h2>
            <button type="button" className="ge-sheet-find-icon" aria-label="Close conditional formatting" title="Close (Esc)" onClick={() => close(true)}><X size={14} /></button>
          </div>
          <div className="ge-sheet-cf-scope" role="radiogroup" aria-label="Show the rules on">
            <button type="button" role="radio" aria-checked={scope === 'selection'} data-first={scope === 'selection' || undefined} onClick={() => setScope('selection')}>Selected cells</button>
            <button type="button" role="radio" aria-checked={scope === 'sheet'} data-first={scope === 'sheet' || undefined} onClick={() => setScope('sheet')}>This sheet</button>
          </div>
          <div className="ge-sheet-cf-body">
            {listed.length ? (
              <ol className="ge-sheet-cf-list" aria-label="Rules, the first applies first">
                {rows.map(({ rule, index, key }, position) => (
                  <li key={key} data-rule={key}>
                    <button type="button" className="ge-sheet-cf-rule" onClick={() => edit(index)} aria-label={`${describeFormatRule(rule)}, on ${rule.areas.join(', ')}. Change it`}>
                      <RuleSwatch rule={rule} />
                      <span className="ge-sheet-cf-words"><span>{describeFormatRule(rule)}</span><span className="is-where">{rule.areas.join(', ')}</span></span>
                    </button>
                    <span className="ge-sheet-cf-actions">
                      <button type="button" className="ge-sheet-find-icon" data-part="up" aria-label="Move up: applies before the rule above" title="Move up" disabled={position === 0} onClick={() => move(position, -1)}><ChevronUp size={14} /></button>
                      <button type="button" className="ge-sheet-find-icon" data-part="down" aria-label="Move down" title="Move down" disabled={position === rows.length - 1} onClick={() => move(position, 1)}><ChevronDown size={14} /></button>
                      <button type="button" className="ge-sheet-find-icon" data-part="delete" aria-label="Delete rule" title="Delete rule" onClick={() => remove(position)}><Trash2 size={13} /></button>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="ge-sheet-cf-empty">{scope === 'sheet' ? 'This sheet has no format rules.' : 'The selected cells have no format rules.'}</p>
            )}
            {sheetRules.length > 1 && <p className="ge-sheet-find-note">Rules apply from the top. Where two rules set the same thing, the higher rule wins; different things all apply.</p>}
          </div>
          <div className="ge-sheet-cf-foot">
            <button type="button" className="ge-sheet-filter-button" disabled={scope === 'sheet' ? !sheetRules.length : !listed.length} onClick={() => { refocus.current = { position: 0, part: 'delete' }; controller.clearFormatRules(scope); }}>
              {scope === 'sheet' ? 'Clear this sheet' : 'Clear selected cells'}
            </button>
            <span className="ge-sheet-filter-gap" />
            <button type="button" className="ge-sheet-filter-button is-primary" data-add onClick={() => edit(null)}>Add a rule</button>
          </div>
        </>
      ) : (
        <RuleEditor key={`${view.index ?? 'new'}`} controller={controller} index={view.index} start={view.input} canGoBack={listed.length > 0 || view.index !== null}
          onBack={toList} onClose={() => close(true)} onSaved={saved => {
            // A rule saved on other cells than the selection would vanish from "Selected cells": show the sheet's rules.
            const shown = JSON.stringify(saved);
            if (!controller.selectionFormatRules.some(item => JSON.stringify(item.rule) === shown)) setScope('sheet');
            toList();
          }} />
      )}
    </div>
  );
}

type EditorProps = { controller: SheetController; index: number | null; start: FormatRuleInput; canGoBack: boolean; onBack(): void; onClose(): void; onSaved(rule: SheetFormatRule): void };
function RuleEditor({ controller, index, start, canGoBack, onBack, onClose, onSaved }: EditorProps) {
  const [input, setInput] = useState<FormatRuleInput>(start);
  const [tried, setTried] = useState(false);
  const set = (change: Partial<FormatRuleInput>) => setInput(current => ({ ...current, ...change }));
  const made = useMemo(() => formatRuleFromInput(input, { dayFirst: controller.dayFirst }), [input, controller]);
  // The grid shows the rule as it will look while it reads as a rule (the last good one while a value is typed).
  useEffect(() => { if ('rule' in made) controller.previewFormatRule({ index, rule: made.rule }); }, [made, index, controller]);
  const save = () => {
    setTried(true);
    if (!('rule' in made)) return;
    controller.previewFormatRule(null);
    // A rule saved unchanged makes no change to undo; the list shows either way.
    if (index === null) controller.addFormatRule(made.rule); else controller.changeFormatRule(index, made.rule);
    onSaved(made.rule);
  };
  const choice = input.choice;
  const graphic = choice === 'scale' || choice === 'bar' || choice === 'icons';
  const firstCell = (() => { const first = input.areas.split(/[,;]/)[0]?.split(':')[0]?.replace(/\$/g, '').trim().toUpperCase(); return first || 'the first cell'; })();

  return (
    <>
      <div className="ge-sheet-cf-head">
        {canGoBack && <button type="button" className="ge-sheet-find-icon" aria-label="Back to the rules" title="Back to the rules (Esc)" onClick={onBack}><ChevronLeft size={15} /></button>}
        <h2>{index === null ? 'New rule' : 'Change rule'}</h2>
        <button type="button" className="ge-sheet-find-icon" aria-label="Close conditional formatting" title="Close" onClick={onClose}><X size={14} /></button>
      </div>
      <div className="ge-sheet-cf-body" onKeyDown={event => { if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type === 'text') { event.preventDefault(); save(); } }}>
        <label className="ge-sheet-dialog-field">
          <span>Apply to</span>
          <input type="text" value={input.areas} spellCheck={false} data-first onChange={event => set({ areas: event.target.value })} />
        </label>
        <label className="ge-sheet-dialog-field">
          <span>Format cells if</span>
          <select aria-label="Format cells if" value={choice} onChange={event => setInput(current => withChoice(current, event.target.value as FormatChoice))}>
            {FORMAT_CHOICES.map(group => (
              <optgroup key={group.group} label={group.group}>
                {group.items.map(item => <option key={item.choice} value={item.choice}>{item.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <TestFields input={input} set={set} firstCell={firstCell} />
        {graphic ? <GraphicFields input={input} set={set} /> : <LookFields style={input.style ?? {}} onStyle={style => set({ style })} />}
        {!graphic && (
          <label className="ge-sheet-dialog-check">
            <input type="checkbox" checked={Boolean(input.stop)} onChange={event => set({ stop: event.target.checked || undefined })} />
            <span>Later rules skip the cells this rule formats</span>
          </label>
        )}
        <p className="ge-sheet-dialog-hint">The sheet shows the rule as you write it. Nothing changes until you save.</p>
        {tried && 'problem' in made && <p className="ge-sheet-filter-problem" role="alert">{made.problem}</p>}
      </div>
      <div className="ge-sheet-cf-foot">
        <span className="ge-sheet-filter-gap" />
        <button type="button" className="ge-sheet-filter-button" onClick={canGoBack ? onBack : onClose}>Cancel</button>
        <button type="button" className="ge-sheet-filter-button is-primary" onClick={save}>Save rule</button>
      </div>
    </>
  );
}

function Row({ children }: { children: ReactNode }) { return <div className="ge-sheet-cleanup-row">{children}</div>; }

function TestFields({ input, set, firstCell }: { input: FormatRuleInput; set(change: Partial<FormatRuleInput>): void; firstCell: string }) {
  switch (input.choice) {
    case 'value': {
      const operator = input.operator ?? 'greater';
      const two = operator === 'between' || operator === 'notBetween';
      return (
        <>
          <label className="ge-sheet-dialog-field">
            <span>Value is</span>
            <select aria-label="Value is" value={operator} onChange={event => set({ operator: event.target.value as ValidationOperator })}>
              {OPERATORS.map(item => <option key={item.operator} value={item.operator}>{item.label}</option>)}
            </select>
          </label>
          {two ? (
            <Row>
              <label className="ge-sheet-dialog-field"><span>Lowest</span><input type="text" value={input.first ?? ''} placeholder="100" spellCheck={false} onChange={event => set({ first: event.target.value })} /></label>
              <label className="ge-sheet-dialog-field"><span>Highest</span><input type="text" value={input.second ?? ''} placeholder="200" spellCheck={false} onChange={event => set({ second: event.target.value })} /></label>
            </Row>
          ) : <label className="ge-sheet-dialog-field"><span>Value</span><input type="text" value={input.first ?? ''} placeholder="100" spellCheck={false} onChange={event => set({ first: event.target.value })} /></label>}
          <p className="ge-sheet-dialog-hint">A number, a date, text, or a formula that starts with =, such as =$F$1.</p>
        </>
      );
    }
    case 'text': return (
      <Row>
        <label className="ge-sheet-dialog-field">
          <span>Text</span>
          <select aria-label="Text" value={input.textOperator ?? 'contains'} onChange={event => set({ textOperator: event.target.value as TextOperator })}>
            {TEXT_OPERATORS.map(item => <option key={item.operator} value={item.operator}>{item.label}</option>)}
          </select>
        </label>
        <label className="ge-sheet-dialog-field"><span>{(input.textOperator ?? 'contains') === 'contains' || input.textOperator === 'notContains' ? 'This text (* and ? as wildcards)' : 'This text'}</span><input type="text" className="is-prose" value={input.text ?? ''} maxLength={255} spellCheck={false} onChange={event => set({ text: event.target.value })} /></label>
      </Row>
    );
    case 'date': return (
      <label className="ge-sheet-dialog-field">
        <span>Date is</span>
        <select aria-label="Date is" value={input.period ?? 'today'} onChange={event => set({ period: event.target.value as FormatRuleInput['period'] })}>
          {PERIODS.map(item => <option key={item.period} value={item.period}>{item.label}</option>)}
        </select>
      </label>
    );
    case 'top': case 'bottom': return (
      <Row>
        <label className="ge-sheet-dialog-field"><span>{input.choice === 'top' ? 'Highest' : 'Lowest'}</span><input type="text" inputMode="numeric" value={input.count ?? ''} spellCheck={false} onChange={event => set({ count: event.target.value })} /></label>
        <label className="ge-sheet-dialog-check is-inline"><input type="checkbox" checked={Boolean(input.percent)} onChange={event => set({ percent: event.target.checked })} /><span>% of the cells</span></label>
      </Row>
    );
    case 'above': case 'below': {
      const side = input.choice === 'above' ? 'above' : 'below';
      return (
        <label className="ge-sheet-dialog-field">
          <span>Values</span>
          <select aria-label="Values" value={input.above ?? 'average'} onChange={event => set({ above: event.target.value as FormatRuleInput['above'] })}>
            <option value="average">{side} the average</option>
            <option value="orAverage">equal to or {side} the average</option>
            <option value="1">1 standard deviation {side} the average</option>
            <option value="2">2 standard deviations {side} the average</option>
            <option value="3">3 standard deviations {side} the average</option>
          </select>
        </label>
      );
    }
    case 'formula': return (
      <>
        <label className="ge-sheet-dialog-field"><span>Formula, as written for {firstCell}</span><input type="text" value={input.formula ?? ''} placeholder={`=$C${firstCell.replace(/^[A-Z]+/, '') || '2'}>100`} spellCheck={false} onChange={event => set({ formula: event.target.value })} /></label>
        <p className="ge-sheet-dialog-hint">A cell is formatted where the formula is TRUE. Each other cell reads it moved to it, as a copied formula moves: use $ to keep a column or row.</p>
      </>
    );
    case 'duplicate': return <p className="ge-sheet-dialog-hint">Values that come more than once in the cells (text ignores case).</p>;
    case 'unique': return <p className="ge-sheet-dialog-hint">Values that come only once in the cells (text ignores case).</p>;
    default: return null;
  }
}

/** A swatch row: no colour, ready colours and a colour of your own. */
function Swatches({ label, value, colours, none, onChange }: { label: string; value: string | undefined; colours: readonly string[]; none: string; onChange(colour: string | undefined): void }) {
  const own = value && !colours.includes(value) ? value : undefined;
  return (
    <div className="ge-sheet-cf-swatches" role="radiogroup" aria-label={label}>
      <span className="ge-sheet-cf-label">{label}</span>
      <button type="button" role="radio" aria-checked={!value} className="is-none" title={none} aria-label={none} onClick={() => onChange(undefined)} />
      {colours.map(colour => <button key={colour} type="button" role="radio" aria-checked={value === colour} title={COLOUR_NAMES[colour] ?? colour} aria-label={COLOUR_NAMES[colour] ?? colour} style={{ background: colour }} onClick={() => onChange(colour)} />)}
      <label className="is-own" title="A colour of your own" aria-checked={Boolean(own)} style={own ? { background: own } : undefined}>
        <input type="color" aria-label={`${label}: a colour of your own`} value={own ?? '#4f86c6'} onChange={event => onChange(event.target.value)} />
      </label>
    </div>
  );
}

function LookFields({ style, onStyle }: { style: RuleStyle; onStyle(style: RuleStyle): void }) {
  const preset = STYLE_PRESETS.findIndex(item => JSON.stringify(item.style) === JSON.stringify(style));
  const toggle = (name: 'bold' | 'italic' | 'underline' | 'strike') => onStyle({ ...style, [name]: style[name] ? undefined : true });
  return (
    <fieldset className="ge-sheet-cf-look">
      <legend>Look</legend>
      <div className="ge-sheet-cf-sample" style={sampleStyle(style)}>Sample 123</div>
      <label className="ge-sheet-dialog-field">
        <span>Ready-made</span>
        <select aria-label="Ready-made look" value={preset} onChange={event => { const at = Number(event.target.value); if (at >= 0) onStyle({ ...STYLE_PRESETS[at].style }); }}>
          {preset < 0 && <option value={-1}>Your own</option>}
          {STYLE_PRESETS.map((item, at) => <option key={item.label} value={at}>{item.label}</option>)}
        </select>
      </label>
      <div className="ge-sheet-cf-toggles" role="group" aria-label="Text style">
        <button type="button" aria-pressed={Boolean(style.bold)} aria-label="Bold" title="Bold" onClick={() => toggle('bold')}><Bold size={14} /></button>
        <button type="button" aria-pressed={Boolean(style.italic)} aria-label="Italic" title="Italic" onClick={() => toggle('italic')}><Italic size={14} /></button>
        <button type="button" aria-pressed={Boolean(style.underline)} aria-label="Underline" title="Underline" onClick={() => toggle('underline')}><Underline size={14} /></button>
        <button type="button" aria-pressed={Boolean(style.strike)} aria-label="Strikethrough" title="Strikethrough" onClick={() => toggle('strike')}><Strikethrough size={14} /></button>
      </div>
      <Swatches label="Fill" value={style.fill} colours={FILLS} none="No fill" onChange={fill => onStyle({ ...style, fill })} />
      <Swatches label="Text" value={style.color} colours={TEXTS} none="The cell's own text colour" onChange={color => onStyle({ ...style, color })} />
      <Swatches label="Border" value={style.border} colours={TEXTS.slice(0, 6)} none="No border" onChange={border => onStyle({ ...style, border })} />
    </fieldset>
  );
}

function PointFields({ label, point, onPoint, colour, allowEnds = true }: { label: string; point: PointInput; onPoint(point: PointInput): void; colour?: boolean; allowEnds?: boolean }) {
  const valued = point.type !== 'min' && point.type !== 'max';
  return (
    <div className="ge-sheet-cf-point">
      <span className="ge-sheet-cf-label">{label}</span>
      <select aria-label={`${label}: what it is`} value={point.type} onChange={event => onPoint({ ...point, type: event.target.value as PointInput['type'] })}>
        {POINT_TYPES.filter(item => allowEnds || (item.type !== 'min' && item.type !== 'max')).map(item => <option key={item.type} value={item.type}>{item.label}</option>)}
      </select>
      {valued && <input type="text" aria-label={`${label}: value`} value={point.value} placeholder={point.type === 'formula' ? '=$F$1' : point.type === 'number' ? '0' : '50'} spellCheck={false} onChange={event => onPoint({ ...point, value: event.target.value })} />}
      {colour && <input type="color" aria-label={`${label}: colour`} value={point.color ?? '#ffffff'} onChange={event => onPoint({ ...point, color: event.target.value })} />}
    </div>
  );
}

function GraphicFields({ input, set }: { input: FormatRuleInput; set(change: Partial<FormatRuleInput>): void }) {
  if (input.choice === 'scale') {
    const points = input.points ?? [];
    const names = points.length === 2 ? ['Lowest', 'Highest'] : ['Lowest', 'Middle', 'Highest'];
    const setPoint = (at: number, point: PointInput) => set({ points: points.map((item, index) => (index === at ? point : item)) });
    return (
      <fieldset className="ge-sheet-cf-look">
        <legend>Colours</legend>
        <div className="ge-sheet-cf-presets" role="group" aria-label="Ready-made scales">
          {SCALE_PRESETS.map(preset => (
            <button key={preset.label} type="button" title={preset.label} aria-label={preset.label} style={{ background: `linear-gradient(90deg, ${preset.colors.join(', ')})` }}
              onClick={() => set({ points: preset.colors.length === 2
                ? [{ type: 'min', value: '', color: preset.colors[0] }, { type: 'max', value: '', color: preset.colors[1] }]
                : [{ type: 'min', value: '', color: preset.colors[0] }, { type: 'percentile', value: '50', color: preset.colors[1] }, { type: 'max', value: '', color: preset.colors[2] }] })} />
          ))}
        </div>
        {points.map((point, at) => <PointFields key={at} label={names[at]} point={point} colour onPoint={next => setPoint(at, next)} />)}
        <label className="ge-sheet-dialog-check">
          <input type="checkbox" checked={points.length === 3} onChange={event => set({ points: event.target.checked
            ? [points[0], { type: 'percentile', value: '50', color: '#ffeb84' }, points[points.length - 1]]
            : [points[0], points[points.length - 1]] })} />
          <span>A middle colour</span>
        </label>
        <p className="ge-sheet-dialog-hint">Each number’s fill is mixed between the colours by where it falls. Text, empty cells and errors keep their own fill.</p>
      </fieldset>
    );
  }
  if (input.choice === 'bar' && input.bar) {
    const bar = input.bar;
    const change = (part: Partial<typeof bar>) => set({ bar: { ...bar, ...part } });
    return (
      <fieldset className="ge-sheet-cf-look">
        <legend>Bar</legend>
        <div className="ge-sheet-cf-swatches" role="radiogroup" aria-label="Bar colour">
          <span className="ge-sheet-cf-label">Colour</span>
          {BAR_COLORS.map(item => <button key={item.color} type="button" role="radio" aria-checked={bar.color === item.color} title={item.label} aria-label={item.label} style={{ background: item.color }} onClick={() => change({ color: item.color })} />)}
          <label className="is-own" title="A colour of your own" aria-checked={!BAR_COLORS.some(item => item.color === bar.color)} style={!BAR_COLORS.some(item => item.color === bar.color) ? { background: bar.color } : undefined}>
            <input type="color" aria-label="Bar colour: a colour of your own" value={bar.color} onChange={event => change({ color: event.target.value })} />
          </label>
        </div>
        <label className="ge-sheet-dialog-check"><input type="checkbox" checked={bar.gradient} onChange={event => change({ gradient: event.target.checked })} /><span>Fade the bar</span></label>
        <label className="ge-sheet-dialog-check"><input type="checkbox" checked={bar.barOnly} onChange={event => change({ barOnly: event.target.checked })} /><span>Show the bar only (hide the number)</span></label>
        <PointFields label="Shortest bar" point={bar.min} onPoint={min => change({ min })} />
        <PointFields label="Longest bar" point={bar.max} onPoint={max => change({ max })} />
        <p className="ge-sheet-dialog-hint">Lowest and highest start the bars from zero, so each bar is as long as its number. Negative numbers grow left, in red.</p>
      </fieldset>
    );
  }
  if (input.choice === 'icons' && input.icons) {
    const icons = input.icons;
    const count = ICON_COUNTS[icons.set];
    const change = (part: Partial<typeof icons>) => set({ icons: { ...icons, ...part } });
    const setStep = (at: number, step: PointInput) => change({ steps: icons.steps.map((item, index) => (index === at ? step : item)) });
    const iconOf = (index: number) => (icons.reverse ? count - 1 - index : index);
    return (
      <fieldset className="ge-sheet-cf-look">
        <legend>Icons</legend>
        <label className="ge-sheet-dialog-field">
          <span>Icon set</span>
          <select aria-label="Icon set" value={icons.set} onChange={event => { const set = event.target.value as IconSetName; change({ set, steps: stepsFor(set, icons.steps) }); }}>
            {(Object.keys(ICON_SET_LABELS) as IconSetName[]).map(name => <option key={name} value={name}>{ICON_SET_LABELS[name]}</option>)}
          </select>
        </label>
        {/* From the highest icon down, as both suites list them: each shows from its step up. */}
        {Array.from({ length: count }, (_, row) => count - 1 - row).map(level => (
          <div key={level} className="ge-sheet-cf-step">
            <IconGlyph set={icons.set} index={iconOf(level)} size={16} />
            {level > 0 ? (
              <>
                <select aria-label={`Icon ${count - level}: from`} value={icons.steps[level - 1]?.over ? 'over' : 'from'} onChange={event => setStep(level - 1, { ...icons.steps[level - 1], over: event.target.value === 'over' || undefined })}>
                  <option value="from">at or above</option>
                  <option value="over">above</option>
                </select>
                <PointFields label={`Icon ${count - level}`} point={icons.steps[level - 1]} allowEnds={false} onPoint={step => setStep(level - 1, step)} />
              </>
            ) : <span className="ge-sheet-cf-label">the rest</span>}
          </div>
        ))}
        <label className="ge-sheet-dialog-check"><input type="checkbox" checked={icons.reverse} onChange={event => change({ reverse: event.target.checked })} /><span>Reverse the icons</span></label>
        <label className="ge-sheet-dialog-check"><input type="checkbox" checked={icons.iconOnly} onChange={event => change({ iconOnly: event.target.checked })} /><span>Show the icon only (hide the number)</span></label>
      </fieldset>
    );
  }
  return null;
}
