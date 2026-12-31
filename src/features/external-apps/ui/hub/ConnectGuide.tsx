import { notifyCredentialChanges } from '../../../../platform/connectorChanges';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { Step, StepBar, Switch } from '../../../../shared/ui/hubParts';
import { askFirst } from '../../../../shared/ui/askFirst';
import { readVideoStatus, saveYoutubeKey } from '../../../global-feed/ui/video/videoClient';
import { HUB_APPS, type HubApp, type HubMailScope } from '../../shared/hub';
import { setupGuide, type SetupStep } from '../../shared/setupGuides';
import { slackCreateUrl } from '../../shared/slackApp';
import { hubRequest, hubState, readHub, saveHubSettings, useHub } from '../../runtime/hub';
import type { AccountSignIn } from '../ConnectionsPanel';
import GrokBotCard from '../GrokBotCard';
import { AppMark } from './marks';
import PeoplePicker from './PeoplePicker';
import SetupAsk from './SetupAsk';

/** Whether YouTube has its free key, for the list and for the step that takes the key. */
export function useYoutubeKey() {
  const [ready, setReady] = useState<boolean | null>(null);
  const check = useCallback(() => { readVideoStatus().then(status => setReady(Boolean(status.youtube?.keyConfigured)), () => setReady(current => current ?? false)); }, []);
  useEffect(check, [check]);
  return { ready: ready === true, check };
}
type Props = { app: string; /** The service refused the saved sign-in. */ again?: boolean; signIn: AccountSignIn; youtube: ReturnType<typeof useYoutubeKey>; onChanged(): void; onTab(tab: string, chat?: string): void; onDone(): void; onOpenApp(app: string): void };
const said = (error: unknown) => error instanceof Error ? error.message : 'It did not connect. Try again.';

/** The page that opens outside, with what it shows drawn beside it only where the place to click is hard to find. */
export function Leave({ link, next, onNext, children }: { link: { label: string; url: string }; next: string; onNext(): void; children?: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return <div className="ge-step-actions">
    <a className={`ge-btn${opened ? '' : ' ge-btn-primary'}`} href={link.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}>{link.label}<ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" /></a>
    {children}
    <button type="button" className={`ge-btn${opened ? ' ge-btn-primary' : ''}`} onClick={onNext}>{next}</button>
  </div>;
}
/** One key, typed or pasted by the person. It goes to this app's own sealed store and never comes back. */
function KeyForm({ label, placeholder, busy, yes = 'Check and connect', onSave, name }: { label: string; placeholder: string; busy: boolean; yes?: string; name: string; onSave(value: string): void }) {
  const [value, setValue] = useState('');
  return <form className="hub-key" aria-label={label} onSubmit={(event: FormEvent) => { event.preventDefault(); if (value.trim() && !busy) onSave(value.trim()); }}>
    <span className="ge-field"><input type="password" name={name} value={value} onChange={event => setValue(event.target.value)} placeholder={placeholder} aria-label={label} autoComplete="off" spellCheck={false} disabled={busy} /></span>
    <button type="submit" className="ge-btn ge-btn-primary" disabled={busy || !value.trim()}>{busy ? 'Checking…' : yes}</button>
  </form>;
}
/** Google shows 16 letters in four groups; a paste into any box fills them all. */
function SixteenLetters({ busy, onSave }: { busy: boolean; onSave(account: string, password: string): void }) {
  const [account, setAccount] = useState(''), [parts, setParts] = useState(['', '', '', '']), boxes = useRef<Array<HTMLInputElement | null>>([]);
  const whole = parts.join(''), ready = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.trim()) && whole.length === 16;
  const put = (index: number, raw: string) => {
    const letters = raw.replace(/[^a-z]/gi, '').toLowerCase();
    if (letters.length > 4) { const all = letters.slice(0, 16); setParts([0, 1, 2, 3].map(place => all.slice(place * 4, place * 4 + 4))); boxes.current[Math.min(3, Math.floor(all.length / 4))]?.focus(); return; }
    setParts(current => current.map((part, place) => place === index ? letters : part));
    if (letters.length === 4) boxes.current[index + 1]?.focus();
  };
  return <form className="hub-sixteen" aria-label="Connect Gmail" onSubmit={event => { event.preventDefault(); if (ready && !busy) onSave(account.trim(), whole); }}>
    <span className="ge-field"><input type="email" value={account} onChange={event => setAccount(event.target.value)} placeholder="you@gmail.com" aria-label="Your Gmail address" autoComplete="off" spellCheck={false} disabled={busy} /></span>
    <div role="group" aria-label="The 16 letters">{parts.map((part, index) => <span className="ge-field" key={index}><input ref={node => { boxes.current[index] = node; }} type="password" value={part} maxLength={24} disabled={busy} autoComplete="off" spellCheck={false} aria-label={`Letters ${index * 4 + 1} to ${index * 4 + 4}`}
      onChange={event => put(index, event.target.value)} onKeyDown={event => { if (event.key === 'Backspace' && !part && index) boxes.current[index - 1]?.focus(); }} /></span>)}</div>
    <button type="submit" className="ge-btn ge-btn-primary" disabled={busy || !ready}>{busy ? 'Asking Google…' : 'Check and connect'}</button>
  </form>;
}
const GooglePage = () => <figure className="hub-page-drawing" aria-label="A drawing of Google’s page: type God’s Eye, then press Create"><figcaption>What the page looks like</figcaption><b>App passwords</b><div><span>God’s Eye</span><i>Create</i></div></figure>;

/** Connecting one app, step by step, with the helper under the steps (the approved drawing). When the app is connected
 * the same page says so, shows what may be changed, and disconnects it. */
export default function ConnectGuide({ app, again: refused = false, signIn, youtube, onChanged, onTab, onDone, onOpenApp }: Props) {
  const guide = setupGuide(app), hub = useHub(), state = (HUB_APPS as readonly string[]).includes(app) ? hubState(hub.states, app as HubApp) : undefined;
  const provider = app === 'gmail' || app === 'x' ? app : null, account = provider ? signIn.status(provider) : null;
  const connected = app === 'youtube' ? youtube.ready : app === 'reddit' ? signIn.reddit?.connected === true : state?.connected === true || account?.connected === true;
  const [at, setAt] = useState(refused && app === 'x' ? 2 : 0), [busy, setBusy] = useState(false), [error, setError] = useState(''), [kept, setKept] = useState(''), [spaces, setSpaces] = useState(false), [again, setAgain] = useState(refused), [links, setLinks] = useState<{ invite?: string; bot?: string }>({});
  // The new sign-in is confirmed: the page is the page of a connected app again.
  const back = again && /is connected\.$/.test(signIn.notice);
  useEffect(() => { if (back) { setAgain(false); setAt(0); } }, [back]);
  const total = guide?.steps.length || 0, next = () => { setError(''); setAt(step => Math.min(total - 1, step + 1)); };
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work(); } catch (reason) { setError(said(reason)); } finally { setBusy(false); } };
  const connect = (body: Record<string, string>, then = next) => run(async () => {
    const answer = await hubRequest<{ inviteUrl?: string; botUrl?: string }>('connect', { app, ...body });
    setLinks({ invite: answer.inviteUrl, bot: answer.botUrl }); setKept(''); setAgain(false); await readHub(); onChanged(); then();
  });
  const saveKeys = (updates: Record<string, string>) => fetch('/api/config/keys', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates }) }).then(response => { if (!response.ok) throw Error('The keys were not saved. Try again.'); notifyCredentialChanges(Object.keys(updates)); });
  const disconnect = async () => {
    if (!guide || !await askFirst({ title: `Stop using ${guide.name} here?`, detail: `${guide.name} itself is not changed. The key is removed from this computer, and nothing new arrives.`, yes: 'Disconnect' })) return;
    await run(async () => {
      if (app === 'youtube') { await saveKeys({ YOUTUBE_API_KEY: '' }); youtube.check(); }
      else if (app === 'x') signIn.disconnect('x');
      else { if (state?.connected) await hubRequest(`disconnect/${app}`, {}); if (app === 'gmail' && account?.connected && !state?.connected) signIn.disconnect('gmail'); await readHub(); }
      setAt(0); onChanged();
    });
  };
  if (app === 'grokbot') return <div className="ge-hub-page"><Title app={app} name="Grok Bot" text="Agent app on this computer. You press Send there." /><GrokBotCard /></div>;
  // Reddit takes no new apps, so it has no steps; an account that is connected signs in again and leaves here.
  if (app === 'reddit') return <div className="ge-hub-page hub-guide">
    <Title app={app} name={!connected ? 'Connect Reddit' : again || signIn.reddit?.needsReauth ? 'Reddit' : 'Reddit is connected'} text={signIn.reddit?.username || 'Read the communities you follow.'} />
    <div className="ge-card hub-connected"><div><strong>{!connected ? 'Not connected' : again || signIn.reddit?.needsReauth ? 'It asks for a new sign-in' : 'It works'}</strong><p>{signIn.notice || 'Reading stays off until you turn it on in the Reddit tab.'}</p></div>
      <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" disabled={!signIn.canStart('reddit') || signIn.busy !== null} onClick={() => signIn.start('reddit')}>{signIn.busy === 'reddit' ? 'Waiting for Reddit…' : connected ? 'Sign in again' : 'Sign in with Reddit'}</button>
        <button type="button" className="ge-btn" onClick={() => onTab('reddit')}>Open Reddit</button>
        {connected && <button type="button" className="ge-btn ge-btn-danger" disabled={signIn.busy !== null} onClick={() => void askFirst({ title: 'Stop using Reddit here?', detail: 'Reddit itself is not changed. The sign-in is removed from this computer, and nothing new is read.', yes: 'Disconnect' }).then(yes => { if (yes) void signIn.disconnect('reddit'); })}>Disconnect</button>}</div></div>
    {signIn.error && <p className="hub-note" role="alert">{signIn.error}</p>}
  </div>;
  if (!guide) return <div className="ge-hub-page"><p className="hub-note">This app has no steps.</p></div>;

  const invite = links.invite || state?.inviteUrl, bot = links.bot || state?.botUrl;
  const mail = hub.inbox?.settings.mail, setMail = (part: Partial<HubMailScope>) => { const settings = hub.inbox?.settings; if (settings) void saveHubSettings({ ...settings, mail: { ...settings.mail, ...part } }).catch(reason => setError(said(reason))); };
  const reading = <><div className="hub-chips" role="group" aria-label="What to read">
    {([['newsletters', 'Newsletters'], ['inbox', 'Inbox'], ['people', 'People I pick']] as const).map(([key, label]) => <button key={key} type="button" className="ge-tab" aria-pressed={mail?.[key] ?? false} disabled={!mail} onClick={() => setMail({ [key]: !mail?.[key] })}>{label}</button>)}</div>
    {mail?.people && <PeoplePicker app="gmail" />}</>;

  const body = (step: SetupStep, index: number): ReactNode => {
    const number = index + 1, done = <button type="button" className="ge-btn ge-btn-primary" onClick={onDone}>Done</button>;
    if (app === 'gmail') {
      if (number === 2) return <><GooglePage /><Leave link={step.link!} next="I have the 16 letters" onNext={next} /></>;
      if (number === 3) return <><SixteenLetters busy={busy} onSave={(account, token) => void connect({ account, token })} />
        {signIn.canStart('gmail') && <p>Or use your own Google project: <button type="button" className="hub-link" disabled={signIn.busy !== null} onClick={() => signIn.start('gmail')}>Sign in with Google</button></p>}</>;
      if (number === 4) return <>{reading}<div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={() => onTab('inbox')}>Open the inbox</button>{done}</div></>;
    }
    if (app === 'discord') {
      if (number === 3) return <KeyForm name="discord-key" label="Your bot’s key" placeholder="Paste the key" busy={busy} onSave={token => void connect({ token })} />;
      if (number === 4) return invite ? <Leave link={{ label: 'Choose a server', url: invite }} next="Open Discord here" onNext={() => onTab('discord')} /> : <p>Paste the key first. Then Discord’s page for this step is ready here.</p>;
    }
    if (app === 'telegram') {
      if (number === 2) return <KeyForm name="telegram-key" label="Your bot’s key" placeholder="123456789:AA…" busy={busy} onSave={token => void connect({ token })} />;
      if (number === 3) return bot ? <Leave link={{ label: 'Open your bot', url: bot }} next="Open Telegram here" onNext={() => onTab('telegram')} /> : <p>Paste the key first. Then your bot’s page is ready here.</p>;
    }
    if (app === 'slack') {
      if (number === 1) return <Leave link={{ label: 'Open Slack’s page', url: slackCreateUrl() }} next="Next step" onNext={next} />;
      if (number === 3) return <KeyForm name="slack-bot-key" label="The bot key" placeholder="xoxb-…" busy={busy} yes="Next step" onSave={token => { if (!/^xoxb-/.test(token)) { setError('The bot key starts with xoxb-. It is on the page Install App.'); return; } setKept(token); next(); }} />;
      if (number === 4) return kept || connected ? <KeyForm name="slack-app-key" label="The connection key" placeholder="xapp-…" busy={busy} onSave={appToken => void connect({ token: kept, appToken })} /> : <p>Paste the bot key in step 3 first.</p>;
      if (number === 5) return <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={() => onTab('slack')}>Open Slack here</button>{done}</div>;
    }
    if (app === 'bluesky' && number === 2) return <BlueskyForm busy={busy} onSave={(account, token) => void connect({ account, token }, () => onTab('bluesky'))} />;
    if (app === 'youtube' && number === 3) return <><div className="ge-step-actions"><a className="ge-btn" href={step.link!.url} target="_blank" rel="noopener noreferrer">{step.link!.label}<ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" /></a></div><KeyForm name="youtube-key" label="Your YouTube key" placeholder="AIza…" busy={busy} onSave={key => void run(async () => { await saveYoutubeKey(key); youtube.check(); onChanged(); onTab('youtube'); })} /></>;
    if (app === 'x') {
      const address = account?.redirectUri || '';
      if (number === 2) return <><XKeys busy={busy} address={address} onSave={(id, secret) => void run(async () => { await saveKeys({ VITE_X_CLIENT_ID: id, ...(secret ? { X_CLIENT_SECRET: secret } : {}) }); signIn.refresh(); next(); })} />
        {signIn.canStart('x') && <div className="ge-step-actions"><button type="button" className="ge-btn" onClick={next}>The keys are saved</button></div>}</>;
      if (number === 3) return <><div className="hub-option"><span><strong>X Spaces as well</strong>Adds one read permission, for the live rooms in Radio.</span><Switch label="X Spaces as well" checked={spaces} onChange={setSpaces} /></div>
        <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" disabled={!signIn.canStart('x') || signIn.busy !== null} onClick={() => signIn.start('x', spaces)}>{signIn.busy === 'x' ? 'Waiting for X…' : 'Sign in with X'}</button></div>{!signIn.canStart('x') && <p>Save the two keys in step 2 first.</p>}</>;
    }
    if (app === 'opencode' && number === 2) return <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={() => onTab('opencode')}>Open OpenCode here</button></div>;
    if (app === 'codex' && number === 1) return <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={() => onTab('codex')}>Open Codex here</button><button type="button" className="ge-btn" onClick={next}>Next step</button></div>;
    if (step.link) return <Leave link={step.link} next={number === total ? 'Done' : 'Next step'} onNext={number === total ? onDone : next} />;
    return <div className="ge-step-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={number === total ? onDone : next}>{number === total ? 'Done' : 'Next step'}</button></div>;
  };
  const notice = error || signIn.error || '', look = state?.status === 'problem' && !state.trying;
  return <div className="ge-hub-page hub-guide">
    <Title app={app} name={connected ? (again || state?.status === 'problem' ? guide.name : `${guide.name} is connected`) : app === 'opencode' || app === 'codex' ? guide.name : `Connect ${guide.name}`} text={connected ? state?.account || account?.accountEmail || account?.username || guide.does : guide.price} />
    {connected && <div className="ge-card hub-connected">
      <div><strong>{again && !state?.problem ? 'It asks for a new sign-in' : state?.status === 'connecting' ? 'Connecting now' : state?.trying ? 'It does not answer now' : state?.status === 'problem' ? 'It needs a look' : 'It works'}</strong><p>{state?.problem || (again ? `${guide.name} does not take the saved sign-in any more. The step below does it again.` : guide.does)}</p></div>
      <div className="ge-step-actions">{look && !again && <button type="button" className="ge-btn ge-btn-primary" onClick={() => { setAt(0); setError(''); setAgain(true); }}>Connect again</button>}
        {app !== 'gmail' && <button type="button" className={`ge-btn${look || again ? '' : ' ge-btn-primary'}`} onClick={() => onTab(app)}>Open {guide.name}</button>}{app === 'gmail' && <button type="button" className={`ge-btn${look || again ? '' : ' ge-btn-primary'}`} onClick={() => onTab('inbox')}>Open the inbox</button>}
        {state?.status === 'problem' && <button type="button" className="ge-btn" disabled={busy} onClick={() => void run(async () => { await hubRequest(`reconnect/${app}`, {}); await readHub(); })}>Try again</button>}
        <button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={() => void disconnect()}>Disconnect</button></div>
      {app === 'gmail' && mail && <div className="hub-connected-choice"><strong>What to read</strong>{reading}</div>}
    </div>}
    {total > 1 && (!connected || again) && <StepBar total={total} done={at} label={`Steps to connect ${guide.name}`} />}
    {(!connected || at > 0 || again) && <ol className="ge-card ge-steps">{guide.steps.map((step: SetupStep, index) => <Step key={step.title} number={index + 1} title={step.title} state={index < at ? 'done' : index === at ? 'now' : 'later'} onOpen={() => { setError(''); setAt(index); }}>
      <p>{step.text}</p>{body(step, index)}
      {notice && <p className="hub-trouble" role="alert">{notice}</p>}{!notice && signIn.notice && <p role="status">{signIn.notice}</p>}
    </Step>)}</ol>}
    {connected && !again && notice && at === 0 && <p className="hub-note" role="alert">{notice}</p>}
    <SetupAsk app={app} step={connected && at === 0 ? undefined : at + 1} onOpenStep={setAt2 => setAt(Math.max(0, Math.min(total - 1, setAt2 - 1)))} onOpenApp={onOpenApp} />
    <p className="hub-small">The helper sees these steps and your question. It never sees your keys, your mail or your Memory.</p>
  </div>;
}
export function Title({ app, name, text }: { app: string; name: string; text: string }) {
  return <header className="hub-title"><span className="ge-row-tile" aria-hidden="true"><AppMark app={app} /></span><div><h2>{name}</h2><p>{text}</p></div></header>;
}
function BlueskyForm({ busy, onSave }: { busy: boolean; onSave(account: string, password: string): void }) {
  const [handle, setHandle] = useState(''), [password, setPassword] = useState('');
  const ready = Boolean(handle.trim() && password.trim());
  return <form className="hub-key" aria-label="Connect Bluesky" onSubmit={event => { event.preventDefault(); if (ready && !busy) onSave(handle.trim().replace(/^@/, ''), password.trim()); }}>
    <span className="ge-field"><input value={handle} onChange={event => setHandle(event.target.value)} placeholder="you.bsky.social" aria-label="Bluesky handle" autoComplete="off" spellCheck={false} disabled={busy} /></span>
    <span className="ge-field"><input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="xxxx-xxxx-xxxx-xxxx" aria-label="Bluesky app password" autoComplete="off" disabled={busy} /></span>
    <button type="submit" className="ge-btn ge-btn-primary" disabled={busy || !ready}>{busy ? 'Asking Bluesky…' : 'Check and connect'}</button>
  </form>;
}
function XKeys({ busy, address, onSave }: { busy: boolean; address: string; onSave(id: string, secret: string): void }) {
  const [id, setId] = useState(''), [secret, setSecret] = useState(''), [copied, setCopied] = useState(false);
  return <>{address && <div className="hub-code"><span>Return address</span><code>{address}</code><button type="button" className="ge-btn ge-btn-small" onClick={() => void navigator.clipboard?.writeText(address).then(() => setCopied(true), () => setCopied(false))}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}</button></div>}
    <form className="hub-key" aria-label="The two X keys" onSubmit={event => { event.preventDefault(); if (id.trim() && !busy) onSave(id.trim(), secret.trim()); }}>
      <span className="ge-field"><input value={id} onChange={event => setId(event.target.value)} placeholder="Client ID" aria-label="X Client ID" autoComplete="off" spellCheck={false} disabled={busy} /></span>
      <span className="ge-field"><input type="password" value={secret} onChange={event => setSecret(event.target.value)} placeholder="Client Secret" aria-label="X Client Secret" autoComplete="off" disabled={busy} /></span>
      <button type="submit" className="ge-btn ge-btn-primary" disabled={busy || !id.trim()}>{busy ? 'Saving…' : 'Save the keys'}</button>
    </form></>;
}
