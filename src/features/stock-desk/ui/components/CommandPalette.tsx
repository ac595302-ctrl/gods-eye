import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CornerDownLeft, Search, X } from 'lucide-react';
import { clearSearchHistory, recentSearches, recordSearch, removeSearch, searchHistoryDetail, setSearchHistoryEnabled, useSearchHistory } from '../../../unified-memory/searchHistory/searchHistory';
import { deskCommands, type DeskCommand, type SavedDeskView } from '../lib/commandRegistry';
import { searchAssets, type SearchResult } from '../lib/api';
import AssetIdentity from './AssetIdentity';
import './commandPalette.css';
import { isHTMLElement } from '../../../../platform/dom/realmSafe';

const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
/** A word can be a ticker when it is short or has the marks of one. "nvidia" is a name: it waits for the search. */
const couldBeTicker = (symbol: string) => symbol.length <= 5 || /[0-9.\-^=]/.test(symbol);
const EXAMPLES = ['NVDA fin', 'macro', 'ask What moved today?', 'link red', 'save view Morning'];
type Choice = { id: string; run(): void; content: ReactNode; recent?: string };

/** The desk's one search (⌘K or the round button): an instrument by its name or symbol, a section, "ask …", "link red" or
 * a saved view. Arrows choose, Enter runs, Escape closes and returns focus. Nothing runs by itself: Ask only drafts. */
export function CommandPalette({ symbol, views, onRun, onInstrument, onClose }: { symbol: string | null; views: SavedDeskView[]; onRun(command: DeskCommand): void; onInstrument(symbol: string): void; onClose(): void }) {
  const [query, setQuery] = useState(''), [active, setActive] = useState(0), [found, setFound] = useState<{ query: string; results: SearchResult[]; failed?: boolean }>({ query: '', results: [] }), [confirmClear, setConfirmClear] = useState(false);
  const input = useRef<HTMLInputElement>(null), returnFocus = useRef<Element | null>(null), ran = useRef(false), listId = useId();
  const history = useSearchHistory(), text = query.trim().slice(0, 64);
  useEffect(() => {
    returnFocus.current = (input.current?.ownerDocument ?? document).activeElement;
    input.current?.focus();
    // Closing without a command returns focus; a command that ran moves focus to where it went (a jump focuses its section).
    return () => { if (!ran.current && isHTMLElement(returnFocus.current) && returnFocus.current.isConnected) returnFocus.current.focus({ preventScroll: true }); };
  }, []);
  // Names and symbols from the instrument search, one read per pause in typing. "ask …" and "save view …" are not names.
  const named = text && !/^(ask|save|link|unlink|view)\b/i.test(text) ? text : '';
  useEffect(() => {
    if (!named) { setFound({ query: '', results: [] }); return; }
    const owner = new AbortController();
    const timer = setTimeout(() => { void searchAssets(named, owner.signal).then((data) => { if (!owner.signal.aborted) setFound({ query: named, results: (Array.isArray(data) ? data : []).filter((item) => SYMBOL.test(item.symbol)).slice(0, 8) }); })
      .catch(() => { if (!owner.signal.aborted) setFound({ query: named, results: [], failed: true }); }); }, 250);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [named]);
  const searching = Boolean(named) && found.query !== named;

  const finish = (action: () => void) => { ran.current = true; onClose(); action(); };
  const open = (value: string) => finish(() => { recordSearch('stock-desk', value); onInstrument(value); });
  const groups = useMemo(() => {
    const commands = deskCommands(query, { symbol, views }).filter((command) => !('symbol' in command.action) || !command.action.symbol || command.action.symbol === symbol || couldBeTicker(command.action.symbol));
    const commandRows: Choice[] = commands.map((command) => ({ id: command.id, run: () => finish(() => onRun(command)), content: <><code>{command.code}</code><span><strong>{command.label}</strong><small>{command.detail}</small></span></> }));
    const results = named ? found.results : [], instrumentRows: Choice[] = results.map((item) => ({ id: `instrument:${item.symbol}`, run: () => open(item.symbol), content: <><AssetIdentity symbol={item.symbol} /><span><strong>{item.displaySymbol || item.symbol}</strong><small>{item.description}</small></span><em>{item.type === 'Common Stock' ? 'Stock' : item.type}</em></> }));
    const recentRows: Choice[] = text ? [] : recentSearches('stock-desk', '', 5, history).map((entry) => ({ id: `recent:${entry.key}`, recent: entry.key, run: () => open(entry.query), content: <><AssetIdentity symbol={entry.query} /><span><strong>{entry.query}</strong><small>{searchHistoryDetail(entry)}</small></span></> }));
    // An exact symbol keeps its commands first ("NVDA fin"); a name shows the instruments it found first.
    const exact = results.some((item) => item.symbol === text.split(/\s+/)[0]?.toUpperCase()) || /\s/.test(text);
    const instrumentGroup = { name: 'Instruments', rows: instrumentRows }, commandGroup = { name: text ? 'Go to' : 'On this desk', rows: commandRows };
    return [{ name: 'Recent searches', rows: recentRows }, ...(exact ? [commandGroup, instrumentGroup] : [instrumentGroup, commandGroup])].filter((group) => group.rows.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, symbol, views, found, history, named, text]);
  const choices = groups.flatMap((group) => group.rows);
  useEffect(() => setActive(0), [query, found]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setActive((value) => Math.min(choices.length - 1, value + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
    else if (event.key === 'Enter' && event.target === input.current) { event.preventDefault(); choices[active]?.run(); }
  };
  let index = -1;
  return (
    <div className="stock-palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="stock-palette" role="dialog" aria-modal="true" aria-label="Stock Desk search and commands" onKeyDown={onKeyDown}>
        <label className="stock-palette-input">
          <Search size={17} strokeWidth={1.6} aria-hidden="true" />
          <input ref={input} value={query} onChange={(event) => setQuery(event.target.value)} role="combobox" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={choices[active] ? `${listId}-${active}` : undefined} aria-label="Search instruments and commands" placeholder="A company, a symbol or a command"
            autoComplete="off" spellCheck={false} maxLength={200} />
          <button type="button" aria-label="Close search" onClick={onClose}><X size={16} strokeWidth={1.5} aria-hidden="true" /></button>
        </label>
        <div id={listId} role="listbox" aria-label="Matches" className="stock-palette-list">
          {groups.map((group) => <div key={group.name} role="group" aria-label={group.name}><p aria-hidden="true">{group.name}</p>
            {group.rows.map((row) => { index += 1; const at = index; return <div key={row.id} id={`${listId}-${at}`} role="option" aria-selected={at === active} className={row.recent ? 'stock-symbol-recent' : undefined} ref={(node) => { if (node && at === active) node.scrollIntoView({ block: 'nearest' }); }} onMouseMove={() => setActive(at)} onMouseDown={(event) => event.preventDefault()} onClick={row.run}>
              {row.content}
              {row.recent && <button type="button" aria-label="Remove from search history" title="Remove from search history" onClick={(event) => { event.stopPropagation(); removeSearch('stock-desk', row.recent!); }}><X size={13} strokeWidth={1.5} aria-hidden="true" /></button>}
            </div>; })}
            {group.name === 'Recent searches' && <div className="stock-palette-history">{confirmClear ? <><button type="button" onClick={() => { clearSearchHistory('stock-desk'); setConfirmClear(false); input.current?.focus(); }}>Clear all Stock Desk searches</button><button type="button" onClick={() => setConfirmClear(false)}>Keep</button></>
              : <><button type="button" onClick={() => setConfirmClear(true)}>Clear</button><button type="button" title="Stop keeping Stock Desk searches. Turn it on again in Settings › Memory." onClick={() => { setSearchHistoryEnabled(false, 'stock-desk'); input.current?.focus(); }}>Stop keeping them</button></>}</div>}
          </div>)}
          {!choices.length && <p className="stock-palette-empty" role="status">{searching ? 'Finding instruments…' : found.failed ? 'The instrument search did not answer. Type the exact symbol, or try again.' : 'Nothing matches. Type a company, a symbol such as NVDA, a section or “ask” and a question.'}</p>}
        </div>
        <footer>{text ? <span><CornerDownLeft size={13} strokeWidth={1.6} aria-hidden="true" />opens the selected line</span> : EXAMPLES.map((example) => <button key={example} type="button" onClick={() => { setQuery(example); input.current?.focus(); }}>{example}</button>)}</footer>
      </div>
    </div>
  );
}
