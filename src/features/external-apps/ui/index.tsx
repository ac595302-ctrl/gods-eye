import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isFlag, oneOf, readPlace, useRememberedState } from '../../../platform/rememberedPlace';
import { lazy } from '../../../platform/lazyView';
import { Braces, ClipboardCheck, Inbox, Settings2, ShieldCheck, Sparkles, SquareTerminal } from 'lucide-react';
import { preloadConnectorApprovals, useOptionalConnectorApprovalAccess } from '../../../components/layout/ConnectorApprovalAccess';
import { useAppStore } from '../../../store/useAppStore';
import type { ResearchCitation } from '../../../shared/externalResearch';
import AgentAccessPanel from './AgentAccessPanel';
import GmailWorkspace from './GmailWorkspace';
import RedditWorkspace from './RedditWorkspace';
import DriveBackupWorkspace from './DriveBackupWorkspace';
import ResearchPanel from '../../ask-ai/ui/research/ResearchPanel';
import ResearchResizeHandle from '../../ask-ai/ui/research/ResearchResizeHandle';
import XWorkspace from './XWorkspace';
import YouTubeWorkspace from './YouTubeWorkspace';
// Loaded when its tab opens: it brings the Social feed's post views and styles.
const BlueskyWorkspace = lazy(() => import('./BlueskyWorkspace'));
// The hub (owner, 20 Dec 2026): Connections, Inbox, the chats and Agent access load when they open.
const ConnectionsPage = lazy(() => import('./hub/ConnectionsPage'));
const InboxPage = lazy(() => import('./hub/InboxPage'));
const ChatPage = lazy(() => import('./hub/ChatPage'));
const AgentsPage = lazy(() => import('./hub/AgentsPage'));
// Codex and OpenCode views: one lazy shell, two protocol adapters (docs/AGENT_VIEWS_DESIGN_2026-11-26.md).
const AgentWorkspace = lazy(() => import('./agents/AgentWorkspace'));
import type { VideoItem } from '../../global-feed/shared/videoFeed';
import { clock } from '../../global-feed/ui/video/videoFormat';
import { videoForResearch } from '../../global-feed/shared/youtubeRetention';
import { ConnectionLauncher, useAccountSignIn } from './ConnectionsPanel';
import type { ChatApp } from './hub/ChatPage';
import { AppMark } from './hub/marks';
import { hubRequest, hubState, markHubRead, useHub, type ExternalAppsPlace } from '../runtime/hub';
import { HUB_APP_NAME } from '../shared/hub';
import type { ConnectionsClient } from './connectionClient';
import { externalAppsClient, type ExternalAppsClient, type GmailMessage, type XPost } from './client';
import type { RedditPost } from './redditClient';
import type { ResearchClient } from '../../ask-ai/ui/research/researchClient';
import { ProviderGlyph } from './WorkspacePrimitives';
import { consumeGmailSourceHandoff } from '../runtime/gmailSourceHandoff';
import { notifyConnectorChange, onConnectorChange } from '../../../platform/connectorChanges';
import type { GmailSelection } from '../../../shared/externalResearch';
import { MemoryControl } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { isHTMLElement } from '../../../platform/dom/realmSafe';

const EXTERNAL_APPS_TABS = ['inbox', 'gmail', 'discord', 'telegram', 'slack', 'x', 'reddit', 'youtube', 'bluesky', 'drive', 'codex', 'opencode', 'agent-access'] as const;
type ExternalAppsTab = typeof EXTERNAL_APPS_TABS[number];
type ProviderTab = 'gmail' | 'x' | 'reddit' | 'youtube' | 'bluesky' | 'drive';
const CHAT_TABS: ChatApp[] = ['discord', 'telegram', 'slack'];
const isTab = (value: unknown): value is ExternalAppsTab => (EXTERNAL_APPS_TABS as readonly unknown[]).includes(value);
// The page that the hub opens on is part of its first picture (platform/lazyView.ts).
if (typeof window !== 'undefined') {
  const first = readPlace('external-apps:tab', oneOf(EXTERNAL_APPS_TABS)) || 'inbox';
  void (first === 'inbox' ? InboxPage : (CHAT_TABS as string[]).includes(first) ? ChatPage : first === 'agent-access' ? AgentsPage : first === 'codex' || first === 'opencode' ? AgentWorkspace : first === 'bluesky' ? BlueskyWorkspace : undefined)?.preload();
}
const PROVIDER_TABS: Array<{ id: ProviderTab; label: string; tab?: string }> = [
  { id: 'gmail', label: 'Gmail' }, { id: 'x', label: 'X' }, { id: 'reddit', label: 'Reddit' },
  { id: 'youtube', label: 'YouTube' }, { id: 'bluesky', label: 'Bluesky' }, { id: 'drive', label: 'Google Drive', tab: 'Drive' },
];
type ConnectionState = 'checking' | 'connected' | 'disconnected' | 'unavailable';
type OpenResearchItem = { id: string; sequence: number; mailboxKey?: string; citation?: boolean };

export type ExternalAppsWorkspaceProps = {
  windowId?: string;
  initialConnectionsOpen?: boolean;
  initialProvider?: ExternalAppsTab;
  /** One place to open: a tab, the steps of one app, a chat or a mail. A new `sequence` opens it again. */
  place?: ExternalAppsPlace & { sequence: number };
  agentDraft?: { text: string; sequence: number };
  /** Fixture transport for the Codex and OpenCode views; production uses the HTTP client. */
  agentClient?: import('./agents/agentClient').AgentClient;
  modalView?: boolean;
  client?: ExternalAppsClient;
  researchClient?: ResearchClient;
  connectionsClient?: ConnectionsClient;
  xReadGatewayMounted?: boolean;
};

export default function ExternalAppsWorkspace({ windowId, modalView = false, client = externalAppsClient, agentClient, researchClient, connectionsClient, xReadGatewayMounted = false, initialConnectionsOpen = false, agentDraft, place, initialProvider }: ExternalAppsWorkspaceProps) {
  const asked = isTab(place?.tab) ? place.tab : initialProvider;
  // Its place comes back after another feature was open (owner, 6 Dec 2026: every feature keeps its last view). A launch for a provider opens it.
  const [activeTab, setActiveTab] = useRememberedState<ExternalAppsTab>('external-apps:tab', asked || 'inbox', oneOf(EXTERNAL_APPS_TABS), Boolean(asked));
  useEffect(() => { if (initialProvider) setActiveTab(initialProvider); }, [initialProvider, agentDraft?.sequence]);
  const [researchOpen, setResearchOpen] = useRememberedState('external-apps:research', false, isFlag);
  const [researchExpanded, setResearchExpanded] = useState(false);
  const [researchWidth, setResearchWidth] = useState<number | null>(() => {
    try { const value = Number(window.localStorage.getItem('godseye.research.sidebar-width')); return value >= .12 && value <= .85 ? value : null; } catch { return null; }
  });
  const [researchResizing, setResearchResizing] = useState(false);
  const resizeResearch = useCallback((fraction: number) => {
    setResearchWidth(fraction);
    try { window.localStorage.setItem('godseye.research.sidebar-width', String(fraction)); } catch { /* Optional layout preference only. */ }
  }, []);
  // Connections is a page of this feature: null is closed, and `app` is the app whose steps are open.
  const [connections, setConnections] = useState<{ app: string | null; again?: boolean } | null>(initialConnectionsOpen ? { app: null } : null);
  const [chat, setChat] = useState<{ app: string; id: string } | null>(null);
  const hub = useHub();
  const [connectionRevision, setConnectionRevision] = useState(0);
  const openConnections = useCallback((app?: string) => setConnections({ app: typeof app === 'string' ? app : null }), []);
  const connectGmail = useCallback(() => openConnections('gmail'), [openConnections]), connectX = useCallback(() => openConnections('x'), [openConnections]);
  const signInGmail = useCallback(() => setConnections({ app: 'gmail', again: true }), []), signInX = useCallback(() => setConnections({ app: 'x', again: true }), []), signInReddit = useCallback(() => setConnections({ app: 'reddit', again: true }), []);
  const openTab = useCallback((tab: string, chatId?: string) => { if (!isTab(tab)) return; setConnections(null); setActiveTab(tab); if (chatId) setChat({ app: tab, id: chatId }); }, [setActiveTab]);
  const connectionChanged = useCallback((provider?: string) => {
    const changed = provider || connections?.app;
    if (changed === 'gmail' || changed === 'x') notifyConnectorChange(changed);
    else setConnectionRevision(value => value + 1);
  }, [connections?.app]);
  const [searchTarget, setSearchTarget] = useState<HTMLDivElement | null>(null);
  const [controlsTarget, setControlsTarget] = useState<HTMLDivElement | null>(null);
  const [gmailConnection, setGmailConnection] = useState<ConnectionState>('checking');
  const [xConnection, setXConnection] = useState<ConnectionState>('checking');
  const [redditConnection, setRedditConnection] = useState<ConnectionState>('checking');
  const [driveConnection, setDriveConnection] = useState<ConnectionState>('checking');
  const [youtubeConnection, setYoutubeConnection] = useState<ConnectionState>('checking');
  const [blueskyConnection, setBlueskyConnection] = useState<ConnectionState>('checking');
  const [agentState, setAgentState] = useState<Record<'codex' | 'opencode', ConnectionState>>({ codex: 'checking', opencode: 'checking' });
  const onCodexAvailability = useCallback((state: ConnectionState) => setAgentState(current => ({ ...current, codex: state })), []);
  const onOpenCodeAvailability = useCallback((state: ConnectionState) => setAgentState(current => ({ ...current, opencode: state })), []);
  const manageAgentEngine = useCallback(() => setResearchOpen(true), []);
  const [gmailResearchItem, setGmailResearchItem] = useState<OpenResearchItem | null>(null);
  const [xResearchItem, setXResearchItem] = useState<OpenResearchItem | null>(null);
  const [researchDraft, setResearchDraft] = useState<{ sequence: number; label: string; text: string; file?: File; gmailSelection?: GmailSelection; question?: string } | null>(null);
  useEffect(() => onConnectorChange('gmail', () => {
    setResearchDraft(current => current?.gmailSelection ? null : current);
    setGmailResearchItem(null);
    setConnectionRevision(value => value + 1);
  }), []);
  useEffect(() => onConnectorChange('x', () => {
    setXResearchItem(null);
    setConnectionRevision(value => value + 1);
  }), []);
  const researchItemSequence = useRef(0);
  const signIn = useAccountSignIn({ open: connections !== null, onChanged: connectionChanged, client: connectionsClient });
  useEffect(() => {
    if (initialConnectionsOpen || place?.tab === 'connections' || place?.connect) setConnections({ app: place?.connect || null }); else if (place && isTab(place.tab)) openTab(place.tab, place.chat);
    if (place?.mail) setGmailResearchItem({ id: place.mail, mailboxKey: place.mailboxKey, citation: true, sequence: ++researchItemSequence.current });
  }, [initialConnectionsOpen, openTab, place?.sequence, place?.tab, place?.connect, place?.chat, place?.mail, place?.mailboxKey]);
  useEffect(() => {
    const receive = () => {
      const item = consumeGmailSourceHandoff(windowId);
      if (!item) return;
      setActiveTab('gmail');
      setGmailResearchItem({ id: item.id, mailboxKey: item.mailboxKey, citation: true, sequence: ++researchItemSequence.current });
      if (item.draft) setResearchDraft({ sequence: ++researchItemSequence.current, label: 'Gmail · Selected message',
        text: '', question: item.draft.question, gmailSelection: item.draft.selection });
      setResearchOpen(Boolean(item.draft));
    };
    window.addEventListener('gmail-source-handoff',receive);receive();
    return()=>window.removeEventListener('gmail-source-handoff',receive);
  }, [windowId]);

  const onGmailConnectionChange = useCallback((state: ConnectionState) => setGmailConnection(state), []);
  const onXConnectionChange = useCallback((state: ConnectionState) => setXConnection(state), []);
  const onRedditConnectionChange = useCallback((state: ConnectionState) => setRedditConnection(state), []);
  const onDriveConnectionChange = useCallback((state: ConnectionState) => setDriveConnection(state), []);
  const onYoutubeConnectionChange = useCallback((state: ConnectionState) => setYoutubeConnection(state), []);
  const onBlueskyConnectionChange = useCallback((state: ConnectionState) => setBlueskyConnection(state), []);
  const onManageResearchGrants = useCallback(() => {
    setResearchOpen(false);
    setActiveTab('agent-access');
  }, []);
  const onOpenResearchCitation = useCallback((citation: ResearchCitation) => {
    const item = { id: citation.remoteId, sequence: ++researchItemSequence.current };
    setResearchOpen(false);
    if (citation.provider === 'gmail') {
      setActiveTab('gmail');
      setGmailResearchItem({ ...item, citation: true, mailboxKey: citation.mailboxKey });
    } else {
      setActiveTab('x');
      setXResearchItem(item);
    }
  }, []);
  const onDiscussGmailMessage = useCallback((message: GmailMessage, partId?: string, filename?: string) => {
    const { mailboxKey, readRevision, id: messageId, threadId } = message;
    if (!mailboxKey || !readRevision) return;
    setResearchDraft({ sequence: ++researchItemSequence.current,
      label: partId ? `Gmail attachment · ${filename}` : `Gmail · ${message.subject || '(no subject)'}`,
      text: '', gmailSelection: { mailboxKey, messageId, threadId, revision: readRevision, ...(partId ? { partId } : {}) } });
    setResearchOpen(true);
  }, []);
  const onDiscussXPost = useCallback((post: XPost) => {
    setResearchDraft({ sequence: ++researchItemSequence.current, label: `X · @${post.author.username || post.author.name || 'account'}`, text: `Source: ${post.url}\n${post.textTruncated ? 'Provider text truncated.\n' : ''}${post.text}`.slice(0, 3000) });
    setResearchOpen(true);
  }, []);
  const onDiscussRedditPost = useCallback((post: RedditPost) => {
    setResearchDraft({ sequence: ++researchItemSequence.current, label: `Reddit · ${post.title.slice(0, 120)}`, text: `Community: ${post.subreddit || 'Unknown'}\nSource: ${post.sourceUrl}\n${post.textTruncated ? 'Provider text truncated.\n' : ''}${post.text}`.slice(0, 3000) });
    setResearchOpen(true);
  }, []);
  const onDiscussVideo = useCallback((preview: VideoItem) => {
    const item = videoForResearch(preview);
    const chapters = item.chapters?.length ? `\nChapters: ${item.chapters.map((chapter) => `${clock(chapter.at)} ${chapter.title}`).join('; ')}` : '';
    const comments = item.comments?.items.length ? `\nViewer comments (public sample, opinions): ${item.comments.items.slice(0, 6).map((comment) => `${comment.author}: ${comment.text.slice(0, 140)}`).join(' | ')}` : '';
    setResearchDraft({ sequence: ++researchItemSequence.current, label: `YouTube · ${item.title.slice(0, 120)}`, text: `Channel: ${item.channel.name}\nPublished: ${item.publishedAt}${item.live === 'live' ? ' (live now)' : ''}\nSource: ${item.url}\n${item.description}${chapters}${comments}`.slice(0, 3000) });
    setResearchOpen(true);
  }, []);
  const approvals = useOptionalConnectorApprovalAccess();
  const openWindow = useAppStore((state) => state.openWindow);
  const selectedProvider = ({ inbox: 'Inbox', gmail: 'Gmail', discord: 'Discord', telegram: 'Telegram', slack: 'Slack', x: 'X', reddit: 'Reddit', youtube: 'YouTube', bluesky: 'Bluesky', drive: 'Google Drive', codex: 'Codex', opencode: 'OpenCode', 'agent-access': 'Agent access' } as const)[activeTab];
  const shownTab = connections ? null : activeTab;
  const blueskyInbox = useMemo(() => {
    const state = hubState(hub.states, 'bluesky'), rows = (hub.inbox?.rows || []).filter(row => row.app === 'bluesky');
    return { replies: rows.filter(row => row.kind === 'mention'), messages: rows.filter(row => row.kind === 'direct'), note: state?.problem,
      onAnswer: async (item: { id: string; owner?: string; place: { id: string } }, text: string) => { const owner = item.owner; if (!owner || state?.owner !== owner || !rows.some(row => row.owner === owner && row.id === item.id && row.place.id === item.place.id)) throw Error('Reopen this conversation before replying.'); await hubRequest('send', { app: 'bluesky', placeId: item.place.id, owner, text }); void markHubRead({ ids: [item.id], app: 'bluesky', owner }).catch(() => undefined); },
      onSeen: (ids: string[]) => { void markHubRead({ ids, app: 'bluesky', owner: state?.owner }).catch(() => undefined); } };
  }, [hub.inbox, hub.states]);
  // A chat has its tab once its bot is connected, or while its page is open.
  const chatTabs = CHAT_TABS.filter(id => activeTab === id || hubState(hub.states, id)?.connected);
  // What each tab says about its connection: in its accessible name and its tooltip, never as a coloured dot.
  const providerState = (id: ProviderTab): { state: string; title?: string } => {
    const state = { gmail: gmailConnection, x: xConnection, reddit: redditConnection, youtube: youtubeConnection, bluesky: blueskyConnection, drive: driveConnection }[id];
    if (id === 'x' && (!xReadGatewayMounted || state === 'disconnected')) return { state: 'public', title: 'Public reading available without a connected account' };
    if (id !== 'gmail' && state === 'checking' && activeTab !== id) return { state: 'Not checked' };
    if (id === 'youtube' && state === 'disconnected') return { state: 'feeds only', title: 'no API key (public feeds only)' };
    if (id === 'bluesky' && state === 'disconnected') return { state: 'public', title: 'public reading (post search needs your account)' };
    return { state };
  };
  const agentTitle = (state: ConnectionState) => state === 'checking' ? 'not checked' : state === 'connected' ? 'ready' : 'unavailable';
  const tabProps = (id: ExternalAppsTab) => ({ id: `external-apps-tab-${id}`, role: 'tab', 'aria-selected': shownTab === id, 'aria-controls': `external-apps-panel-${id}`, tabIndex: activeTab === id ? 0 : -1, onClick: () => openTab(id) });
  const accountState = activeTab === 'gmail' ? gmailConnection : activeTab === 'reddit' ? redditConnection : null;
  const toolsShown = connections ? false : accountState ? accountState !== 'disconnected' && accountState !== 'checking' : activeTab === 'x' || activeTab === 'youtube' || activeTab === 'bluesky';
  const handleTabKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isHTMLElement(event.target) || event.target.getAttribute('role') !== 'tab') return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const current = tabs.indexOf(event.target as HTMLButtonElement);
    const next = event.key === 'ArrowRight' ? (current + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (current + tabs.length - 1) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (next >= 0) {
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    }
  };

  return (
    <div
      className="external-apps liquid-app-scope flex h-full min-h-0 min-w-0 flex-col text-(--ge-ink)"
      data-feature-id="flash-wire"
      data-public-product="external-apps"
      data-module-state="active"
      data-research-open={researchOpen}
      data-research-expanded={researchExpanded}
    >
      <header className="flash-wire-header" data-window={modalView || undefined}>
        <h1 className="sr-only">External Apps</h1>
        <div className="external-provider-strip ge-tabs" role="tablist" aria-label="External Apps sections" onKeyDown={handleTabKeys}>
          <button type="button" {...tabProps('inbox')} aria-label={hub.counts.total ? `Inbox, ${hub.counts.total} new` : 'Inbox'} className="external-agent-access ge-tab" title="Inbox: new mail, messages and alerts"><Inbox aria-hidden="true" /><span className="external-tab-name">Inbox</span>{hub.counts.total > 0 && <span className="external-tab-count" aria-hidden="true">{hub.counts.total}</span>}</button>
          <div className="external-provider-tabs" role="presentation">{PROVIDER_TABS.flatMap(entry => entry.id === 'gmail' ? [entry, ...chatTabs.map(id => ({ id, label: HUB_APP_NAME[id], tab: undefined }))] : [entry]).map(({ id, label, tab }) => {
            if (id === 'discord' || id === 'telegram' || id === 'slack') return <button key={id} type="button" {...tabProps(id)} className="external-provider-tab ge-tab" title={label}><span className="external-provider-glyph external-chat-glyph" aria-hidden="true"><AppMark app={id} /></span><span className="external-tab-name">{label}</span></button>;
            const { state, title } = providerState(id);
            return <button key={id} type="button" {...tabProps(id)} className="external-provider-tab ge-tab" title={`${label}: ${title || state}`} aria-label={tab ? `${label} ${state}` : undefined}>
              <ProviderGlyph provider={id} /><span className="external-tab-name">{tab || label}</span><span className="sr-only" data-state={state}> {state}</span>
            </button>;
          })}</div>
          <button type="button" {...tabProps('codex')} aria-label="Codex" className="external-agent-access ge-tab" title={`Codex: ${agentTitle(agentState.codex)}`} data-state={agentState.codex}><SquareTerminal aria-hidden="true" /><span className="external-tab-name">Codex</span></button>
          <button type="button" {...tabProps('opencode')} aria-label="OpenCode" className="external-agent-access ge-tab" title={`OpenCode: ${agentTitle(agentState.opencode)}`} data-state={agentState.opencode}><Braces aria-hidden="true" /><span className="external-tab-name">OpenCode</span></button>
          <button type="button" {...tabProps('agent-access')} aria-label="Agent access" className="external-agent-access ge-tab" title="Agent access"><ShieldCheck aria-hidden="true" /><span className="external-tab-name">Agent access</span></button>
        </div>
        <div className="external-actions">
          <button type="button" onClick={() => setResearchOpen((open) => !open)} className={`external-header-action external-research-toggle${researchOpen ? ' is-active' : ''}`} aria-expanded={researchOpen} aria-controls="external-apps-research" title="Research across approved sources"><Sparkles aria-hidden="true" /><span>Research</span></button>
          <button type="button" onPointerEnter={preloadConnectorApprovals} onFocus={preloadConnectorApprovals} onClick={() => approvals?.open()} disabled={!approvals} className="external-header-action" title="Connector approvals"><ClipboardCheck aria-hidden="true" /><span>Approvals</span></button>
          <button type="button" onClick={() => connections ? setConnections(null) : openConnections()} className={`external-header-action${connections ? ' is-active' : ''}`} aria-pressed={connections !== null} title="Connections"><Settings2 aria-hidden="true" /><span>Connections</span></button>
          <MemoryControl featureId="flash-wire" />
        </div>
        {/* An app's search and reading controls show when they can do something: not before its account is connected. */}
        <div className="external-tools" hidden={!toolsShown}>
          <div ref={setSearchTarget} className="external-search" aria-label={`${selectedProvider} search`} />
          <div ref={setControlsTarget} className="external-header-controls" />
        </div>
      </header>

      <main className="external-apps-main flex min-h-0 flex-1 overflow-hidden" data-research-open={researchOpen}>
        <div className="external-apps-provider-column flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="external-provider-panels flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {connections && <React.Suspense fallback={<p className="p-6 text-xs text-(--ge-ink-3)" role="status">Opening Connections…</p>}><ConnectionsPage app={connections.app} again={connections.again} onApp={app => setConnections({ app })} onClose={() => setConnections(null)} onTab={openTab} onChanged={connectionChanged} signIn={signIn} driveConnected={driveConnection === 'connected'} /></React.Suspense>}
        {(['inbox', ...CHAT_TABS] as const).map(id => <section key={id} id={`external-apps-panel-${id}`} role="tabpanel" aria-labelledby={`external-apps-tab-${id}`} aria-hidden={shownTab !== id} className="min-h-0 flex-1" style={{ display: shownTab === id ? 'flex' : 'none' }}>
          {shownTab === id && <React.Suspense fallback={<p className="p-6 text-xs text-(--ge-ink-3)" role="status">Opening {id === 'inbox' ? 'your inbox' : HUB_APP_NAME[id]}…</p>}>{id === 'inbox' ? <InboxPage active onConnect={() => openConnections()} /> : <ChatPage key={id} app={id} active chat={chat?.app === id ? chat.id : undefined} onConnect={() => openConnections(id)} />}</React.Suspense>}
        </section>)}
        <section
          id="external-apps-panel-gmail"
          role="tabpanel"
          aria-labelledby="external-apps-tab-gmail"
          aria-hidden={shownTab !== 'gmail'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'gmail' ? 'flex' : 'none' }}
        >
          <GmailWorkspace client={client} connectionRevision={connectionRevision} onConnect={connectGmail} onSignInAgain={signInGmail} onDiscussMessage={onDiscussGmailMessage} onAttachToResearch={onDiscussGmailMessage} openResearchItem={gmailResearchItem} searchTarget={activeTab === 'gmail' ? searchTarget : null} controlsTarget={activeTab === 'gmail' ? controlsTarget : null} onConnectionChange={onGmailConnectionChange} />
        </section>
        <section
          id="external-apps-panel-x"
          role="tabpanel"
          aria-labelledby="external-apps-tab-x"
          aria-hidden={shownTab !== 'x'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'x' ? 'flex' : 'none' }}
        >
          <XWorkspace client={client} connectionRevision={connectionRevision} onConnect={connectX} onSignInAgain={signInX} onDiscussPost={onDiscussXPost} active={activeTab === 'x'} gatewayMounted={xReadGatewayMounted} openResearchItem={xResearchItem} searchTarget={activeTab === 'x' ? searchTarget : null} controlsTarget={activeTab === 'x' ? controlsTarget : null} onConnectionChange={onXConnectionChange} connectAction={<ConnectionLauncher provider="x" client={connectionsClient} onChanged={connectionChanged} onConfigure={provider => openConnections(provider === 'reddit' ? undefined : provider)} />} />
        </section>
        <section
          id="external-apps-panel-reddit"
          role="tabpanel"
          aria-labelledby="external-apps-tab-reddit"
          aria-hidden={shownTab !== 'reddit'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'reddit' ? 'flex' : 'none' }}
        >
          <RedditWorkspace active={activeTab === 'reddit'} connectionRevision={connectionRevision} searchTarget={activeTab === 'reddit' ? searchTarget : null} controlsTarget={activeTab === 'reddit' ? controlsTarget : null} onConnectionChange={onRedditConnectionChange} onConnect={() => openConnections()} onSignInAgain={signInReddit} onDiscussPost={onDiscussRedditPost} connectAction={<ConnectionLauncher provider="reddit" client={connectionsClient} onChanged={connectionChanged} onConfigure={provider => openConnections(provider === 'reddit' ? undefined : provider)} />} />
        </section>
        <section
          id="external-apps-panel-youtube"
          role="tabpanel"
          aria-labelledby="external-apps-tab-youtube"
          aria-hidden={shownTab !== 'youtube'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'youtube' ? 'flex' : 'none' }}
        >
          {activeTab === 'youtube' || youtubeConnection !== 'checking' ? <YouTubeWorkspace active={activeTab === 'youtube'} searchTarget={activeTab === 'youtube' ? searchTarget : null} controlsTarget={activeTab === 'youtube' ? controlsTarget : null} onConnectionChange={onYoutubeConnectionChange} onDiscussVideo={onDiscussVideo} /> : null}
        </section>
        <section
          id="external-apps-panel-bluesky"
          role="tabpanel"
          aria-labelledby="external-apps-tab-bluesky"
          aria-hidden={shownTab !== 'bluesky'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'bluesky' ? 'flex' : 'none' }}
        >
          {activeTab === 'bluesky' || blueskyConnection !== 'checking' ? <React.Suspense fallback={<p className="p-6 text-xs text-(--ge-ink-3)" role="status">Opening Bluesky…</p>}><BlueskyWorkspace active={shownTab === 'bluesky'} inbox={blueskyInbox} searchTarget={activeTab === 'bluesky' ? searchTarget : null} controlsTarget={activeTab === 'bluesky' ? controlsTarget : null} onConnectionChange={onBlueskyConnectionChange} /></React.Suspense> : null}
        </section>
        <section
          id="external-apps-panel-drive"
          role="tabpanel"
          aria-labelledby="external-apps-tab-drive"
          aria-hidden={shownTab !== 'drive'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'drive' ? 'flex' : 'none' }}
        >
          <DriveBackupWorkspace active={activeTab === 'drive'} onConnectionChange={onDriveConnectionChange} onConfigureKeys={() => openWindow('settings', 'CONNECTION KEYS', { initialTab: 'neural' })} />
        </section>
        <section
          id="external-apps-panel-codex"
          role="tabpanel"
          aria-labelledby="external-apps-tab-codex"
          aria-hidden={shownTab !== 'codex'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'codex' ? 'flex' : 'none' }}
        >
          {activeTab === 'codex' || agentState.codex !== 'checking' ? <React.Suspense fallback={<p className="p-6 text-xs text-(--ge-ink-3)" role="status">Opening Codex…</p>}><AgentWorkspace engine="codex" active={activeTab === 'codex'} prefill={asked === 'codex' ? agentDraft : undefined} client={agentClient} onManageEngine={manageAgentEngine} onAvailability={onCodexAvailability} /></React.Suspense> : null}
        </section>
        <section
          id="external-apps-panel-opencode"
          role="tabpanel"
          aria-labelledby="external-apps-tab-opencode"
          aria-hidden={shownTab !== 'opencode'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'opencode' ? 'flex' : 'none' }}
        >
          {activeTab === 'opencode' || agentState.opencode !== 'checking' ? <React.Suspense fallback={<p className="p-6 text-xs text-(--ge-ink-3)" role="status">Opening OpenCode…</p>}><AgentWorkspace engine="opencode" active={activeTab === 'opencode'} prefill={asked === 'opencode' ? agentDraft : undefined} client={agentClient} onManageEngine={manageAgentEngine} onAvailability={onOpenCodeAvailability} /></React.Suspense> : null}
        </section>
        <section
          id="external-apps-panel-agent-access"
          role="tabpanel"
          aria-labelledby="external-apps-tab-agent-access"
          aria-hidden={shownTab !== 'agent-access'}
          className="min-h-0 flex-1"
          style={{ display: shownTab === 'agent-access' ? 'flex' : 'none' }}
        >
          {activeTab === 'agent-access' ? <React.Suspense fallback={<p className="p-6 text-xs text-(--ge-ink-3)" role="status">Opening Agent access…</p>}><AgentsPage active={shownTab === 'agent-access'} details={<AgentAccessPanel client={client} />} /></React.Suspense> : null}
        </section>
        </div>
        </div>
        <div className="external-research-dock" data-open={researchOpen} data-expanded={researchExpanded} data-resizing={researchResizing} style={{ '--research-dock-width': researchWidth === null ? 'clamp(280px, 24%, 300px)' : `${researchWidth * 100}%` } as React.CSSProperties}>
        {researchOpen && !researchExpanded && <ResearchResizeHandle onResize={resizeResearch} onDragging={setResearchResizing} />}
        <ResearchPanel active={researchOpen} prefill={researchDraft} connectionRevision={connectionRevision} expanded={researchExpanded} onPanelAction={change => { if (change.mode === 'close') setResearchOpen(false); else { setResearchOpen(true); setResearchExpanded(change.mode === 'expand'); } if (change.width !== undefined) resizeResearch(Math.max(.22, Math.min(.65, change.width))); }} onToggleExpanded={() => setResearchExpanded((value) => !value)} onClose={() => setResearchOpen(false)} onManageGrants={onManageResearchGrants} onOpenCitation={onOpenResearchCitation} client={researchClient} workspaceActions={<>
          <button type="button" onPointerEnter={preloadConnectorApprovals} onFocus={preloadConnectorApprovals} onClick={() => approvals?.open()} disabled={!approvals} className="external-header-action" title="Connector approvals"><ClipboardCheck className="h-4 w-4" aria-hidden="true" />Approvals</button>
          <button type="button" onClick={() => openConnections()} className="external-header-action"><Settings2 className="h-4 w-4" aria-hidden="true" />Connections</button>
        </>} />
        </div>
      </main>
    </div>
  );
}
