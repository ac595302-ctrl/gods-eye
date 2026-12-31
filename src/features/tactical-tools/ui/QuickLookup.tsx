import React, { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { INVESTIGATE_TOOLS, type InvestigatePane } from './investigate/tools';
import { detectLookup, fitLookup, looksLikeHeaders, readCoordinates, type QuickLookupTool } from './investigate/detectLookup';
import { handOver, lookUp, recentLookups, useInvestigations } from './investigate/session';
import Recent from './investigate/Recent';
import { searchHistoryEntries, useSearchHistory } from '../../unified-memory/searchHistory/searchHistory';

const RUNNABLE: InvestigatePane[] = ['domain', 'host', 'history', 'username', 'company', 'spending', 'nonprofit', 'wallet', 'aircraft', 'flaw'];
/** The other tools that can also mean something by a value of this kind. A place has no company, an address no user name. */
const ALSO: Partial<Record<InvestigatePane, InvestigatePane[]>> = { domain: ['host', 'history'], history: ['domain', 'host'], username: ['company', 'history'], company: ['username', 'spending', 'nonprofit', 'flaw'], nonprofit: ['company'], aircraft: ['username'] };
const isRunnable = (pane: InvestigatePane): pane is QuickLookupTool => RUNNABLE.includes(pane);
const EXAMPLES = ['example.com', '8.8.8.8', '@example', 'Deutsche Bahn'];

/**
 * One field on the Tactical Tools overview: it names the look-up that suits what was typed, the person can choose
 * another, and nothing is sent until Look up. The tool's own line says where the value goes. All tools stand as
 * pictures under the field. A place, message headers and a kind of value that no look-up here takes open
 * their own tool with the value filled in.
 */
export default function QuickLookup({ onOpen }: { onOpen: (pane: InvestigatePane) => void }) {
  const [value, setValue] = useState('');
  const [chosen, setChosen] = useState<InvestigatePane | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const openWindow = useAppStore(state => state.openWindow);
  const guess = useMemo(() => detectLookup(value), [value]);
  const place = useMemo(() => readCoordinates(value), [value]);
  const tool = chosen ?? guess?.tool ?? null;
  const info = INVESTIGATE_TOOLS.find(item => item.id === tool);
  const runs = useInvestigations(state => state.runs), history = useSearchHistory();
  const recent = useMemo(() => recentLookups(runs, searchHistoryEntries('tactical-tools', history)).length > 0, [runs, history]);
  const run = Boolean(tool && isRunnable(tool));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!tool || !guess) return;
    // The guess cleans the value for its own tool ("@name" to "name"); another tool takes it as typed.
    const own = tool === guess.tool, subject = own ? guess.subject : value.trim();
    if (isRunnable(tool)) lookUp(tool, subject, { ...(tool === 'domain' ? { visit: false } : {}), ...((own && guess.options) || {}) });
    else handOver(tool, subject, guess.note);
    onOpen(tool);
  };
  /** Message headers are many lines, which this field cannot hold: their own tool opens with all of them. */
  const paste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text/plain');
    if (!looksLikeHeaders(text)) return;
    event.preventDefault();
    handOver('mail', text, 'These are message headers. Press Read headers to check them.');
    onOpen('mail');
  };

  const shown = guess ? [guess.tool, ...(ALSO[guess.tool] || []).filter(id => fitLookup(id, value)?.moved === false)] : [];
  return (
    <div className="tools-lookup">
      <form className="ge-composer ge-composer-line" onSubmit={submit}>
        <Search aria-hidden="true" />
        <input
          ref={field}
          value={value}
          onChange={event => { setValue(event.target.value); setChosen(null); }}
          onPaste={paste}
          placeholder="A website, a name or an address"
          aria-label="What to look up"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
        <button type="submit" className="ge-btn ge-btn-primary" disabled={!guess}><Search aria-hidden="true" /><span>{!tool || run ? 'Look up' : 'Open'}</span></button>
      </form>
      {guess && (
        <div className="tools-lookup-as" role="group" aria-label="Look up as">
          <span>Look up as</span>
          {shown.map(id => {
            const item = INVESTIGATE_TOOLS.find(entry => entry.id === id)!;
            return (
              <button key={id} type="button" aria-label={item.name} aria-pressed={tool === id} onClick={() => setChosen(id)}>
                {item.short}
              </button>
            );
          })}
          {place && <button type="button" onClick={() => openWindow('world-map', 'World Map', { focus: { ...place, title: value.trim(), graphic: {type: 'coordinate'} } }, { width: 1240, height: 820 })}>Show on World Map</button>}
          {info && <p>{(tool === guess.tool && guess.note) || info.sends}</p>}
        </div>
      )}
      {!guess && (recent
        ? <Recent onOpen={item => onOpen(item.tool)} />
        : <p className="tools-lookup-try"><span>Try</span>{EXAMPLES.map(example => <button key={example} type="button" onClick={() => { setValue(example); setChosen(null); field.current?.focus(); }}>{example}</button>)}</p>)}
    </div>
  );
}
