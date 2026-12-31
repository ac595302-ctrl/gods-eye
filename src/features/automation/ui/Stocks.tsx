import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import AssetIdentity from '../../stock-desk/ui/components/AssetIdentity';
import { watchlist } from './flowLocal';
import { WHOLE_WATCHLIST } from '../runtime/flowModel';
import { findCompanies, companyName, type Company } from './companies';
import { Options, Toggles } from './Words';

/**
 * Which stocks a step looks at (22 Dec 2026): a person types a name or a symbol, and only a company of the app's own
 * instrument search goes into the step. "nvidia, tesla" becomes NVDA and TSLA, shown as chips with their marks.
 */
const list = (value: string) => value.toUpperCase().split(/[\s,]+/).filter(Boolean);
const nameOf = (symbol: string) => symbol === WHOLE_WATCHLIST ? 'my whole watchlist' : companyName(symbol) || symbol;
export function StockField({ label, value, onChange, onDone, max = 20 }: { label: string; value: string; onChange(value: string): void; onDone(): void; max?: number }) {
  const chosen = list(value), latest = useRef(chosen), [text, setText] = useState(''), [found, setFound] = useState<{ asked: string; items: Company[] } | null>(null), [note, setNote] = useState(''), field = useRef<HTMLInputElement>(null), owner = useRef<AbortController | null>(null);
  latest.current = chosen;
  const put = (symbols: string[]) => { latest.current = [...new Set(symbols)].slice(0, max); onChange(latest.current.join(', ')); };
  const add = (company: Company) => { put([...latest.current, company.symbol]); setText(''); setFound(null); setNote(''); field.current?.focus({ preventScroll: true }); };
  useEffect(() => () => owner.current?.abort(), []);
  // The search is the one of Stock Desk. It starts when the person pauses, and a newer word ends the older search.
  useEffect(() => {
    const asked = text.trim();
    if (!asked || asked.includes(',')) { setFound(null); return; }
    const own = new AbortController(), timer = setTimeout(() => void findCompanies(asked, own.signal).then(items => { if (!own.signal.aborted) { setFound({ asked, items }); setNote(items.length ? '' : `No stock has the name “${asked}”.`); } }, () => { if (!own.signal.aborted) setNote('The stock search does not answer now. A symbol such as NVDA also works.'); }), 240);
    return () => { clearTimeout(timer); own.abort(); };
  }, [text]);
  /** Enter, or a comma: each name that was typed becomes its company. A name that nobody has stays in the field. */
  const take = async (typed: string) => {
    const names = typed.split(/,|\s+and\s+/i).map(name => name.trim()).filter(Boolean);
    owner.current?.abort();
    const { signal } = owner.current = new AbortController(), left: string[] = [];
    let silent = false;
    for (const name of names) {
      const ready = found?.asked === name ? found.items : await findCompanies(name, signal).catch(() => null);
      if (signal.aborted) return;
      if (!ready) silent = true;
      // Without the search, a word that looks like a symbol is taken as one.
      if (ready?.[0]) put([...latest.current, ready[0].symbol]); else if (!ready && /^[A-Z]{1,5}(?:[.-][A-Z]{1,3})?$/.test(name)) put([...latest.current, name]); else left.push(name);
    }
    setText(left.join(', ')); setFound(null);
    setNote(!left.length ? '' : silent ? `The stock search does not answer now, so “${left.join('”, “')}” was not looked up. Press Enter to try again. A symbol such as NVDA also works.` : `No stock has the name “${left.join('”, “')}”.`);
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); if (text.trim()) void take(text); else onDone(); }
    else if (event.key === ',') { event.preventDefault(); if (text.trim()) void take(text); }
    else if (event.key === 'Backspace' && !text && chosen.length) put(chosen.slice(0, -1));
    else if (event.key === 'ArrowDown') { const next = event.currentTarget.closest('.flow-pop')?.querySelector<HTMLElement>('[role="menuitemradio"]'); if (next) { event.preventDefault(); next.focus(); } }
  };
  const own = watchlist(), offers = found?.items.filter(item => !chosen.includes(item.symbol)).slice(0, 6) || [];
  return (
    <div className="flow-type flow-stocks">
      {chosen.length > 0 && <ul aria-label="Chosen stocks">{chosen.map(symbol => <li key={symbol}>{symbol !== WHOLE_WATCHLIST && <AssetIdentity symbol={symbol} />}<span>{nameOf(symbol)}</span><button type="button" aria-label={`Leave out ${nameOf(symbol)}`} onClick={() => put(chosen.filter(item => item !== symbol))}><X aria-hidden="true" /></button></li>)}</ul>}
      <input ref={field} type="text" autoComplete="off" spellCheck={false} data-first="" aria-label={label} placeholder={chosen.length ? 'Add a company' : 'A company, such as Nvidia'} value={text} maxLength={120} onKeyDown={keys}
        onChange={event => { setText(event.target.value); setNote(''); }} onPaste={event => { const pasted = event.clipboardData.getData('text'); if (/,/.test(pasted)) { event.preventDefault(); void take(pasted.replace(/\n/g, ',')); } }} />
      {note && <p role="status">{note}</p>}
      {offers.length > 0 && <Options first={false} label="Stocks with this name" options={offers.map(item => ({ value: item, label: item.name, note: item.symbol, icon: <AssetIdentity symbol={item.symbol} /> }))} onPick={add} />}
      {!text && own.length > 0 && !chosen.includes(WHOLE_WATCHLIST) && <>
        <p>{chosen.length ? 'From your watchlist' : 'It checks your whole watchlist, or only these:'}</p>
        <Toggles label="Your watchlist" options={own.slice(0, 18).map(symbol => ({ value: symbol, label: symbol }))} chosen={chosen} onToggle={symbol => put(chosen.includes(symbol) ? chosen.filter(item => item !== symbol) : [...chosen, symbol])} />
        {chosen.length > 0 && <button type="button" className="flow-quiet" onClick={() => { onChange(''); onDone(); }}>Use my whole watchlist</button>}
      </>}
      {!text && !own.length && !chosen.length && <p>Your watchlist is empty, so name a company.</p>}
    </div>
  );
}
