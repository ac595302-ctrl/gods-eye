import { useState } from 'react';
import type { DatasetCheck, DatasetColumn } from '../../../../platform/datasets/shared/datasetContract';

/** The check editor (F-407): one plain sentence per kind of check, built from the dataset's own columns. */
export const CHECK_KINDS: Array<{ kind: DatasetCheck['kind']; label: string }> = [
  { kind: 'range', label: 'A number stays in a range' },
  { kind: 'not-blank', label: 'A column is never blank' },
  { kind: 'allowed-values', label: 'A column holds only known values' },
  { kind: 'not-future', label: 'A time is not in the future' },
  { kind: 'row-drop', label: 'The row count does not drop sharply' },
  { kind: 'compare', label: 'One column compared with another' },
  { kind: 'required-columns', label: 'Columns are present' },
];

export function CheckEditor({ id, columns, onCancel, onSave }: { id: string; columns: readonly DatasetColumn[]; onCancel(): void; onSave(check: DatasetCheck): void }) {
  const numbers = columns.filter(column => column.type === 'number');
  const times = columns.filter(column => column.type === 'date' || column.type === 'datetime');
  const [kind, setKind] = useState<DatasetCheck['kind']>(numbers.length ? 'range' : 'not-blank');
  const [column, setColumn] = useState(''), [right, setRight] = useState(''), [op, setOp] = useState<'<' | '<=' | '=' | '>=' | '>'>('<=');
  const [min, setMin] = useState(''), [max, setMax] = useState(''), [values, setValues] = useState(''), [drop, setDrop] = useState('20'), [tolerance, setTolerance] = useState('0');
  const [required, setRequired] = useState<string[]>([]);
  const [severity, setSeverity] = useState<'warn' | 'hold'>('hold');
  const [error, setError] = useState('');
  const choices = kind === 'range' ? numbers : kind === 'not-future' ? times : kind === 'compare' ? [...numbers, ...times] : columns;
  const chosen = column && choices.some(entry => entry.id === column) ? column : choices[0]?.id ?? '';
  const build = (): DatasetCheck | string => {
    const finite = (text: string) => text.trim() === '' ? undefined : Number(text);
    switch (kind) {
      case 'range': {
        const low = finite(min), high = finite(max);
        if (!chosen) return 'This dataset has no number column.';
        if (low === undefined && high === undefined) return 'Give a lowest value, a highest value or both.';
        if ((low !== undefined && !Number.isFinite(low)) || (high !== undefined && !Number.isFinite(high))) return 'The range must be numbers.';
        if (low !== undefined && high !== undefined && low > high) return 'The lowest value is above the highest.';
        return { id, kind, column: chosen, ...(low !== undefined ? { min: low } : {}), ...(high !== undefined ? { max: high } : {}), severity };
      }
      case 'not-blank': return chosen ? { id, kind, column: chosen, severity } : 'Choose a column.';
      case 'allowed-values': {
        const list = [...new Set(values.split(/[,\n]/).map(value => value.trim()).filter(Boolean))].slice(0, 500);
        return chosen && list.length ? { id, kind, column: chosen, values: list, severity } : 'List the allowed values, separated by commas.';
      }
      case 'not-future': {
        const hours = Number(tolerance);
        return chosen ? { id, kind, column: chosen, toleranceHours: Number.isFinite(hours) && hours >= 0 ? Math.min(hours, 744) : 0, severity } : 'This dataset has no date column.';
      }
      case 'row-drop': {
        const percent = Number(drop);
        return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? { id, kind, maxDropPercent: percent, severity } : 'Give a percentage from 0 to 100.';
      }
      case 'compare': {
        const other = right && choices.some(entry => entry.id === right) ? right : choices.find(entry => entry.id !== chosen)?.id ?? '';
        return chosen && other && chosen !== other ? { id, kind, left: chosen, op, right: other, severity } : 'Choose two different columns.';
      }
      case 'required-columns': return required.length ? { id, kind, columns: required, severity } : 'Choose at least one column.';
    }
  };
  const submit = () => { const check = build(); if (typeof check === 'string') setError(check); else onSave(check); };
  const columnSelect = (label: string, value: string, set: (value: string) => void, list = choices) => <label className="live-data-field"><span>{label}</span><select aria-label={label} value={value} onChange={event => set(event.target.value)}>{list.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>;
  return <form className="live-data-check-editor" aria-label="New check" onSubmit={event => { event.preventDefault(); submit(); }}>
    <label className="live-data-field"><span>Check that</span><select aria-label="Check that" value={kind} onChange={event => { setKind(event.target.value as DatasetCheck['kind']); setError(''); }}>{CHECK_KINDS.map(item => <option key={item.kind} value={item.kind} disabled={(item.kind === 'range' && !numbers.length) || (item.kind === 'not-future' && !times.length)}>{item.label}</option>)}</select></label>
    {kind !== 'row-drop' && kind !== 'required-columns' && columnSelect('Column', chosen, setColumn)}
    {kind === 'range' && <div className="live-data-field-row"><label className="live-data-field"><span>At least</span><input type="number" step="any" value={min} placeholder="No lowest" onChange={event => setMin(event.target.value)} /></label><label className="live-data-field"><span>At most</span><input type="number" step="any" value={max} placeholder="No highest" onChange={event => setMax(event.target.value)} /></label></div>}
    {kind === 'allowed-values' && <label className="live-data-field"><span>Allowed values, separated by commas</span><textarea rows={2} value={values} onChange={event => setValues(event.target.value)} /></label>}
    {kind === 'not-future' && <label className="live-data-field"><span>Allow up to (hours ahead, for time zones)</span><input type="number" min={0} max={744} value={tolerance} onChange={event => setTolerance(event.target.value)} /></label>}
    {kind === 'row-drop' && <label className="live-data-field"><span>Largest drop from the last version (%)</span><input type="number" min={0} max={100} value={drop} onChange={event => setDrop(event.target.value)} /></label>}
    {kind === 'compare' && <div className="live-data-field-row"><label className="live-data-field"><span>Is</span><select aria-label="Is" value={op} onChange={event => setOp(event.target.value as typeof op)}><option value="<">less than</option><option value="<=">at most</option><option value="=">equal to</option><option value=">=">at least</option><option value=">">more than</option></select></label>{columnSelect('Compared with', right && choices.some(entry => entry.id === right) ? right : choices.find(entry => entry.id !== chosen)?.id ?? '', setRight, choices.filter(entry => entry.id !== chosen))}</div>}
    {kind === 'required-columns' && <fieldset className="live-data-key-picker"><legend>Columns that must be in every file</legend>{columns.map(entry => <label key={entry.id} className="live-data-check"><input type="checkbox" checked={required.includes(entry.id)} onChange={() => setRequired(current => current.includes(entry.id) ? current.filter(item => item !== entry.id) : [...current, entry.id])} /><span>{entry.name}</span></label>)}</fieldset>}
    <div className="live-data-radio-list horizontal" role="radiogroup" aria-label="When it fails">
      <label className="live-data-radio"><input type="radio" name="severity" checked={severity === 'hold'} onChange={() => setSeverity('hold')} /><span><strong>Hold the version</strong><small>It waits for you</small></span></label>
      <label className="live-data-radio"><input type="radio" name="severity" checked={severity === 'warn'} onChange={() => setSeverity('warn')} /><span><strong>Only warn</strong><small>It is used, and marked</small></span></label>
    </div>
    {error && <p className="live-data-error" role="alert">{error}</p>}
    <div className="live-data-form-actions"><button type="button" className="analytics-secondary" onClick={onCancel}>Cancel</button><button type="submit" className="analytics-primary">Add check</button></div>
  </form>;
}
