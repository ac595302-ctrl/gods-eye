import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { CHOICE_FIELDS, MAX_GROUPS, MAX_RULES, NUMBER_FIELDS, NUMBER_FIELD_IDS, SCREEN_PLACES, SCREEN_SIGNALS, SCREEN_SIGNAL_HELP, isNumberRule, ruleWords, shortCount, tidyGroups,
  type ChoiceField, type GroupMatch, type NumberField, type NumberRule, type RuleGroup, type Screen, type ScreenRule } from '../../shared/screenRules';
import { DeskPopover } from './DeskParts';

const UNIT_HINT = { money: '$', percent: '%', times: '', count: '', rating: '' } as const;
/** "2B", "$500M", "2,000", "-3" as a number. K, M, B and T are read only where the field counts money or shares. */
export function readAmount(text: string, field: NumberField): number | undefined | 'unread' {
  const raw = text.trim().replace(/[$,%\s]/g, '').replace(/^−/, '-'); if (!raw) return undefined;
  const match = /^(-?\d*\.?\d+)([kmbt]?)$/i.exec(raw); if (!match) return 'unread';
  const unit = NUMBER_FIELDS[field].unit, size = match[2].toLowerCase(); if (size && unit !== 'money' && unit !== 'count') return 'unread';
  return Number(match[1]) * ({ '': 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12 } as Record<string, number>)[size];
}
const amountText = (field: NumberField, value: number | undefined) => value === undefined ? '' : ['money', 'count'].includes(NUMBER_FIELDS[field].unit) && Math.abs(value) >= 1e6 && Number(shortCount(value).slice(0, -1)) * ({ M: 1e6, B: 1e9, T: 1e12 } as Record<string, number>)[shortCount(value).slice(-1)] === value ? shortCount(value) : String(value);

/** The words of a rule with its joining words quieter: "P/E below 15". */
export function RuleText({ rule }: { rule: ScreenRule }) {
  return <>{ruleWords(rule).split(/ (below|above|from|to|and below|and up to|or more|or less|more than|within) /i).map((part, index) => index % 2 ? <small key={index}> {part} </small> : <span key={index}>{part}</span>)}</>;
}

/** Where a new or changed rule goes: "0" is the list that must hold, "not" the list that must not, "any:2" an either-or group. */
type Place = 'all' | 'none' | `any:${number}`;
function NumberEditor({ rule, field, groups, place, onApply, onBack }: { rule?: NumberRule; field: NumberField; groups: RuleGroup[]; place: Place; onApply(rule: ScreenRule, place: Place): void; onBack?(): void }) {
  const spec = NUMBER_FIELDS[field], [low, setLow] = useState(amountText(field, rule?.min)), [high, setHigh] = useState(amountText(field, rule?.max));
  const [open, setOpen] = useState(rule ? Boolean(rule.minOpen || rule.maxOpen) : true), [goes, setGoes] = useState<Place>(place), [error, setError] = useState(''), first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const apply = (event: FormEvent) => {
    event.preventDefault(); event.stopPropagation();
    const min = readAmount(low, field), max = readAmount(high, field);
    if (min === 'unread' || max === 'unread') return setError(['money', 'count'].includes(spec.unit) ? 'Write a number, for example 500M or 2B.' : 'Write a number.');
    if (min === undefined && max === undefined) return setError('Write at least one number.');
    if (min !== undefined && max !== undefined && min > max) return setError('The first number must be the smaller one.');
    onApply({ field, ...(min === undefined ? {} : { min, ...(open ? { minOpen: true as const } : {}) }), ...(max === undefined ? {} : { max, ...(open ? { maxOpen: true as const } : {}) }) }, goes);
  };
  const input = (name: string, value: string, set: (next: string) => void, ref?: typeof first) => <label>{name}<span className="ge-field">{UNIT_HINT[spec.unit] === '$' && <i>$</i>}<input ref={ref} inputMode="decimal" value={value} placeholder="any" onChange={(event) => { set(event.target.value); setError(''); }} />{UNIT_HINT[spec.unit] === '%' && <i>%</i>}</span></label>;
  return <form className="desk-rule-editor" onSubmit={apply}>
    <header>{onBack && <button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label="Back to the list of rules" onClick={onBack}><ArrowLeft strokeWidth={1.5} aria-hidden="true" /></button>}<strong>{spec.label}</strong></header>
    {spec.help && <p>{spec.help}</p>}
    <div className="desk-rule-range">{input(open ? 'Above' : 'From', low, setLow, first)}{input(open ? 'Below' : 'To', high, setHigh)}</div>
    <label className="desk-check"><input type="checkbox" checked={!open} onChange={(event) => setOpen(!event.target.checked)} />Include the numbers themselves</label>
    <PlacePicker groups={groups} value={goes} onChange={setGoes} />
    {error && <p role="alert" className="desk-error">{error}</p>}
    <button type="submit" className="ge-btn ge-btn-primary">{rule ? 'Change the rule' : 'Add the rule'}</button>
  </form>;
}
function ChoiceEditor({ rule, field, groups, place, onApply, onBack }: { rule?: { is: string }; field: ChoiceField; groups: RuleGroup[]; place: Place; onApply(rule: ScreenRule, place: Place): void; onBack?(): void }) {
  const spec = CHOICE_FIELDS[field], [goes, setGoes] = useState<Place>(place);
  return <div className="desk-rule-editor">
    <header>{onBack && <button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label="Back to the list of rules" onClick={onBack}><ArrowLeft strokeWidth={1.5} aria-hidden="true" /></button>}<strong>{spec.label}</strong></header>
    <PlacePicker groups={groups} value={goes} onChange={setGoes} />
    <div className="desk-picks">{Object.entries(spec.choices).map(([id, label]) => <button type="button" key={id} aria-pressed={rule?.is === id} onClick={() => onApply({ field, is: id }, goes)}>{label}</button>)}</div>
  </div>;
}
function PlacePicker({ groups, value, onChange }: { groups: RuleGroup[]; value: Place; onChange(next: Place): void }) {
  const anys = groups.flatMap((group, index) => group.match === 'any' ? [{ id: `any:${index}` as Place, words: group.rules.map(ruleWords).join(' or ') }] : []);
  const fresh: Place = `any:${groups.length}`;
  return <label className="desk-rule-place">This rule<select value={value} onChange={(event) => onChange(event.target.value as Place)}>
    <option value="all">must hold</option>
    <option value="none">must not hold</option>
    {anys.map((group) => <option key={group.id} value={group.id}>is another choice beside: {group.words}</option>)}
    {(groups.length < MAX_GROUPS || value === fresh) && <option value={fresh}>starts a group where one is enough</option>}
  </select></label>;
}

const placeOf = (groups: RuleGroup[], index: number): Place => groups[index].match === 'any' ? `any:${index}` : groups[index].match as 'all' | 'none';
/** The groups with one rule added or moved. The rule at `from` is taken out first. */
export function putRule(groups: RuleGroup[], rule: ScreenRule, place: Place, from?: { group: number; rule: number }): RuleGroup[] {
  // A changed rule that stays in its group keeps its position.
  if (from && placeOf(groups, from.group) === place) return tidyGroups(groups.map((group, index) => index === from.group ? { ...group, rules: group.rules.map((item, at) => at === from.rule ? rule : item) } : group));
  const next = groups.map((group, index) => from?.group === index ? { ...group, rules: group.rules.filter((_item, at) => at !== from.rule) } : group);
  const target = place.startsWith('any:') ? Number(place.slice(4)) : next.findIndex((group) => group.match === place), match: GroupMatch = place.startsWith('any:') ? 'any' : place as GroupMatch;
  return tidyGroups(next[target]?.match === match ? next.map((group, index) => index === target ? { ...group, rules: [...group.rules, rule] } : group) : [...next, { match, rules: [rule] }]);
}
export const dropRule = (groups: RuleGroup[], group: number, rule: number): RuleGroup[] => tidyGroups(groups.map((item, index) => index === group ? { ...item, rules: item.rules.filter((_rule, at) => at !== rule) } : item));

function AddRule({ screen, onChange, place = 'all', small }: { screen: Screen; onChange(next: Screen): void; place?: Place; small?: string }) {
  const [field, setField] = useState<NumberField | ChoiceField | null>(null), count = screen.groups.reduce((sum, group) => sum + group.rules.length, 0);
  const groups = [...new Set(NUMBER_FIELD_IDS.map((id) => NUMBER_FIELDS[id].group))];
  return <DeskPopover className={small ? 'desk-chip-more' : 'desk-chip desk-chip-add'} label={small || 'Add a rule'} panelClass="desk-rule-pop" onOpenChange={(open) => { if (open) setField(null); }} disabled={count >= MAX_RULES}
    button={<><Plus size={small ? 14 : 15} strokeWidth={1.5} aria-hidden="true" />{!small && 'Add a rule'}</>}>
    {(close) => {
      const apply = (rule: ScreenRule, goes: Place) => { onChange({ ...screen, groups: putRule(screen.groups, rule, goes) }); close(); };
      if (field && Object.hasOwn(NUMBER_FIELDS, field)) return <NumberEditor field={field as NumberField} groups={screen.groups} place={place} onApply={apply} onBack={() => setField(null)} />;
      if (field) return <ChoiceEditor field={field as ChoiceField} groups={screen.groups} place={place} onApply={apply} onBack={() => setField(null)} />;
      return <div className="desk-rule-list">
        {groups.map((group) => <section key={group}><h4>{group}</h4>{NUMBER_FIELD_IDS.filter((id) => NUMBER_FIELDS[id].group === group).map((id) => <button type="button" key={id} title={NUMBER_FIELDS[id].help} onClick={() => setField(id)}>{NUMBER_FIELDS[id].label}</button>)}</section>)}
        <section><h4>Business</h4>{(Object.keys(CHOICE_FIELDS) as ChoiceField[]).map((id) => <button type="button" key={id} onClick={() => setField(id)}>{CHOICE_FIELDS[id].label}</button>)}</section>
        {place === 'all' && <><section><h4>Ready signals</h4>{Object.entries(SCREEN_SIGNALS).map(([id, label]) => <button type="button" key={id} title={SCREEN_SIGNAL_HELP[id]} onClick={() => { onChange({ ...screen, signal: id }); close(); }}>{label}</button>)}</section>
          <section><h4>Look only in</h4>{Object.entries(SCREEN_PLACES).filter(([id]) => id !== 'broad').map(([id, label]) => <button type="button" key={id} aria-pressed={screen.place === id} onClick={() => { onChange({ ...screen, place: id }); close(); }}>{label}</button>)}</section></>}
      </div>;
    }}
  </DeskPopover>;
}

/** The rules of the screen as chips. Press one to change it, its cross to remove it. Rules joined by "or" and rules that
 * must not hold stand in their own capsule with that word. */
export function ScreenRuleBar({ screen, onChange }: { screen: Screen; onChange(next: Screen): void }) {
  const chip = (rule: ScreenRule, group: number, index: number) => <span className="desk-chip" key={`${group}:${index}:${ruleWords(rule)}`}>
    <DeskPopover className="desk-chip-words" label={`${ruleWords(rule)}. Change this rule`} panelClass="desk-rule-pop" button={<RuleText rule={rule} />}>
      {(close) => { const apply = (next: ScreenRule, place: Place) => { onChange({ ...screen, groups: putRule(screen.groups, next, place, { group, rule: index }) }); close(); };
        return isNumberRule(rule) ? <NumberEditor rule={rule} field={rule.field} groups={screen.groups} place={placeOf(screen.groups, group)} onApply={apply} /> : <ChoiceEditor rule={rule} field={rule.field} groups={screen.groups} place={placeOf(screen.groups, group)} onApply={apply} />; }}
    </DeskPopover>
    <button type="button" className="desk-chip-x" aria-label={`Remove the rule ${ruleWords(rule)}`} onClick={() => onChange({ ...screen, groups: dropRule(screen.groups, group, index) })}><X size={13} strokeWidth={1.5} aria-hidden="true" /></button>
  </span>;
  return <div className="desk-chips" role="group" aria-label="Rules of this screen">
    {screen.place !== 'broad' && <span className="desk-chip"><span className="desk-chip-words"><small>Only in </small>{SCREEN_PLACES[screen.place]}</span><button type="button" className="desk-chip-x" aria-label={`Look in the wide market, not only in ${SCREEN_PLACES[screen.place]}`} onClick={() => onChange({ ...screen, place: 'broad' })}><X size={13} strokeWidth={1.5} aria-hidden="true" /></button></span>}
    {screen.groups.map((group, at) => group.match === 'all' ? group.rules.map((rule, index) => chip(rule, at, index))
      : <span className="desk-chip-group" key={`${group.match}:${at}`} role="group" aria-label={group.match === 'any' ? 'One of these is enough' : 'None of these'}><b>{group.match === 'any' ? 'Any one of' : 'Not'}</b>{group.rules.map((rule, index) => chip(rule, at, index))}<AddRule screen={screen} onChange={onChange} place={placeOf(screen.groups, at)} small={group.match === 'any' ? 'Add a choice to this group' : 'Add a rule that must not hold'} /></span>)}
    {screen.signal && <span className="desk-chip" title={SCREEN_SIGNAL_HELP[screen.signal]}><span className="desk-chip-words">{SCREEN_SIGNALS[screen.signal]}</span><button type="button" className="desk-chip-x" aria-label={`Remove the signal ${SCREEN_SIGNALS[screen.signal]}`} onClick={() => { const { signal: _signal, ...rest } = screen; onChange(rest); }}><X size={13} strokeWidth={1.5} aria-hidden="true" /></button></span>}
    <AddRule screen={screen} onChange={onChange} />
  </div>;
}
