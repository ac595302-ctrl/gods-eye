import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import type { IntelPluginCatalog, IntelPluginChange, IntelPluginState } from '../../../../shared/intelCodexPlugins';
import './intelPluginPicker.css';

const endpoint = '/api/connectors/research/engines/codex/plugin-access';
type PickerStatus = 'loading' | 'discovering' | 'saving' | 'ready';
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function access(signal: AbortSignal, change?: IntelPluginChange, readCatalog = false) {
  const reply = await fetch(endpoint + (readCatalog ? '?catalog=1' : ''), {
    credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(21_000)]),
    ...(change ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) } : {}),
  });
  const body: unknown = await reply.json().catch(() => null);
  if (!reply.ok || !isObject(body) || typeof body.enabled !== 'boolean' || !Number.isSafeInteger(body.count)) {
    throw new Error(isObject(body) && typeof body.error === 'string' ? body.error.slice(0, 180) : 'Plugin settings are unavailable.');
  }
  const state: IntelPluginState = { enabled: body.enabled, count: body.count as number };
  if (!readCatalog) return { state };
  if (typeof body.ticket !== 'string' || !Array.isArray(body.selected) || !body.selected.every(id => typeof id === 'string')
    || !Array.isArray(body.items) || !body.items.every(item => isObject(item) && typeof item.id === 'string' &&
      typeof item.name === 'string' && Number.isSafeInteger(item.readTools) && (item.readActions === undefined ||
        (Array.isArray(item.readActions) && item.readActions.length <= 5 && item.readActions.every(action => typeof action === 'string' && action.length <= 120))))) throw new Error('Could not read the Codex plugin list.');
  return { state, catalog: { ...state, ticket: body.ticket, selected: body.selected, items: body.items } as IntelPluginCatalog };
}

/** One editor for the optional launcher step and the Intel Search Plugins menu. */
export default function IntelPluginPicker({ busy = false }: { busy?: boolean }) {
  const [state, setState] = useState<IntelPluginState | null>(null);
  const [list, setList] = useState<IntelPluginCatalog>();
  const [status, setStatus] = useState<PickerStatus>('loading');
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLDivElement>(null);
  const current = useRef<AbortController | null>(null);
  const id = useId();
  const task = useCallback(async (action: 'state' | 'catalog' | 'enable' | IntelPluginChange) => {
    current.current?.abort();
    const owner = new AbortController();
    current.current = owner;
    setError('');
    setStatus(action === 'state' ? 'loading' : typeof action === 'string' ? 'discovering' : 'saving');
    try {
      if (typeof action === 'string') {
        const read = await access(owner.signal, undefined, action !== 'state');
        if (owner.signal.aborted) return;
        setState(read.state);
        setList(read.catalog);
        if (!read.catalog || action !== 'enable') return;
        const { ticket, selected, items } = read.catalog;
        setExpanded(true);
        if (!items.length) return;
        // A switch can restore the same account's choices. It never opts in a new install.
        action = { enabled: true, ticket, selected };
        setStatus('saving');
      }
      const saved = await access(owner.signal, action);
      if (owner.signal.aborted) return;
      setState(saved.state);
      if (action.enabled) {
        const selected = action.selected;
        setList(old => old && { ...old, ...saved.state, selected });
      } else {
        setList(undefined);
        setExpanded(false);
      }
    } catch (reason) {
      if (owner.signal.aborted) return;
      setError(reason instanceof Error && reason.name !== 'TimeoutError' ? reason.message : 'Codex took too long. Try again.');
      setList(undefined);
      // A lost save response may still have reached the local service.
      if (typeof action !== 'string') setState(null);
    } finally {
      if (!owner.signal.aborted) setStatus('ready');
    }
  }, []);
  useEffect(() => {
    heading.current?.closest('.check-plugins')?.scrollIntoView({ block: 'nearest' });
    void task('state');
    return () => current.current?.abort();
  }, [task]);
  // Setup is a short, scrollable list. Make room for the choices without moving
  // the operator back to the top on every change or refresh.
  useEffect(() => {
    if (expanded) heading.current?.closest('.check-plugins')?.scrollIntoView({ block: 'start' });
  }, [expanded, Boolean(list)]);
  const on = state?.enabled === true;
  const pending = status !== 'ready';
  const disabled = pending || busy;
  const selected = list?.selected || [];
  const toggle = (key: string) => {
    if (!list || disabled) return;
    const next = !on ? [key] : selected.includes(key) ? selected.filter(id => id !== key) : [...selected, key];
    void task({ enabled: true, selected: next, ticket: list.ticket });
  };
  const summary = status === 'discovering' ? 'Checking Codex…' : status === 'saving' ? 'Saving…'
    : !state ? (pending ? 'Checking settings…' : 'Unavailable') : !on ? 'Off'
      : state.count ? 'On · ' + state.count + ' selected' : 'On · Select a plugin';
  return <div className="intel-plugins" role="group" aria-label="Codex plugin access">
    <div className="ip-heading" ref={heading}>
      <div><strong>Codex plugins</strong><span role="status">{summary}</span></div>
      <button type="button" className="ip-switch" role="switch" aria-label="Use Codex plugins in Intel Search"
        aria-checked={on} aria-describedby={id + '-warning'} disabled={!state || (busy && !on)} aria-disabled={pending}
        onClick={() => { if (!pending) void task(on ? { enabled: false } : 'enable'); }}><i /></button>
    </div>
    <p id={id + '-warning'}>When Codex uses a selected plugin, Intel Search may share your question, relevant context and tool inputs such as search terms, links or file IDs with that service without asking again. The plugin can return information your connected account can access. Charges and limits may apply.</p>
    <div className="ip-actions">
      <span><ShieldCheck size={14} aria-hidden="true"/>Read-only tools</span>
      <div className="ip-pick">
      {expanded && list && <button type="button" aria-label="Refresh Codex plugins" title="Refresh Codex plugins" disabled={disabled}
        onClick={() => void task('catalog')}><RefreshCw size={14} aria-hidden="true" /></button>}
      <button type="button" className="ip-choose" disabled={disabled} aria-expanded={expanded} aria-controls={id}
        onClick={() => { setExpanded(!expanded); if (!expanded && !list) void task('catalog'); }}>
        Select plugins <ChevronDown size={14} aria-hidden="true" />
      </button>
      </div>
    </div>
    {error && <div className="ip-error" role="alert"><span>{error}</span><button type="button" disabled={disabled}
      onClick={() => { if (state) setExpanded(true); void task(!state ? 'state' : 'catalog'); }}>Retry</button></div>}
    <div id={id} hidden={!expanded}>
      {status === 'discovering' && <span className="ip-message"><LoaderCircle size={15} aria-hidden="true"/>Reading connected plugins…</span>}
      {list && <>
        {(!on || !list.items.length) && <div className="ip-intro"><span>{list.items.length
          ? 'Selecting a plugin turns access on.' : 'No compatible tools are connected.'}</span></div>}
        {list.items.length > 0 && <div className="ip-options" role="group" aria-label="Connected plugins">
          {list.items.map(item => {
            const checked = on && selected.includes(item.id);
            return <button type="button" key={item.id} role="checkbox" aria-checked={checked}
              disabled={busy || (!checked && on && selected.length >= 100)} aria-disabled={disabled} onClick={() => toggle(item.id)}>
              <i>{checked && <Check size={13} aria-hidden="true" />}</i>
              <span className="ip-option-label"><strong>{item.name}</strong>
                {Boolean(item.readActions?.length) && <span className="ip-examples">{item.readActions!.join(' · ')}</span>}
              </span><small>{item.readTools} {item.readTools === 1 ? 'tool' : 'tools'}</small>
            </button>;
          })}
        </div>}
        <p>Examples reflect the available read-only tools. Connect more plugins in Codex, then refresh.</p>
      </>}
    </div>
  </div>;
}
