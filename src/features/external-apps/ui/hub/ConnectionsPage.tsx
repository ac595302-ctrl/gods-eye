import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Search, Send, X } from 'lucide-react';
import { PictureHeader, Row, RowList, SectionHead } from '../../../../shared/ui/hubParts';
import { AGENT_APPS, HUB_APPS, type AgentAppState } from '../../shared/hub';
import { setupGuide } from '../../shared/setupGuides';
import { hubRequest, useHub } from '../../runtime/hub';
import { useGrokBotConnection } from '../../runtime/grokBot';
import type { AccountSignIn } from '../ConnectionsPanel';
import { AppMark } from './marks';
import ConnectGuide, { useYoutubeKey } from './ConnectGuide';
import FileAccountGuide, { useFileAccounts, type FileAccountId } from './FileAccountGuide';
import SetupAsk from './SetupAsk';
import SiteAccounts, { PICTURE_SITES, siteSignIn } from './SiteAccounts';
import PostingAccounts from '../posting/PostingAccounts';
import { usePosting } from '../../runtime/posting';
import { POST_APP } from '../../shared/posting';
import './hub.css';

export type ConnectionsPageProps = {
  /** The app whose steps are open; null is the list of every app. */
  app: string | null;
  onApp(app: string | null): void;
  onClose(): void;
  onTab(tab: string, chat?: string): void;
  onChanged(): void;
  /** The service refused the saved sign-in: the steps open at the sign-in although the account is still listed. */
  again?: boolean;
  signIn: AccountSignIn;
  driveConnected?: boolean;
};
/** The page of the accounts that reports go to. */
export const REPORT_ACCOUNTS = 'report-accounts';
/** The apps the list offers, in the order of the approved drawing. */
const ADDABLE = ['gmail', 'discord', 'telegram', 'youtube', 'slack', 'bluesky', 'x', 'google-files', 'microsoft-files', 'drive', 'reddit'] as const;
const NAME: Record<string, string> = { drive: 'Google Drive backup', reddit: 'Reddit' };
const DOES: Record<string, string> = { drive: 'Backups only. It reads no other files.', reddit: 'Reddit takes no new apps now, so this cannot connect.' };
const On = ({ text = 'On' }: { text?: string }) => <span className="ge-on"><Check aria-hidden="true" />{text}</span>;

/** Every account and every AI app in one place (owner, 19 Dec 2026: connections were "really hard to use"). It is a
 * page of External Apps, so it always closes with its own button and never hides behind a fixed window. */
export default function ConnectionsPage({ app, again, onApp, onClose, onTab, onChanged, signIn, driveConnected }: ConnectionsPageProps) {
  const { states, error } = useHub();
  const [agents, setAgents] = useState<AgentAppState[] | null>(null), youtube = useYoutubeKey(), grokBot = useGrokBotConnection(), files = useFileAccounts(), posting = usePosting();
  useEffect(() => { const run = new AbortController(); hubRequest<{ apps: AgentAppState[] }>('agents', undefined, run.signal).then(answer => setAgents(Array.isArray(answer.apps) ? answer.apps : []), () => { /* The tiles stay usable without it. */ }); return () => run.abort(); }, []);
  const stateOf = (id: string) => (HUB_APPS as readonly string[]).includes(id) ? states?.find(entry => entry.app === id) : undefined;
  const account = (id: string) => id === 'gmail' ? signIn.status('gmail') : id === 'x' ? signIn.status('x') : undefined;
  const fileView = (id: string) => id === 'google-files' ? files.views?.google : id === 'microsoft-files' ? files.views?.microsoft : undefined;
  const connected = (id: string) => fileView(id) ? fileView(id)!.connected : id === 'youtube' ? youtube.ready : id === 'drive' ? driveConnected === true : id === 'reddit' ? signIn.reddit?.connected === true : stateOf(id)?.connected === true || account(id)?.connected === true;
  const guideOf = (id: string) => setupGuide(id);
  const nameOf = (id: string) => guideOf(id)?.name || NAME[id] || id;
  // Where the list stood when an app was opened, so "All apps" goes back to that place.
  const list = useRef<HTMLElement>(null), listAt = useRef(0);
  useLayoutEffect(() => { if (!app && list.current) list.current.scrollTop = listAt.current; }, [app]);
  const open = (id: string) => { listAt.current = list.current?.scrollTop ?? listAt.current; if (id === 'drive') onTab('drive'); else if (id === 'agents') onTab('agent-access'); else onApp(id); };
  const on = ADDABLE.filter(connected), off = ADDABLE.filter(id => !connected(id));
  const bar = <div className="hub-page-bar">{app ? <button type="button" className="ge-btn ge-btn-small" onClick={() => onApp(null)}><ArrowLeft size={15} strokeWidth={1.7} aria-hidden="true" />All apps</button> : <span />}
    <button type="button" className="ge-btn ge-btn-icon" aria-label="Close Connections" title="Close Connections" onClick={onClose}><X size={17} strokeWidth={1.6} aria-hidden="true" /></button></div>;
  // One app's page: its own scrolling part below the buttons, so it opens at its top and its text never runs under them.
  const page = (label: string, body: ReactNode) => <section key={app} className="ge-hub hub-app" aria-label={label}>{bar}<div className="hub-scroll">{body}</div></section>;
  if (app === 'google-files' || app === 'microsoft-files') return page(`Connect ${nameOf(app)}`, <FileAccountGuide app={app as FileAccountId} files={files} onOpenApp={open} />);
  if (app === PICTURE_SITES) return page('Accounts for Lens’s web search', <SiteAccounts />);
  if (app === REPORT_ACCOUNTS) return page('Accounts for your reports', <div className="ge-hub-page hub-sites"><PictureHeader art="newsprint" at="50% 42%" title="Where your reports go" lead="Add the accounts you post from. Report Studio opens the right one at the right place, with the text filled in. You press Post." /><PostingAccounts /></div>);
  if (app) return page(`Connect ${nameOf(app)}`, <ConnectGuide app={app} again={again} signIn={signIn} youtube={youtube} onChanged={onChanged} onTab={onTab} onDone={() => onApp(null)} onOpenApp={open} />);
  return <section key="list" ref={list} className="ge-hub hub-scroll" aria-label="Connections">{bar}
    <div className="ge-hub-page" data-wide="">
      <PictureHeader art="junction" at="50% 46%" title="All your apps, in one place" lead="New mail, messages and posts come here. You choose what God’s Eye may read." />
      {error && <p className="hub-note" role="alert">{error}</p>}
      <div className="hub-columns">
        <div>
          {on.length > 0 && <><SectionHead title="Connected" />
            <RowList label="Connected apps">{on.map(id => { const state = stateOf(id), problem = state?.problem || '', look = state?.status === 'problem' && !state.trying;
              return <Row key={id} className="hub-open-row" icon={<AppMark app={id} />} title={<button type="button" onClick={() => open(id)} aria-label={`${nameOf(id)}: ${look ? 'needs a look' : state?.trying ? 'does not answer now' : 'on'}. Change it`}>{nameOf(id)}</button>}
                text={state?.account || fileView(id)?.account || account(id)?.accountEmail || account(id)?.username || guideOf(id)?.does || DOES[id]} note={problem} tone={problem ? 'warm' : undefined} end={look ? <span className="hub-warm">Needs a look</span> : state?.trying ? 'Trying again' : <On text={state?.status === 'connecting' ? 'Connecting' : 'On'} />} />; })}</RowList></>}
          <SectionHead title="Add an app" note="Free, no card, unless it says so" />
          <RowList label="Apps you can add">{off.map(id => { const guide = guideOf(id), closed = id === 'reddit' && !signIn.canStart('reddit'), paid = id === 'x';
            return <Row key={id} muted={closed} icon={<AppMark app={id} />} title={nameOf(id)} text={id === 'reddit' && !closed ? 'Read the communities you follow.' : guide?.does || DOES[id]} note={paid ? guide!.price : guide ? `${guide.steps.length} steps` : undefined} tone={paid ? 'warm' : undefined}
              end={closed ? 'Closed' : <button type="button" className={`ge-btn${id === 'gmail' ? ' ge-btn-primary' : ''}`} aria-label={`${paid ? 'See the cost of' : id === 'youtube' ? 'Add a key for' : 'Connect'} ${nameOf(id)}`} onClick={() => id === 'reddit' ? signIn.start('reddit') : open(id)}>{paid ? 'See cost' : id === 'youtube' ? 'Add key' : 'Connect'}</button>} />; })}</RowList>
          <SectionHead title="Used by Report Studio" note="Optional" />
          <RowList label="Used by Report Studio"><Row className="hub-open-row" icon={<Send size={19} strokeWidth={1.7} aria-hidden="true" />} title="Accounts for your reports" text={posting.accounts?.length ? posting.accounts.map(account => `${account.name} on ${POST_APP[account.app].name}`).join(', ') : 'Post from your own X, Threads, Reddit, LinkedIn and more: a new post, a reply, a message or a community.'} end={<button type="button" className="ge-btn" aria-label="Set up accounts for your reports" onClick={() => open(REPORT_ACCOUNTS)}>{posting.accounts?.length ? 'Change' : 'Set up'}</button>} /></RowList>
          {siteSignIn() && <><SectionHead title="Used inside Lens" note="Optional" />
            <RowList label="Used inside Lens"><Row icon={<Search size={19} strokeWidth={1.7} aria-hidden="true" />} title="Google, Bing and Yandex" text="Sign in for the web search of Lens. It works without an account too." end={<button type="button" className="ge-btn" aria-label="Set up accounts for Lens’s web search" onClick={() => onApp(PICTURE_SITES)}>Open</button>} /></RowList></>}
          {(signIn.notice || signIn.error) && <p className="hub-note" role={signIn.error ? 'alert' : 'status'}>{signIn.error || signIn.notice}</p>}
        </div>
        <div>
          <SectionHead title="Your AI apps" note="Send a story or a file to them" />
          <div className="ge-card hub-agents" role="list" aria-label="Your AI apps">
            {AGENT_APPS.map(id => { const state = agents?.find(entry => entry.app === id), label = id === 'codex' ? 'ChatGPT, Codex' : id === 'claude' ? 'Claude' : id === 'gemini' ? 'Gemini' : id === 'grok' ? 'Grok' : 'OpenCode';
              return <div role="listitem" key={id}><button type="button" onClick={() => id === 'opencode' ? onApp('opencode') : onTab('agent-access')}><AppMark app={id} /><strong>{label}</strong><small>{state?.added && state.read ? 'Reads Memory' : id === 'opencode' || id === 'codex' ? 'Built in' : 'Set it up'}</small></button></div>; })}
            <div role="listitem"><button type="button" onClick={() => onApp('grokbot')}><AppMark app="grokbot" /><strong>Grok Bot</strong><small>{grokBot ? 'Send to' : 'Set it up'}</small></button></div>
          </div>
          <SectionHead title="Help" />
          <SetupAsk app="all" onOpenApp={open} />
          <p className="hub-small">The helper sees the steps of these apps and your question. It never sees your keys, your mail or your Memory.</p>
        </div>
      </div>
    </div>
  </section>;
}
