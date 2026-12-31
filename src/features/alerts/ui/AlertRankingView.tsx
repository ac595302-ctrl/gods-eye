import { Suspense, useEffect, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { RowList, SectionHead, SwitchRow } from '../../../shared/ui/hubParts';
import { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';
import { JUDGE_CALLS, type AlertJudgeSettings, type AlertRankingState, type AlertSettings } from '../shared/alertTypes';
import { alertsApi } from '../runtime/alertsClient';
import { relativeTime } from './alertFormat';

/** What ranks the alerts beside the fixed rules (21 Dec 2026): the person's own records, compared on this computer, and an
 * optional model that is off until the person switches it on here. Opening the page runs no model. */
const CatalogModelControl = lazy(() => import('../../ask-ai/ui/research/CatalogModelControl'));
const CHOICE = 'ge.alerts.judge';
const some = (count: number, one: string, many = `${one}s`) => count ? [`${count} ${count === 1 ? one : many}`] : [];
const list = (items: string[]) => items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0];

export function personalWords(state: AlertRankingState['personal']): string {
  const with_ = [...some(state.follows, 'record you follow', 'records you follow'), ...some(state.holdings, 'stock you hold', 'stocks you hold'), ...some(state.watched, 'stock on your watchlist', 'stocks on your watchlist'),
    ...some(state.investigations, 'open investigation'), ...(state.meaning === 'off' ? [] : some(state.decided, 'alert you decided on', 'alerts you decided on'))];
  if (!with_.length) return 'Nothing yet, so the fixed rules rank alone. Follow a record, keep a watchlist or an investigation, or press More like this on an alert. Alerts on the same subjects then rank higher.';
  return `This computer compares each alert with ${list(with_)}. ${state.meaning === 'off' ? 'It compares names only and does not learn from your decisions, because meaning search is off. You can turn it on in Unified Files.' : state.meaning === 'waiting' ? 'It compares names now, and meaning when the search index has read the new reports.' : 'It compares names and meaning. No model runs for this.'}`;
}
export function judgeWords(settings: AlertJudgeSettings, state: AlertRankingState['judge']): string {
  const used = `${state.callsToday} of ${settings.callsPerDay} calls used today.`, last = state.lastAt ? ` Last call ${relativeTime(state.lastAt)}.` : '';
  if (state.state === 'asking') return `${used} The model reads the new alerts now.`;
  if (state.state === 'limit') return `${used} The next call is tomorrow; the fixed rules rank until then.`;
  if (state.state === 'unavailable' || state.state === 'failed') return `${used} ${state.note || ''}${last}`;
  return `${used}${last}${state.state === 'waiting' ? ' New alerts go together in the next call.' : ''}`;
}

export function AlertRanking({ settings, ranking }: { settings: AlertSettings; ranking: AlertRankingState }) {
  const { judge, systemNotifications } = settings;
  // The server's choice shows first; this computer's last choice fills in when the judge was never on.
  useState(() => { if (judge.model) try { localStorage.setItem(CHOICE, JSON.stringify({ engine: judge.engine, model: judge.model, effort: judge.effort })); } catch { /* the control shows the first ready model */ } });
  const model = useModelChoice(CHOICE, true), [busy, setBusy] = useState(false), [fault, setFault] = useState(''), changed = useRef(false);
  const save = async (next: AlertJudgeSettings) => {
    setBusy(true); setFault('');
    try { await alertsApi.putSettings({ systemNotifications, judge: next }); }
    catch (error) { setFault(error instanceof Error ? error.message : 'The setting could not be saved.'); }
    finally { setBusy(false); }
  };
  const choice = model.choice;
  // A new model or reasoning level counts at once when the judge is on; before that it is only a choice on this computer.
  useEffect(() => {
    if (!changed.current || !choice) return;
    changed.current = false;
    if (judge.enabled) void save({ ...judge, engine: choice.engine as AlertJudgeSettings['engine'], model: choice.model, effort: choice.effort });
  }, [choice?.engine, choice?.model, choice?.effort]); // eslint-disable-line react-hooks/exhaustive-deps
  const touched = <T extends unknown[]>(run: (...args: T) => void) => (...args: T) => { changed.current = true; run(...args); };
  return <section aria-label="What counts for you" className="alerts-ranking">
    <SectionHead title="What counts for you" />
    <p className="alerts-ranking-text">{personalWords(ranking.personal)}</p>
    <RowList>
      <SwitchRow title="Let a model judge new alerts" checked={judge.enabled} disabled={busy || (!judge.enabled && !model.ready)}
        text={`Alerts uses your provider plan for at most ${judge.callsPerDay} calls a day, up to 8 alerts in a call. Your provider receives headlines, publishers, scoring reasons and relevant follows. Holdings and watchlist matches stay on this computer. A model can move an alert by one lane.`}
        onChange={enabled => void save({ ...judge, enabled, ...(choice ? { engine: choice.engine as AlertJudgeSettings['engine'], model: choice.model, effort: choice.effort } : {}) })} />
    </RowList>
    <div className="alerts-ranking-row">
      <Suspense fallback={null}><CatalogModelControl label="Model and reasoning for the judge" {...model.control} disabled={busy} onEngine={touched(model.control.onEngine)} onModel={touched(model.control.onModel)} onEffort={touched(model.control.onEffort)} /></Suspense>
      <label className="alerts-ranking-limit"><span>Calls a day</span><select value={judge.callsPerDay} disabled={busy} onChange={event => void save({ ...judge, callsPerDay: Number(event.target.value) })}>
        {[...new Set([...JUDGE_CALLS, judge.callsPerDay])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    </div>
    {(judge.enabled || ranking.judge.callsToday > 0) && <p className="alerts-note" role="status">{judgeWords(judge, ranking.judge)}</p>}
    {!judge.enabled && !model.ready && !model.control.loading && <p className="alerts-note">{model.control.error || 'Connect a model in External Apps to use the judge.'}</p>}
    {fault && <p className="alerts-error" role="alert">{fault}</p>}
  </section>;
}
