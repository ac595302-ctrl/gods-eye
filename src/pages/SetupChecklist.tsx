import WaitButton from '../shared/ui/WaitButton';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Plug, AtSign } from 'lucide-react';
import { refreshRuntimeEnv } from '../features/settings/runtime/environment/runtimeEnv';
import { cancelEngineLogin, readKeyStatus, removeKey, saveKeys, startEngineLogin, type EngineLogin, type EngineStatus, type KeyStatus } from './launcherBackend';
import { useAppStore } from '../store/useAppStore';

type KeyItem = { id: string; key: string; title: string; why: string; need: 'needed' | 'recommended'; looksRight?: { test: RegExp; hint: string }; steps: Array<{ text: string; link?: [string, string]; copy?: string }> };
/** What the app needs to feel complete, in the order it helps. Every step can be copied; every key is pasted here. */
const mapOrigin = () => `${window.location.origin}/*`;
const KEY_ITEMS: KeyItem[] = [
  { id: 'maps', key: 'VITE_GOOGLE_MAPS_API_KEY', title: 'Google Maps key', why: 'Draws World Map. Google gives a free monthly amount; a billing account must be linked.', need: 'needed',
    looksRight: { test: /^AIza[\w-]{35}$/, hint: 'Google Maps keys start with AIza and have 39 characters.' },
    steps: [
      { text: 'Create a project in Google Cloud.', link: ['Open Google Cloud', 'https://console.cloud.google.com/projectcreate'] },
      { text: 'Link a billing account to it.', link: ['Open Billing', 'https://console.cloud.google.com/billing'] },
      { text: 'Enable the Maps JavaScript API.', link: ['Open Maps JavaScript API', 'https://console.cloud.google.com/apis/library/maps-backend.googleapis.com'] },
      { text: 'Enable the Map Tiles API.', link: ['Open Map Tiles API', 'https://console.cloud.google.com/apis/library/tile.googleapis.com'] },
      { text: 'Create credentials › API key.', link: ['Open Credentials', 'https://console.cloud.google.com/apis/credentials'] },
      { text: 'Optional: restrict it to Websites with this address.', copy: 'origin' },
      { text: 'Copy the key and paste it below.' },
    ] },
  { id: 'firms', key: 'NASA_FIRMS_MAP_KEY', title: 'NASA fires key', why: 'Active fires on World Map. Free, sent by email.', need: 'recommended', looksRight: { test: /^[0-9a-f]{32}$/i, hint: 'NASA map keys have 32 letters and digits.' },
    steps: [{ text: 'Ask NASA for a map key with your email.', link: ['Open NASA FIRMS', 'https://firms.modaps.eosdis.nasa.gov/api/map_key/'] }, { text: 'Paste the key from the email below.' }] },
  { id: 'finnhub', key: 'FINNHUB_API_KEY', title: 'Finnhub key', why: 'Company data and news in Stock Desk. The free plan is enough.', need: 'recommended',
    steps: [{ text: 'Register for a free key.', link: ['Open Finnhub', 'https://finnhub.io/register'] }, { text: 'Copy the API key from the dashboard and paste it below.', link: ['Open dashboard', 'https://finnhub.io/dashboard'] }] },
  { id: 'youtube', key: 'YOUTUBE_API_KEY', title: 'YouTube key', why: 'Video details in Watch. Free, from the same Google project.', need: 'recommended', looksRight: { test: /^AIza[\w-]{35}$/, hint: 'YouTube keys start with AIza and have 39 characters.' },
    steps: [{ text: 'Enable the YouTube Data API.', link: ['Open YouTube Data API', 'https://console.cloud.google.com/apis/library/youtube.googleapis.com'] }, { text: 'Create an API key and paste it below.', link: ['Open Credentials', 'https://console.cloud.google.com/apis/credentials'] }] },
  { id: 'vision', key: 'GOOGLE_VISION_API_KEY', title: 'Google Vision key', why: 'Lens can search the web by picture. Google gives a free amount each month, then charges your Google project.', need: 'recommended', looksRight: { test: /^AIza[\w-]{35}$/, hint: 'Google keys start with AIza and have 39 characters.' },
    steps: [{ text: 'Enable the Cloud Vision API.', link: ['Open Cloud Vision API', 'https://console.cloud.google.com/apis/library/vision.googleapis.com'] }, { text: 'Check the price and set a limit you accept.', link: ['Open Vision pricing', 'https://cloud.google.com/vision/pricing'] }, { text: 'Create an API key and paste it below.', link: ['Open Credentials', 'https://console.cloud.google.com/apis/credentials'] }] },
  { id: 'radar', key: 'CLOUDFLARE_RADAR_TOKEN', title: 'Cloudflare Radar token', why: 'Internet outages on World Map. Free.', need: 'recommended',
    steps: [{ text: 'Create a token with the permission Account › Radar › Read.', link: ['Open API tokens', 'https://dash.cloudflare.com/profile/api-tokens'] }, { text: 'Copy it and paste it below.' }] },
];
const ENGINE_STEPS: Record<string, Array<{ text: string; copy: string }>> = {
  codex: [{ text: 'Install', copy: 'npm install -g @openai/codex' }, { text: 'Sign in', copy: 'codex login' }],
  opencode: [{ text: 'Install', copy: 'npm install -g opencode-ai' }, { text: 'Sign in', copy: 'opencode auth login' }],
};
const engineReady = (engine: EngineStatus) => engine.installed && engine.authenticated && !engine.disabled && !engine.error;

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false), timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return <button type="button" className="check-copy" aria-label={`Copy ${label}`} onClick={() => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), 1600); }, () => undefined); }}>
    {copied ? <Check size={13}/> : <Copy size={13}/>}<span>{copied ? 'Copied' : text}</span></button>;
}

function KeyCheck({ item, saved, known, onKeys }: { item: KeyItem; saved: boolean; known: boolean; onKeys(keys: KeyStatus[]): void }) {
  const [value, setValue] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [replacing, setReplacing] = useState(false), [removing, setRemoving] = useState(false);
  const id = useId(), trimmed = value.trim();
  const wrong = item.looksRight && trimmed && !item.looksRight.test.test(trimmed) ? item.looksRight.hint : '';
  // The saved state changed elsewhere (API keys tab, another window): drop what this row was doing about the old one.
  useEffect(() => { setReplacing(false); setRemoving(false); }, [saved]);
  const run = async (work: () => Promise<KeyStatus[]>, done: string) => {
    setBusy(true); setMessage('');
    try { const keys = await work(); onKeys(keys); setValue(''); setReplacing(false); setRemoving(false); setMessage(done); await refreshRuntimeEnv().catch(() => undefined); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'That did not work. Nothing was changed.'); }
    finally { setBusy(false); }
  };
  const save = (event: React.FormEvent) => { event.preventDefault(); if (trimmed) void run(async () => (await saveKeys({ [item.key]: trimmed })).keys, 'Saved.'); };
  const all = item.steps.map((step, index) => `${index + 1}. ${step.text}${step.link ? ` ${step.link[1]}` : ''}${step.copy ? ` ${mapOrigin()}` : ''}`).join('\n');
  return <>
    <p className="check-why">{item.why}</p>
    {(!saved || replacing) && <ol className="check-steps">{item.steps.map(step => <li key={step.text}>{step.link ? <a href={step.link[1]} title={step.link[0]} target="_blank" rel="noreferrer">{step.text}<ExternalLink size={12}/></a> : <span>{step.text}</span>}{step.copy && <CopyButton text={mapOrigin()} label="this app's address"/>}</li>)}</ol>}
    {(!saved || replacing) && <form className="check-paste" autoComplete="off" onSubmit={save}>
      <label className="sr-only" htmlFor={id}>{item.title}</label>
      <input id={id} className="pane-input" type="password" autoComplete="new-password" spellCheck={false} placeholder={`Paste the ${item.title.toLowerCase().replace('google', 'Google').replace('nasa', 'NASA').replace('finnhub', 'Finnhub').replace('youtube', 'YouTube').replace('cloudflare radar', 'Cloudflare Radar')}`} value={value} disabled={busy} onChange={event => { setValue(event.target.value); setMessage(''); }}/>
      <button type="submit" className="pane-button" disabled={!trimmed || busy || !known}>{busy ? 'Saving…' : 'Save'}</button>
    </form>}
    <div className="check-foot">
      <p role="status">{wrong || message}</p>
      {!saved && <CopyAll text={all}/>}
      {saved && !replacing && <><button type="button" className="check-link" disabled={busy} onClick={() => { setMessage(''); setReplacing(true); }}>Replace</button>
        {removing ? <><button type="button" className="check-link" disabled={busy} onClick={() => setRemoving(false)}>Keep it</button><button type="button" className="check-link is-danger" disabled={busy} onClick={() => void run(() => removeKey(item.key), 'Removed from this computer.')}>Remove it</button></>
          : <button type="button" className="check-link" disabled={busy} onClick={() => { setMessage(''); setRemoving(true); }}>Remove</button>}</>}
      {replacing && <button type="button" className="check-link" onClick={() => { setReplacing(false); setValue(''); }}>Cancel</button>}
    </div>
  </>;
}
function CopyAll({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className="check-link" onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => undefined)}>{copied ? 'Copied' : 'Copy all steps'}</button>;
}

const IntelPluginPicker = React.lazy(() => import('../features/ask-ai/ui/research/IntelPluginPicker'));

export default function SetupChecklist({ keys, onKeys, engines, enginesBusy, onCheckEngines, active }: {
  keys: KeyStatus[]; onKeys(keys: KeyStatus[]): void; engines: EngineStatus[] | null; enginesBusy: boolean; onCheckEngines(): void; active: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null), [logins, setLogins] = useState<Record<string, EngineLogin>>({}), [note, setNote] = useState('');
  const saved = (key: string) => keys.some(item => item.key === key && item.configured);
  const engineDone = Boolean(engines?.some(engineReady));
  const items = [
    ...KEY_ITEMS.slice(0, 1).map(item => ({ id: item.id, title: item.title, need: item.need, done: saved(item.key), key: item })),
    { id: 'engine', title: 'Codex or OpenCode', need: 'needed' as const, done: engineDone, key: undefined },
    ...KEY_ITEMS.slice(1).map(item => ({ id: item.id, title: item.title, need: item.need, done: saved(item.key), key: item })),
  ];
  const done = items.filter(item => item.done).length;
  // The first thing still missing is open when the list is first known (keys and engines); later changes never move what a person is reading.
  const opened = useRef(false);
  useEffect(() => { if (opened.current || !active || !keys.length || engines === null) return; opened.current = true; setOpen(items.find(item => !item.done)?.id || null); });
  // Back from a browser sign-in or another window: read the current state again.
  const refresh = useCallback(() => { void readKeyStatus().then(onKeys).catch(() => undefined); onCheckEngines(); }, [onKeys, onCheckEngines]);
  useEffect(() => { if (!active) return; const focus = () => { if (!document.hidden) refresh(); }; window.addEventListener('focus', focus); return () => window.removeEventListener('focus', focus); }, [active, refresh]);
  const signIn = async (engine: EngineStatus) => {
    setNote('');
    try {
      if (logins[engine.id]?.status === 'pending') { await cancelEngineLogin(engine.id); setLogins(current => { const next = { ...current }; delete next[engine.id]; return next; }); return; }
      const login = await startEngineLogin(engine.id);
      if (login.url) window.open(login.url, '_blank', 'noopener');
      setLogins(current => ({ ...current, [engine.id]: login }));
    } catch { setNote(`${engine.label} sign-in could not be started here. Use the command instead.`); }
  };
  return <div className="checklist">
    <div className="check-progress" role="status"><span><strong>{done} of {items.length}</strong> connections configured · You can launch now</span><i><b style={{ width: `${done / items.length * 100}%` }}/></i></div>
    <ul aria-label="Setup connections">{items.map(item => <li key={item.id} data-done={item.done} data-open={open === item.id}>
      <button type="button" className="check-head" aria-expanded={open === item.id} onClick={() => setOpen(open === item.id ? null : item.id)}>
        <span className="check-mark" aria-hidden="true"><Check size={13} strokeWidth={3}/></span>
        <strong>{item.title}</strong><small>{item.done ? 'Done' : item.id === 'engine' ? 'For AI' : item.need === 'needed' ? 'For maps' : 'Optional'}</small>
      </button>
      {open === item.id && <div className="check-body">
        {item.key ? <KeyCheck item={item.key} saved={item.done} known={keys.length > 0} onKeys={onKeys}/> : <>
          <p className="check-why">Research, Ask Map and reports run through your own sign-in. One of the two is enough; checking never runs a model.</p>
          {!engines && <p className="check-why" role="status">{enginesBusy ? 'Checking…' : 'Not checked yet.'}</p>}
          {(engines || []).map(engine => {
            const ready = engineReady(engine), login = logins[engine.id];
            return <div key={engine.id} className="check-engine" data-ready={ready}>
              <div><strong>{engine.label}</strong><small>{ready ? `Signed in · ${engine.models} ${engine.models === 1 ? 'model' : 'models'}` : engine.error || (!engine.installed ? 'Not installed' : engine.disabled ? 'Turned off in this app' : 'Not signed in')}</small></div>
              {!ready && engine.installed && !engine.disabled && <WaitButton className="pane-button" onPress={() => signIn(engine)}>{login?.status === 'pending' ? 'Cancel' : 'Sign in'}</WaitButton>}
              {!ready && <p className="check-commands">{(ENGINE_STEPS[engine.id] || []).slice(engine.installed ? 1 : 0).map(step => <CopyButton key={step.copy} text={step.copy} label={`${step.text} command`}/>)}</p>}
              {login?.code && <p className="engine-code">Code: {login.code}</p>}
              {login && !ready && <p className="check-why">{login.message || 'Finish signing in in your browser, then come back.'}</p>}
            </div>;
          })}
          <div className="check-foot"><p role="status">{note}</p><button type="button" className="check-link" disabled={enginesBusy} onClick={onCheckEngines}>{enginesBusy ? 'Checking…' : 'Check again'}</button></div>
        </>}
      </div>}
    </li>)}
    </ul>
    <h3 className="check-extras-heading">Optional add-ons</h3>
    <ul aria-label="Optional add-ons">
      <li data-open={open === 'x'}>
        <button type="button" className="check-head" aria-expanded={open === 'x'} onClick={() => setOpen(open === 'x' ? null : 'x')}>
          <AtSign size={21} strokeWidth={1.6} aria-hidden="true" />
          <strong>X (Twitter) account</strong><small>Optional · Paid API</small>
        </button>
        {active && open === 'x' && <div className="check-body">
          <p className="check-why">Connect your own X developer account for timeline and post search. API calls may incur charges. You can open X pages and posts without connecting it.</p>
          <ol className="check-steps">
            <li><a href="https://developer.x.com/en/portal/dashboard" target="_blank" rel="noreferrer">Create an X developer account and set a spending limit.<ExternalLink size={12}/></a></li>
            <li><span>Create an app and enable user authentication for a Web App. Use the return address shown in the X connection guide.</span></li>
            <li><span>Enter the OAuth 2.0 Client ID and Client Secret in the guide, then sign in to X and approve the permissions you choose.</span></li>
          </ol>
          <p className="check-why">{saved('VITE_X_CLIENT_ID') ? 'Client ID saved. Open the guide to review the sign-in status.' : 'No X Client ID is saved.'}</p>
          <button type="button" className="pane-button" onClick={() => useAppStore.getState().openWindow('flash-wire', 'External Apps', { tab: 'connections', connect: 'x', sequence: Date.now() })}>Open X connection guide</button>
        </div>}
      </li>
      <li data-open={open === 'plugins'} className="check-plugins">
        <button type="button" className="check-head" aria-expanded={open === 'plugins'}
          onClick={() => setOpen(open === 'plugins' ? null : 'plugins')}>
          <Plug size={21} strokeWidth={1.6} aria-hidden="true" />
          <strong>Codex plugins for Intel Search</strong><small>Optional</small>
        </button>
        {active && open === 'plugins' && <div className="check-body">
          <React.Suspense fallback={<span role="status">Opening settings…</span>}>
            <IntelPluginPicker />
          </React.Suspense>
        </div>}
      </li>
    </ul>
  </div>;
}
