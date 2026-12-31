import {openAlerts} from '../../../alerts/runtime/alertSignals';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { useEffect, useState } from 'react';
import { Pause, Play, Plus, Trash2, X } from 'lucide-react';
import { createMarketRule, importLegacyTerminalRules, removeMarketRule, ruleCondition, ruleStatus, setMarketRuleEnabled, useMarketRules, type MarketRuleDraft, type QuoteMetric } from '../lib/marketRules';
import './marketRules.css';

type Kind = 'price' | 'changePct' | 'volume' | 'rsi' | 'cross' | 'extreme' | 'filing' | 'news';
const KINDS: Array<{ id: Kind; label: string }> = [
  { id: 'price', label: 'Price' }, { id: 'changePct', label: 'Day change' }, { id: 'volume', label: 'Volume' }, { id: 'rsi', label: 'RSI' }, { id: 'cross', label: 'Average cross' },
  { id: 'extreme', label: '52-week high or low' }, { id: 'filing', label: 'Filing' }, { id: 'news', label: 'News' },
];
const AVERAGES = [[20, 50], [50, 200], [10, 20]] as const;
const FORM_HINTS: Record<string, string> = { '10-K': 'Annual report', '10-Q': 'Quarterly report', '8-K': 'Current report', '4': 'Insider transaction', '144': 'Proposed insider sale',
  '13F-HR': 'Institutional holdings', '20-F': 'Annual report (foreign)', '6-K': 'Current report (foreign)', 'S-1': 'Registration', 'DEF 14A': 'Proxy statement', 'SC 13D': 'Stake above 5% (active)', 'SC 13G': 'Stake above 5% (passive)' };
const EQUITY = /^[A-Z]{1,5}(?:\.[A-Z]{1,2})?$/;

/** Alerts for one instrument (asset view) or all of them (Terminal). Rules are checked on the server; a fired rule
 * appears in Needs attention, where Done, Later and Dismiss are recorded on the instrument (adaptation plan §3.5). */
export function MarketRulesPanel({ symbol, referencePrice, migrateLegacy = false, startSymbol, startPrice }: { symbol?: string; referencePrice?: number; migrateLegacy?: boolean; /** The instrument a new alert starts on, and its price. */ startSymbol?: string; startPrice?: number }) {
  const { data, error } = useMarketRules(symbol);
  const [open, setOpen] = useState(false), [kind, setKind] = useState<Kind>('price'), [comparator, setComparator] = useState<'above' | 'below'>('above');
  const [value, setValue] = useState(''), [forms, setForms] = useState<string[]>(['8-K']), [keywords, setKeywords] = useState(''), [target, setTarget] = useState(symbol || '');
  const [busy, setBusy] = useState(false), [formError, setFormError] = useState(''), [averages, setAverages] = useState(0), [notice, setNotice] = useState<string[]>([]);
  useEffect(() => { setTarget(symbol || ''); setOpen(false); setFormError(''); }, [symbol]);
  useEffect(() => { if (migrateLegacy) void importLegacyTerminalRules().then(setNotice).catch(() => undefined); }, [migrateLegacy]);
  // A starting level when the form opens or the type changes (5% from the current price, or a 3% day move); later quotes
  // never overwrite what the operator typed.
  useEffect(() => {
    if (open) setValue(kind === 'rsi' ? (comparator === 'above' ? '70' : '30') : kind === 'price' && (referencePrice || (target === startSymbol && startPrice)) ? ((referencePrice || startPrice || 0) * (comparator === 'above' ? 1.05 : 0.95)).toFixed(2) : kind === 'changePct' ? (comparator === 'above' ? '3' : '-3') : '');
  }, [open, kind, comparator]); // eslint-disable-line react-hooks/exhaustive-deps
  const quoteKind = kind === 'price' || kind === 'changePct' || kind === 'volume', technicalKind = kind === 'rsi' || kind === 'cross' || kind === 'extreme';
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const ticker = (symbol || target).trim().toUpperCase();
    if (!ticker) { setFormError('Enter a symbol.'); return; }
    const draft: MarketRuleDraft = quoteKind ? { kind: 'quote', symbol: ticker, metric: kind as QuoteMetric, comparator, value: Number(value) }
      : kind === 'rsi' ? { kind: 'technical', symbol: ticker, signal: 'rsi', period: 14, comparator, value: Number(value) }
      : kind === 'cross' ? { kind: 'technical', symbol: ticker, signal: 'cross', fast: AVERAGES[averages][0], slow: AVERAGES[averages][1], comparator }
      : kind === 'extreme' ? { kind: 'technical', symbol: ticker, signal: 'extreme', comparator }
      : kind === 'filing' ? { kind: 'filing', symbol: ticker, forms } : { kind: 'news', symbol: ticker, keywords: keywords.split(',').map((word) => word.trim()).filter(Boolean) };
    setBusy(true); setFormError('');
    try { await createMarketRule(draft); setOpen(false); setKeywords(''); } catch (reason) { setFormError(reason instanceof Error ? reason.message : 'The alert could not be saved.'); } finally { setBusy(false); }
  };
  const act = async (work: () => Promise<unknown>) => { try { await work(); } catch (reason) { setFormError(reason instanceof Error ? reason.message : 'The change could not be saved.'); } };
  const rules = data?.rules || [];
  const filingAllowed = EQUITY.test((symbol || target).trim().toUpperCase()) || !(symbol || target);
  return (
    <section className="market-rules" aria-label={symbol ? `Alerts for ${symbol}` : 'Alerts'}>
      <header className="ge-section-head">
        <h3>Alerts</h3>
        <button type="button" className="ge-btn ge-btn-small" onClick={()=>openAlerts({marketRule:{symbol:symbol||startSymbol}})}>Customize in Alerts</button>
        <button type="button" className="ge-btn ge-btn-small" aria-expanded={open} onClick={() => { if (!open && !symbol && startSymbol) setTarget(startSymbol); setOpen((value) => !value); setFormError(''); }}>
          {open ? <X size={14} strokeWidth={1.5} aria-hidden="true" /> : <Plus size={14} strokeWidth={1.5} aria-hidden="true" />}{open ? 'Cancel' : 'New alert'}
        </button>
      </header>
      {notice.length > 0 && <div className="ge-card market-rules-notice" role="status">
        <p>Your Terminal alerts are now checked when this view is closed too. {notice.length === 1 ? 'One alert' : `${notice.length} alerts`} could not move:</p>
        <ul>{notice.map((line) => <li key={line}>{line}</li>)}</ul>
        <button type="button" className="ge-btn ge-btn-small" onClick={() => setNotice([])}>Got it</button>
      </div>}
      {open && <form className="ge-card market-rules-form" onSubmit={submit} aria-label="New alert">
        <div className="ge-tabs market-rules-kinds" role="group" aria-label="What to watch">
          {KINDS.map((item) => <button key={item.id} type="button" className="ge-tab" aria-pressed={kind === item.id} disabled={(item.id === 'filing' || item.id === 'news') && !filingAllowed} onClick={() => setKind(item.id)}>{item.label}</button>)}
        </div>
        <div className="market-rules-fields">
          {!symbol && <label className="market-rules-field"><span>Symbol</span><span className="ge-field"><input value={target} onChange={(event) => setTarget(event.target.value.toUpperCase())} placeholder="NVDA" maxLength={12} autoComplete="off" spellCheck={false} /></span></label>}
          {kind === 'cross' && <label className="market-rules-field"><span>Averages</span>
            <select value={averages} onChange={(event) => setAverages(Number(event.target.value))}>{AVERAGES.map(([fast, slow], index) => <option key={fast} value={index}>{fast} and {slow} days</option>)}</select></label>}
          {(quoteKind || technicalKind) && <label className="market-rules-field"><span>{kind === 'cross' ? `When the ${AVERAGES[averages][0]}-day average goes` : kind === 'extreme' ? 'When it makes a new' : 'When it is'}</span>
            <select value={comparator} onChange={(event) => setComparator(event.target.value as 'above' | 'below')}><option value="above">{kind === 'cross' ? `above the ${AVERAGES[averages][1]}-day` : kind === 'extreme' ? '52-week high' : 'at or above'}</option><option value="below">{kind === 'cross' ? `below the ${AVERAGES[averages][1]}-day` : kind === 'extreme' ? '52-week low' : 'at or below'}</option></select></label>}
          {(quoteKind || kind === 'rsi') && <label className="market-rules-field"><span>{kind === 'price' ? 'Price' : kind === 'changePct' ? 'Day change (%)' : kind === 'rsi' ? 'RSI level (14 days)' : 'Shares traded'}</span>
            <span className="ge-field"><input inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} placeholder={kind === 'volume' ? '50000000' : ''} required /></span></label>}
          {kind === 'news' && <label className="market-rules-field" data-wide><span>Words or phrases, with commas (optional)</span>
            <span className="ge-field"><input value={keywords} onChange={(event) => setKeywords(event.target.value)} placeholder="buyback, guidance, lawsuit" maxLength={340} /></span></label>}
        </div>
        {kind === 'filing' && <div className="market-rules-forms" role="group" aria-label="Forms (none chosen means any)">
          {(data?.forms || Object.keys(FORM_HINTS)).map((form) => <button key={form} type="button" className="ge-tab" title={FORM_HINTS[form]} aria-pressed={forms.includes(form)}
            onClick={() => setForms((current) => current.includes(form) ? current.filter((item) => item !== form) : [...current, form])}>{form}</button>)}
          <small>{forms.length ? forms.map((form) => FORM_HINTS[form] || form).join(' · ') : 'Any form'}</small>
        </div>}
        <p className="market-rules-explain">{quoteKind ? 'Checked each minute against the real-time last sale, or the close when the market is shut. It notifies you once when the condition starts, and again only after it ends.'
          : technicalKind ? 'Calculated every 30 minutes from completed daily bars. Today counts only after the close, so nothing is announced on an unfinished day.'
          : kind === 'filing' ? 'Checked every 30 minutes at the SEC. Filings are saved to Memory on the company, and each new one notifies you.'
          : 'Checked every 5 minutes in the Memory articles about the company. Each new match notifies you.'}</p>
        {formError && <p role="alert" className="market-rules-error">{formError}</p>}
        <div className="market-rules-actions"><button type="submit" className="ge-btn ge-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save alert'}</button></div>
      </form>}
      {!open && formError && <p role="alert" className="market-rules-error">{formError}</p>}
      {error && <p className="market-rules-error" role="alert">{error}</p>}
      {data && (rules.length ? <ul className="ge-card ge-rows market-rules-list">
        {rules.map((rule) => {
          const status = ruleStatus(rule), name = `${rule.symbol ? rule.symbol + ': ' : ''}${ruleCondition(rule)}`;
          return <li key={rule.id} className="ge-row" data-plain data-tone={status.tone}>
            <div className="ge-row-text">
              <strong>{!symbol && rule.symbol && <b>{rule.symbol}</b>}{ruleCondition(rule)}</strong>
              <small><em data-tone={status.tone}>{status.label}</em> {status.detail}</small>
            </div>
            <div className="ge-row-end">
              <button type="button" className="ge-btn ge-btn-small" onClick={()=>openAlerts({marketRule:{ruleId:rule.id}})}>Edit in Alerts</button>
              <button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label={`${rule.enabled ? 'Pause' : 'Resume'} ${name}`} title={rule.enabled ? 'Pause' : 'Resume'} onClick={() => act(() => setMarketRuleEnabled(rule.id, !rule.enabled))}>
                {rule.enabled ? <Pause size={14} strokeWidth={1.5} aria-hidden="true" /> : <Play size={14} strokeWidth={1.5} aria-hidden="true" />}</button>
              <button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label={`Remove ${name}`} title="Remove" onClick={() => act(() => removeMarketRule(rule.id))}><Trash2 size={14} strokeWidth={1.5} aria-hidden="true" /></button>
            </div>
          </li>;
        })}
      </ul> : !open && <p className="ge-card market-rules-quiet">{symbol ? `No alerts for ${symbol}.` : 'No alerts.'} Set one on a price, a day move, volume, RSI, an average cross, a filing or news. It is also checked while Stock Desk is closed.</p>)}
      {!data && !error && <LoadingSkeleton label="Reading alerts" count={2} height={54} />}
    </section>
  );
}
