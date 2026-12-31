import ReadProblem from '../../../shared/ui/ReadProblem';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Table2, Trash2 } from 'lucide-react';
import { datasetClient, type DatasetDetail } from '../../../platform/datasets/client/datasetClient';
import type { DatasetSummary } from '../../../platform/datasets/shared/datasetContract';
import { DATASET_HEALTH_EVENTS, DATASET_HEALTH_LABEL, type AlertChannel, type DatasetAlertCondition, type DatasetAlertPreview, type DatasetAlertRule, type DatasetAlertRuleInput, type DatasetAlertRuleView, type DatasetHealthEvent } from '../shared/alertTypes';
import { datasetConditionSentence, formatFigure } from '../shared/datasetAlertText';
import { DatasetRowItem } from './DatasetRowItem';
import { alertsApi } from '../runtime/alertsClient';
import { NotifyField, SendToField } from './AlertRulesView';

/** A data rule (F-407 A4): a sentence to fill about one live dataset — "When Calls for a Port code falls more than 30 %
 * below its 28-day average" — with a check of how often it would have fired, before anything is saved. The rows are
 * read by the app; no model. Saving makes the rule a use of the dataset, listed in Analytics (Used in). */
type OpenWindow = (type: string, title: string, data?: unknown, size?: { width: number; height: number }) => unknown;
type Kind = DatasetAlertCondition['kind'];
const KINDS: Array<[Kind, string]> = [['change', 'A figure falls or rises against its recent average'], ['threshold', 'A figure crosses a line'], ['revised', 'A figure is reported again with a different value'], ['health', 'The dataset’s health changes']];

type Draft = { name: string; datasetId: string; kind: Kind; column: string; op: 'above' | 'below'; value: string; direction: 'falls' | 'rises'; percent: string; days: string;
  edition: string; order: string; revisedPercent: string;
  events: DatasetHealthEvent[];
  importance: 'interrupt' | 'digest'; enabled: boolean; notifyAt: DatasetAlertRuleInput['notifyAt']; sendTo: DatasetAlertRuleInput['sendTo'] };
const blank = (datasetId = ''): Draft => ({ name: '', datasetId, kind: 'change', column: '', op: 'below', value: '', direction: 'falls', percent: '30', days: '28', edition: '', order: '', revisedPercent: '0', events: ['held', 'check-failed'], importance: 'digest', enabled: true, notifyAt: 'interrupt', sendTo: [] });
const fromRule = (rule: DatasetAlertRule): Draft => {
  const condition = rule.condition, draft = { ...blank(rule.datasetId), name: rule.name, kind: condition.kind, importance: rule.importance, enabled: rule.enabled, notifyAt: rule.notifyAt, sendTo: rule.sendTo };
  if (condition.kind === 'threshold') return { ...draft, column: condition.column, op: condition.op, value: String(condition.value) };
  if (condition.kind === 'change') return { ...draft, column: condition.column, direction: condition.direction, percent: String(condition.percent), days: String(condition.days) };
  if (condition.kind === 'revised') return { ...draft, column: condition.column, edition: condition.edition, order: condition.order, revisedPercent: String(condition.percent) };
  return { ...draft, events: condition.events };
};
/** The rule the server receives, or what is still missing. */
function toInput(draft: Draft): DatasetAlertRuleInput | string {
  if (!draft.datasetId) return 'Choose a dataset.';
  if (!draft.name.trim()) return 'Give the rule a name.';
  let condition: DatasetAlertCondition;
  if (draft.kind === 'health') { if (!draft.events.length) return 'Choose at least one event.'; condition = { kind: 'health', events: draft.events }; }
  else {
    if (!draft.column) return 'Choose a number column.';
    if (draft.kind === 'threshold') { const value = Number(draft.value); if (draft.value.trim() === '' || !Number.isFinite(value)) return 'Write the line as a number.'; condition = { kind: 'threshold', column: draft.column, op: draft.op, value }; }
    else if (draft.kind === 'revised') {
      if (!draft.edition) return 'Choose the key column that tells reports apart.';
      if (!draft.order) return 'Choose the date column that says which report is newer.';
      const percent = Number(draft.revisedPercent);
      if (draft.revisedPercent.trim() === '' || !(percent >= 0 && percent <= 1000)) return 'Write the change as a percentage from 0 (any change) to 1000.';
      condition = { kind: 'revised', column: draft.column, edition: draft.edition, order: draft.order, percent };
    } else {
      const percent = Number(draft.percent), days = Number(draft.days);
      if (!(percent > 0 && percent <= 1000)) return 'Write the change as a percentage above 0.';
      if (!(Number.isInteger(days) && days >= 2 && days <= 366)) return 'Write the average’s window as 2 to 366 days.';
      condition = { kind: 'change', column: draft.column, direction: draft.direction, percent, days };
    }
  }
  return { name: draft.name.trim(), datasetId: draft.datasetId, condition, importance: draft.importance, enabled: draft.enabled, notifyAt: draft.notifyAt, sendTo: draft.sendTo };
}

export function DatasetRuleEditor({ rule, seedDatasetId, channels, alertCount, openWindow, onSaved, onDeleted }: {
  rule: DatasetAlertRuleView | null; seedDatasetId?: string | null; channels: AlertChannel[]; alertCount: number; openWindow: OpenWindow;
  onSaved(rule: DatasetAlertRule): void; onDeleted(): void;
}) {
  const [draft, setDraft] = useState<Draft>(() => rule ? fromRule(rule) : blank(seedDatasetId || ''));
  const [datasets, setDatasets] = useState<DatasetSummary[] | null>(null), [unread, setUnread] = useState<'list' | 'detail' | null>(null), [tries, setTries] = useState(0);
  const again = () => { setUnread(null); setTries(count => count + 1); };
  const [detail, setDetail] = useState<DatasetDetail | null>(null);
  const [preview, setPreview] = useState<{ draft: string; answer: DatasetAlertPreview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  // Another rule, or a new one, starts afresh; the rule just saved keeps its check and the saved note.
  const justSaved = useRef<string | null>(null);
  useEffect(() => {
    if (rule && rule.id === justSaved.current) { justSaved.current = null; return; }
    setDraft(rule ? fromRule(rule) : blank(seedDatasetId || '')); setPreview(null); setNote(null); setConfirmDelete(false);
  }, [rule?.id, seedDatasetId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const controller = new AbortController();
    void datasetClient.list(controller.signal).then(answer => setDatasets(answer.datasets.filter(item => item.status !== 'withdrawn'))).catch(() => { if (!controller.signal.aborted) setUnread('list'); });
    return () => controller.abort();
  }, [tries]);
  useEffect(() => {
    if (!draft.datasetId) { setDetail(null); return; }
    const controller = new AbortController();
    void datasetClient.detail(draft.datasetId, controller.signal).then(value => { setDetail(value); setUnread(current => current === 'detail' ? null : current); }).catch(() => { if (!controller.signal.aborted) { setDetail(null); setUnread('detail'); } });
    return () => controller.abort();
  }, [draft.datasetId, tries]);
  useEffect(() => { if (preview) previewRef.current?.scrollIntoView({ block: 'nearest' }); }, [preview]);

  const dataset = detail?.dataset.id === draft.datasetId ? detail.dataset : null;
  const live = useMemo(() => dataset?.columns.filter(column => column.missingSince === undefined) ?? [], [dataset]);
  const numbers = live.filter(column => column.type === 'number');
  const time = live.find(column => column.role === 'time' && (column.type === 'date' || column.type === 'datetime'));
  // A revised rule: the edition is a key column (an accession number, an as-of date); the order is a date column.
  const keyColumns = useMemo(() => (dataset?.key ?? []).map(id => live.find(column => column.id === id)).filter((column): column is NonNullable<typeof column> => Boolean(column)), [dataset, live]);
  const editions = keyColumns.filter(column => column.id !== draft.column);
  const dates = live.filter(column => column.type === 'date' || column.type === 'datetime');
  const revised = draft.kind === 'revised';
  const figureIds = revised ? keyColumns.filter(column => column.id !== draft.edition && column.id !== draft.order).map(column => column.id) : (dataset?.key ?? []).filter(id => id !== time?.id);
  const groupWords = dataset ? (figureIds.map(id => live.find(column => column.id === id)?.name).filter(Boolean).join(' and ') || '') : '';
  const group = groupWords ? `a ${groupWords}` : 'the dataset';
  // A new dataset or kind picks its first number column; a change rule needs a date column.
  useEffect(() => {
    if (!dataset || draft.kind === 'health') return;
    if (!numbers.some(column => column.id === draft.column)) setDraft(current => ({ ...current, column: numbers[0]?.id ?? '' }));
  }, [dataset, draft.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  // A revised rule guesses its edition (a key column named like an accession number, a version or an as-of date, else a
  // date key) and its order (the edition when it is a date, else a filed or as-of date). The operator can change both.
  useEffect(() => {
    if (!dataset || !revised) return;
    const named = (pattern: RegExp) => (column: { name: string }) => pattern.test(column.name);
    const editionNames = /accession|filing|edition|vintage|version|as.?of|release/i, orderNames = /filed|as.?of|published|released|reported|updated|date/i;
    const edition = editions.some(column => column.id === draft.edition) ? draft.edition
      : (editions.find(named(editionNames)) ?? editions.find(column => column.type === 'date' || column.type === 'datetime'))?.id ?? '';
    const editionColumn = live.find(column => column.id === edition);
    const order = dates.some(column => column.id === draft.order) ? draft.order
      : editionColumn && (editionColumn.type === 'date' || editionColumn.type === 'datetime') ? editionColumn.id : (dates.find(named(orderNames)) ?? dates[0])?.id ?? '';
    if (edition !== draft.edition || order !== draft.order) setDraft(current => ({ ...current, edition, order }));
  }, [dataset, revised, draft.column]); // eslint-disable-line react-hooks/exhaustive-deps
  const grant = dataset?.grants.sensitivity ?? 'normal';
  const allowed = channels.filter(channel => grant === 'normal' || (grant === 'private' ? channel.kind !== 'agent' && channel.kind !== 'grok' : channel.kind === 'report'));
  const input = toInput(draft);
  const inputKey = typeof input === 'string' ? '' : JSON.stringify(input);
  const column = live.find(item => item.id === draft.column) ?? null;
  const names = { edition: live.find(item => item.id === draft.edition)?.name, order: live.find(item => item.id === draft.order)?.name };
  const sentence = typeof input === 'string' ? '' : datasetConditionSentence(input.condition, column, group, names);
  const changeNeedsDate = draft.kind === 'change' && dataset && !time;
  const revisedNeeds = revised && dataset ? (!editions.length ? 'A revised rule needs a key column that tells reports apart, such as an accession number or an as-of date. Add one to the key in the dataset’s Columns first.'
    : !dates.length ? 'A revised rule needs a date column that says which report is newer, such as a filed date.' : !figureIds.length ? 'The key needs a column besides the edition and the date to say which figure a row is.' : '') : '';

  const act = async (work: () => Promise<string | void>) => {
    setBusy(true); setNote(null);
    try { const text = await work(); if (text) setNote({ kind: 'ok', text }); } catch (error) { setNote({ kind: 'error', text: error instanceof Error ? error.message : 'That did not work.' }); } finally { setBusy(false); }
  };
  const check = () => act(async () => { if (typeof input === 'string') throw Error(input); setPreview({ draft: inputKey, answer: await alertsApi.previewDatasetRule(input) }); });
  const save = () => act(async () => {
    if (typeof input === 'string') throw Error(input);
    const result = rule ? await alertsApi.updateDatasetRule(rule.id, input) : await alertsApi.createDatasetRule(input);
    if (!rule) justSaved.current = result.datasetRule.id;
    onSaved(result.datasetRule);
    return 'Saved. Each new version of the dataset is checked as it arrives; the rule is listed in Analytics under Used in.';
  });
  const set = (patch: Partial<Draft>) => setDraft(current => ({ ...current, ...patch }));
  const answer = preview?.draft === inputKey ? preview.answer : null;

  return <section className="alerts-editor alerts-rule ge-card" aria-label={rule ? `${rule.name} settings` : 'New data rule'}>
    <header className="alerts-section-head"><h2>{rule ? rule.name : 'New data rule'}</h2>{sentence ? <p className="alerts-sentence">{sentence}.</p> : <p>Choose a live dataset and the number to watch. The app reads the rows itself; no model runs.</p>}</header>
    {rule?.problem && <p className="alerts-error" role="alert">Not watching: {rule.problem}</p>}
    <label className="alerts-field"><span className="alerts-field-head"><span>Name</span><small>{draft.name.length} of 80</small></span>
      <input value={draft.name} maxLength={80} placeholder="For example, Port calls fall" onChange={event => set({ name: event.target.value })} /></label>
    <label className="alerts-field"><span className="alerts-field-head"><span>Dataset</span><small>{rule ? 'A rule stays with its dataset' : 'A live dataset in Analytics'}</small></span>
      <select value={draft.datasetId} disabled={Boolean(rule)} onChange={event => set({ datasetId: event.target.value, column: '' })}>
        <option value="">{unread === 'list' ? 'The datasets could not be read' : datasets === null ? 'Reading datasets…' : datasets.length ? 'Choose a dataset' : 'No live dataset yet'}</option>
        {(datasets ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        {rule && datasets && !datasets.some(item => item.id === rule.datasetId) && <option value={rule.datasetId}>{rule.datasetName || 'A removed dataset'}</option>}
      </select></label>
    {unread && <ReadProblem onRetry={again}>{unread === 'list' ? 'The list of datasets could not be read.' : 'The columns of this dataset could not be read.'}</ReadProblem>}
    {draft.datasetId && <>
      <div className="alerts-choices" role="radiogroup" aria-label="When">
        {KINDS.map(([kind, label]) => <label key={kind}><input type="radio" name="alerts-data-kind" checked={draft.kind === kind} onChange={() => set({ kind })} />{label}</label>)}
      </div>
      {draft.kind !== 'health' && <div className="alerts-row-fields">
        <label className="alerts-field"><span className="alerts-field-head"><span>Figure</span><small>A number column</small></span>
          <select value={draft.column} onChange={event => set({ column: event.target.value })}>{numbers.length ? numbers.map(item => <option key={item.id} value={item.id}>{item.name}{item.unit ? ` (${item.unit})` : ''}</option>) : <option value="">No number column</option>}</select></label>
        {revised ? <>
          <label className="alerts-field"><span className="alerts-field-head"><span>Reported in</span><small>A key column</small></span>
            <select value={draft.edition} onChange={event => set({ edition: event.target.value })}>{editions.length ? editions.map(item => <option key={item.id} value={item.id}>{item.name}</option>) : <option value="">No key column</option>}</select></label>
          <label className="alerts-field"><span className="alerts-field-head"><span>Newest by</span><small>A date column</small></span>
            <select value={draft.order} onChange={event => set({ order: event.target.value })}>{dates.length ? dates.map(item => <option key={item.id} value={item.id}>{item.name}</option>) : <option value="">No date column</option>}</select></label>
          <label className="alerts-field"><span className="alerts-field-head"><span>By more than</span><small>%, 0 = any</small></span>
            <input type="number" inputMode="decimal" min={0} max={1000} value={draft.revisedPercent} onChange={event => set({ revisedPercent: event.target.value })} /></label>
        </> : draft.kind === 'threshold' ? <>
          <label className="alerts-field"><span className="alerts-field-head"><span>Is</span></span>
            <select value={draft.op} onChange={event => set({ op: event.target.value as Draft['op'] })}><option value="below">below</option><option value="above">above</option></select></label>
          <label className="alerts-field"><span className="alerts-field-head"><span>The line</span>{column?.unit && <small>{column.unit}</small>}</span>
            <input type="number" inputMode="decimal" value={draft.value} placeholder="For example, 20" onChange={event => set({ value: event.target.value })} /></label>
        </> : <>
          <label className="alerts-field"><span className="alerts-field-head"><span>Way</span></span>
            <select value={draft.direction} onChange={event => set({ direction: event.target.value as Draft['direction'] })}><option value="falls">falls below</option><option value="rises">rises above</option></select></label>
          <label className="alerts-field"><span className="alerts-field-head"><span>By more than</span><small>%</small></span>
            <input type="number" inputMode="decimal" min={0} max={1000} value={draft.percent} onChange={event => set({ percent: event.target.value })} /></label>
          <label className="alerts-field"><span className="alerts-field-head"><span>Its average over</span><small>days, 2 to 366</small></span>
            <input type="number" inputMode="numeric" min={2} max={366} value={draft.days} onChange={event => set({ days: event.target.value })} /></label>
        </>}
      </div>}
      {draft.kind === 'health' && <fieldset className="alerts-field"><legend className="alerts-field-head"><span>Events</span><small>Any of these</small></legend>
        {DATASET_HEALTH_EVENTS.map(event => <label key={event} className="alerts-switch"><input type="checkbox" checked={draft.events.includes(event)} onChange={changeEvent => set({ events: changeEvent.target.checked ? [...draft.events, event] : draft.events.filter(item => item !== event) })} />{DATASET_HEALTH_LABEL[event]}</label>)}
      </fieldset>}
      {changeNeedsDate ? <p className="alerts-error" role="alert">A change rule compares rows over time. Mark a date column as Time in the dataset’s Columns first.</p>
        : revisedNeeds ? <p className="alerts-error" role="alert">{revisedNeeds}</p>
        : sentence && <p className="alerts-note">{revised ? `Each version’s new and changed rows are compared with the same ${groupWords}’s report just before; a first report has nothing to differ from, and a blank is missing, not zero. One alert per ${names.edition ?? 'report'}, listing its changed figures.`
          : draft.kind !== 'health' ? `Each version’s new and changed rows are checked; ${draft.kind === 'change' ? `the average is of the same ${groupWords || 'dataset'}’s rows in the ${draft.days || '…'} days before each row (at least two; a blank is missing, not zero)` : 'a blank figure is missing, not zero'}. One alert per ${groupWords || 'dataset'}; later versions join it for 72 hours.` : 'One alert per event; it joins later ones for 72 hours.'}</p>}
      <div className="alerts-row-fields">
        <label className="alerts-field"><span className="alerts-field-head"><span>Importance</span><small>The tier its alerts take</small></span>
          <select value={draft.importance} onChange={event => set({ importance: event.target.value as Draft['importance'] })}><option value="interrupt">Interrupt</option><option value="digest">Digest</option></select></label>
        <NotifyField value={draft.notifyAt} onChange={notifyAt => set({ notifyAt })} />
      </div>
      <SendToField channels={allowed} value={draft.sendTo.filter(ref => allowed.some(channel => channel.id === ref.channelId))} onChange={sendTo => set({ sendTo })} />
      {grant !== 'normal' && <p className="alerts-note">{grant === 'private' ? 'This dataset is kept from models, so its alerts go to no agent.' : 'This dataset stays on this computer, so its alerts stay in the app and the daily digest.'}</p>}
      <label className="alerts-switch"><input type="checkbox" checked={draft.enabled} onChange={event => set({ enabled: event.target.checked })} />Check new versions for this rule</label>
    </>}
    {answer && <div ref={previewRef} className="alerts-status" role="status">
      <p>{answer.rowsRead || answer.fired || answer.note ? (draft.kind === 'health'
        ? `${answer.fired ? `${answer.fired} version${answer.fired === 1 ? '' : 's'}` : 'No version'} of the last ${answer.days} days would have raised it.`
        : revised ? (answer.fired ? `${formatFigure(answer.fired)} figure${answer.fired === 1 ? '' : 's'} in version ${answer.revision} differ${answer.fired === 1 ? 's' : ''} from the report before; one alert per ${names.edition ?? 'report'}, so ${answer.groups} alert${answer.groups === 1 ? '' : 's'}.`
          : `No figure in version ${answer.revision} differs from the report before.`)
        : `${answer.fired ? `${formatFigure(answer.fired)} row${answer.fired === 1 ? '' : 's'} in ${answer.groups} ${answer.groups === 1 ? 'group' : 'groups'}` : 'No row'} of version ${answer.revision} would have met this rule.`) : 'There is nothing to check yet.'}
        {answer.notCompared ? ` ${formatFigure(answer.notCompared)} row${answer.notCompared === 1 ? ' had' : 's had'} ${revised ? 'no date to order it by' : 'too little earlier data to compare'}.` : ''}{answer.note ? ` ${answer.note}` : ''}</p>
      {answer.examples.length > 0 && <ul className="alerts-reasons">{answer.examples.slice(0, 3).map(row => <DatasetRowItem key={row.key} row={row} column={column ? { id: column.id, name: column.name, ...(column.unit ? { unit: column.unit } : {}) } : undefined} days={draft.kind === 'change' ? Number(draft.days) : undefined} />)}</ul>}
    </div>}
    <div className="alerts-actions">
      <button type="button" className="ge-btn" disabled={busy || typeof input === 'string' || Boolean(changeNeedsDate) || Boolean(revisedNeeds)} onClick={() => void check()}>{answer ? 'Check again' : 'Check the data'}</button>
      <button type="button" className="ge-btn ge-btn-primary" disabled={busy || typeof input === 'string' || Boolean(changeNeedsDate) || Boolean(revisedNeeds)} onClick={() => void save()}>{rule ? 'Save changes' : 'Save rule'}</button>
      {draft.datasetId && <button type="button" className="ge-btn" onClick={() => openWindow('analytics', 'Analytics', { datasetId: draft.datasetId, datasetOpen: Date.now() })}><Table2 />Open the dataset</button>}
      {rule && !confirmDelete && <button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 />Delete rule</button>}
    </div>
    {typeof input === 'string' && draft.datasetId && <p className="alerts-note">{input}</p>}
    {rule && confirmDelete && <div className="alerts-confirm" role="group" aria-label="Confirm deleting this rule">
      <p>Delete “{rule.name}” and its {alertCount} alert{alertCount === 1 ? '' : 's'}? Its use of the dataset stops. Alert records already in Unified Memory stay there.</p>
      <button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={() => void act(async () => { await alertsApi.deleteDatasetRule(rule.id); onDeleted(); return 'Rule deleted with its alerts.'; })}>Delete</button>
      <button type="button" className="ge-btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
    </div>}
    {note && <p className={note.kind === 'error' ? 'alerts-error' : 'alerts-status'} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
  </section>;
}
