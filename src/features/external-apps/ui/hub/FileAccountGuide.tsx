import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { Step, StepBar } from '../../../../shared/ui/hubParts';
import { askFirst } from '../../../../shared/ui/askFirst';
import { readAccounts, showPage, signInTo, signOutOf } from '../../../../platform/studio/originals/client/accountClient';
import type { AccountProvider, AccountViews } from '../../../../platform/studio/originals/shared/accountContract';
import { useAppStore } from '../../../../store/useAppStore';
import { setupGuide } from '../../shared/setupGuides';
import { Leave, Title } from './ConnectGuide';
import SetupAsk from './SetupAsk';

/** The files connections of Report Studio (22 Dec 2026): Google Drive and OneDrive, each with its own sign-in, apart from
 * Gmail and the Drive backup. What is asked for and how to stop it stands on the page, not behind it. */
export type FileAccountId = 'google-files' | 'microsoft-files';
const OF: Record<FileAccountId, { provider: AccountProvider; maker: string; access: string; end: { label: string; url: string }; start: string }> = {
  'google-files': { provider: 'google', maker: 'Google', access: 'It may open and save only the files that you choose on Google’s page. It cannot see the rest of your Drive.', end: { label: 'Open Google’s list of apps', url: 'https://myaccount.google.com/connections' }, start: 'Choose a file at Google' },
  'microsoft-files': { provider: 'microsoft', maker: 'Microsoft', access: 'Microsoft has no permission for single files, so this app may read and change every file in your OneDrive. It opens only the folders that you open and the files that you choose.', end: { label: 'Open Microsoft’s list of apps', url: 'https://account.live.com/consent/Manage' }, start: 'Sign in with Microsoft' },
};
export function useFileAccounts() {
  const [views, setViews] = useState<AccountViews | null>(null);
  const read = useCallback(() => readAccounts().then(setViews, () => { /* The list stays usable without it. */ }), []);
  useEffect(() => { void read(); }, [read]);
  return { views, read };
}
function Keys({ secret, busy, onSave }: { secret: boolean; busy: boolean; onSave(id: string, secret: string): void }) {
  const [id, setId] = useState(''), [word, setWord] = useState(''), ready = Boolean(id.trim() && (!secret || word.trim()));
  return <form className="hub-key" aria-label="The app’s ID" onSubmit={event => { event.preventDefault(); if (ready && !busy) onSave(id.trim(), word.trim()); }}>
    <span className="ge-field"><input value={id} onChange={event => setId(event.target.value)} placeholder={secret ? 'Client ID' : 'Application (client) ID'} aria-label="Client ID" autoComplete="off" spellCheck={false} disabled={busy} /></span>
    {secret && <span className="ge-field"><input type="password" value={word} onChange={event => setWord(event.target.value)} placeholder="Client Secret" aria-label="Client Secret" autoComplete="off" disabled={busy} /></span>}
    <button type="submit" className="ge-btn ge-btn-primary" disabled={busy || !ready}>{busy ? 'Saving' : 'Save'}</button>
  </form>;
}
function Address({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="hub-code"><span>Return address</span><code>{address}</code><button type="button" className="ge-btn ge-btn-small" onClick={() => void navigator.clipboard?.writeText(address).then(() => setCopied(true), () => setCopied(false))}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}</button></div>;
}
const said = (error: unknown) => error instanceof Error ? error.message : 'It did not work. Try again.';

export default function FileAccountGuide({ app, files, onOpenApp }: { app: FileAccountId; files: ReturnType<typeof useFileAccounts>; onOpenApp(app: string): void }) {
  const guide = setupGuide(app)!, { provider, maker, access, end, start } = OF[app], google = provider === 'google', view = files.views?.[provider], connected = view?.connected === true, ready = view?.ready === true;
  const [at, setAt] = useState<number | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [page, setPage] = useState<string | null>(null);
  const waiting = useRef<AbortController | null>(null); useEffect(() => () => waiting.current?.abort(), []);
  const total = guide.steps.length, now = at ?? (ready ? total - 1 : 0), keysAt = 2, next = () => { setError(''); setAt(Math.min(total - 1, now + 1)); };
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work(); } catch (reason) { setError(said(reason)); } finally { setBusy(false); } };
  const save = (id: string, secret: string) => run(async () => {
    const response = await fetch('/api/config/keys', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: google ? { VITE_GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } : { MICROSOFT_CLIENT_ID: id } }) });
    if (!response.ok) throw Error('The ID was not saved. Try again.');
    await files.read(); setAt(total - 1);
  });
  const signIn = async () => {
    waiting.current?.abort(); const stop = waiting.current = new AbortController(); setError(''); setPage('');
    try { await signInTo(provider, stop.signal, setPage); await files.read(); } catch (reason) { if (!stop.signal.aborted) setError(said(reason)); } finally { if (waiting.current === stop) setPage(null); }
  };
  const signOut = async () => {
    if (!await askFirst({ title: `Stop using ${guide.name} here?`, detail: `The sign-in is removed from this computer. Files in the account are not changed, and documents that you opened stay in Report Studio. To take the right back at ${maker} too, remove the app in ${maker}’s own list.`, yes: 'Sign out' })) return;
    await run(async () => { await signOutOf(provider); await files.read(); });
  };
  const signing = page !== null ? <><p role="status">Go on in your browser. When you are done there, this goes on by itself.</p>
    <div className="ge-step-actions">{page && <button type="button" className="ge-btn" onClick={() => showPage(page)}>Open the page again</button>}<button type="button" className="ge-btn" onClick={() => waiting.current?.abort()}>Stop waiting</button></div></>
    : <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" disabled={busy || !ready} onClick={() => void signIn()}>{start}</button></div>;
  const studio = <button type="button" className="ge-btn ge-btn-primary" onClick={() => useAppStore.getState().openWindow('report-studio', 'Report Studio', null, { width: 1280, height: 850 })}>Open Report Studio</button>;
  return <div className="ge-hub-page hub-guide">
    <Title app={app} name={connected ? `${guide.name} are connected` : `Connect ${guide.name}`} text={connected ? view?.account || guide.does : guide.price} />
    <div className="ge-card hub-connected">
      <div><strong>What this app may do</strong><p>{access}</p>{connected && <p>In Report Studio, press New, then Open from an account.</p>}</div>
      {connected && <div className="ge-step-actions">{studio}
        <a className="ge-btn" href={end.url} target="_blank" rel="noopener noreferrer">{end.label}<ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" /></a>
        <button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={() => void signOut()}>Sign out</button></div>}
    </div>
    {!connected && <><StepBar total={total} done={now} label={`Steps to connect ${guide.name}`} />
      <ol className="ge-card ge-steps">{guide.steps.map((step, index) => <Step key={step.title} number={index + 1} title={step.title} state={index < now ? 'done' : index === now ? 'now' : 'later'} onOpen={() => { setError(''); setAt(index); }}>
        <p>{step.text}</p>
        {(google ? index === keysAt : index === 1) && view?.returnAddress && <Address address={view.returnAddress} />}
        {index === keysAt ? <>{step.link && <div className="ge-step-actions"><a className="ge-btn" href={step.link.url} target="_blank" rel="noopener noreferrer">{step.link.label}<ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" /></a></div>}<Keys secret={google} busy={busy} onSave={(id, secret) => void save(id, secret)} />
            {ready && <div className="ge-step-actions"><button type="button" className="ge-btn" onClick={next}>The ID is saved</button></div>}</>
          : index === total - 1 ? <>{signing}{!ready && <p>Save the ID in step 3 first.</p>}</>
          : step.link ? <Leave link={step.link} next="Next step" onNext={next}>{google && index === 1 && <a className="ge-btn" href="https://console.cloud.google.com/apis/library/picker.googleapis.com" target="_blank" rel="noopener noreferrer">Open the Picker page<ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" /></a>}</Leave>
          : <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={next}>Next step</button></div>}
        {error && <p className="hub-trouble" role="alert">{error}</p>}
      </Step>)}</ol></>}
    {connected && error && <p className="hub-note" role="alert">{error}</p>}
    <SetupAsk app={app} step={connected ? undefined : now + 1} onOpenStep={to => setAt(Math.max(0, Math.min(total - 1, to - 1)))} onOpenApp={onOpenApp} />
    <p className="hub-small">The helper sees these steps and your question. It never sees your keys, your files or your Memory.</p>
  </div>;
}
