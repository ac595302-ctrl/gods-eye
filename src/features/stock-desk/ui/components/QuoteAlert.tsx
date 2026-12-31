import { useState, type FormEvent } from 'react';
import { createMarketRule, ruleCondition, type QuoteMetric } from '../lib/marketRules';

const NUMBER = /^[+-]?\d[\d,]*(?:\.\d+)?$/;
/** A price or day-move alert for one instrument, checked on the server each minute. The starting level is 5% above the
 * price on view, or a 3% day move. */
export function QuoteAlert({ symbol, price, onDone }: { symbol: string; price?: number; onDone(text: string): void }) {
  const start = (metric: QuoteMetric, side: 'above' | 'below') => metric === 'changePct' ? side === 'above' ? '3' : '-3' : price ? (price * (side === 'above' ? 1.05 : 0.95)).toFixed(price < 1 ? 4 : 2) : '';
  const [metric, setMetric] = useState<QuoteMetric>('price'), [side, setSide] = useState<'above' | 'below'>('above'), [value, setValue] = useState(() => start('price', 'above')), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault(); const typed = value.trim();
    if (!NUMBER.test(typed)) { setError('Write a number, for example 150 or 2.5.'); return; }
    setBusy(true); setError('');
    try { const rule = await createMarketRule({ kind: 'quote', symbol, metric, comparator: side, value: Number(typed.replace(/,/g, '')) }); onDone(`Alert set: ${symbol}, ${ruleCondition(rule).toLowerCase()}. It is checked each minute and appears in Alerts and Needs attention.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The alert could not be set.'); setBusy(false); }
  };
  return <form className="desk-form" onSubmit={save} aria-label={`Alert for ${symbol}`}>
    <label>When the<select value={metric} onChange={(event) => { const next = event.target.value as QuoteMetric; setMetric(next); setValue(start(next, side)); }}><option value="price">price</option><option value="changePct">day change</option></select></label>
    <label>is<select value={side} onChange={(event) => { const next = event.target.value as 'above' | 'below'; setSide(next); setValue(start(metric, next)); }}><option value="above">at or above</option><option value="below">at or below</option></select></label>
    <label className="desk-form-wide">{metric === 'price' ? 'This price, in dollars' : 'This change, in percent'}<span className="ge-field"><input inputMode="decimal" value={value} maxLength={16} onChange={(event) => setValue(event.target.value)} /></span></label>
    {error && <p role="alert" className="desk-error">{error}</p>}
    <button type="submit" className="ge-btn ge-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Set the alert'}</button>
  </form>;
}
