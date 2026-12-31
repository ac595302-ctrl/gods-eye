import {readerCitationLaunch} from '../../article-reader/runtime/readerLaunchIdentity';
import { useInvestigationSubject } from '../../investigations/runtime/useInvestigationSubject';
import {captureInvestigationReport} from '../../../shared/investigationReport';
import React, { Suspense, useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { lazy } from '../../../platform/lazyView';
import { ChartCandlestick, Database, Globe, MessageSquareText, PanelLeft, PanelRight, Radio, Satellite, Search, ShieldCheck, SquarePen, X } from 'lucide-react';
import ResearchPanel, { type ResearchWorkspaceCommand, type ResearchWorkspaceSnapshot } from '../../ask-ai/ui/research/ResearchPanel';
import type { FlowDecide } from '../../ask-ai/ui/research/FlowDecision';
import { conversationClient } from '../../ask-ai/ui/research/conversationClient';
import { DEFAULT_EXPERT_TEAM, defaultIntelWorkflow, intelWorkflowSchema, type IntelWorkflow } from '../../../shared/intelWorkflow';
import type { IntelInvestigation } from '../../../shared/intelInvestigation';
import { useAppStore } from '../../../store/useAppStore';
import { windowOf } from '../../../platform/windows/ownerWindow';
import { useArrives } from '../../../hooks/useArrives';
import { useRoomFor } from '../../../platform/windows/useBoxWidth';
import type { ResearchCitation } from '../../../shared/externalResearch';
import type { SavedResearchConversation } from '../../../shared/researchConversations';
import IntelMemoryCitation from './IntelMemoryCitation';
import IntelInvestigationPanel, { evidenceFor, investigationTabs, type InvestigationTab } from './IntelInvestigationPanel';
import { isFlag, oneOf, useRememberedState } from '../../../platform/rememberedPlace';
import IntelContextSearch from './IntelContextSearch';
import IntelChats from './IntelWorkspaceMenu';
import IntelMoreMenu from './IntelMoreMenu';
import { intelHandoff, intelGraphLaunch } from './intelHandoff';
import { fetchHandedPicture, parseHandedPictures } from '../../../shared/lensLaunch';
import { clearIntelPendingContext } from '../runtime/execution/intelPendingContext';
import { ResearchAutomationPage } from '../../ask-ai/ui/research/DeferredResearchAutomation';
import '../../ask-ai/ui/research/research.css';
import './intelSearch.css';
import {useFullPromptDraftStore} from '../runtime/fullPromptDraftStore';
import {presentStepNames,restoreWorkflowDraft,persistWorkflowDraft,acceptWorkflowDraft,workflowKey,INTEL_WORKFLOW_DRAFT_KEY} from '../runtime/workflowDraft';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import LightArt from '../../../shared/ui/LightArt';
import { isMacPlatform } from '../../../platform/studio/ui/StudioMenus';

const IntelGraphContext = lazy(() => import('./IntelGraphContext'));
const WorkflowEditor = lazy(() => import('./IntelWorkflowEditor'));
/** Below this width the chats and the evidence have no room beside the conversation: they lie over it. */
const EVIDENCE_BESIDE = 900;
const EMPTY_SNAPSHOT: ResearchWorkspaceSnapshot = { turns: [], conversation: null, running: false, model: '', effort: '', mode: 'default', mediaMode: 'standard', plugins: 0, attachments: 0, pendingRequests: 0 };
const RECOVERED_NOTICE = 'Recovered unsaved workflow draft. Save to accept it or discard to return to the saved profile.';
const launchHasPictures = (value: unknown) => Boolean(value && typeof value === 'object' && 'pictures' in value && parseHandedPictures(value.pictures).length);
function initialGraph() { return restoreWorkflowDraft(localStorage,defaultIntelWorkflow()); }

/** What a question may read by itself (researchService.ts offers the tools). The app's own live sources are named since 26 Dec
 * 2026: the list said web, Memory and news only, so nobody could know that an answer reads the map, the posts and the markets. */
const ON_DEMAND = [
  { icon: Globe, name: 'Public web', what: 'Built-in search and page reading.' },
  { icon: Radio, name: 'Posts and new reports', what: 'Bluesky, YouTube, reports of the last hours, and X when reading X is on.' },
  { icon: Satellite, name: 'World Map, live', what: 'Aircraft, airspace, outages, earthquakes, fires, storms and conflict near a place.' },
  { icon: ChartCandlestick, name: 'Markets, filings and scores', what: 'Quotes now, up to twelve years of prices, SEC filings and statements, live matches.' },
  { icon: Database, name: 'Unified Memory', what: 'Your saved records that may be used, searched when needed. Opening a chat loads none.' },
  { icon: MessageSquareText, name: 'Collected news and attachments', what: 'Publisher articles and what you attach. Private services ask first.' },
];

export default function IntelSearch({ launchData: incoming, onSessionOpened }: { launchData?: unknown; onSessionOpened?(): void }) {
  const graphLaunch = intelGraphLaunch(incoming);
  // Display-only arrivals cannot reopen a previous conversation or attach
  // pictures, a prompt or source IDs inherited from a singleton window.
  const launchData = graphLaunch ? undefined : incoming;
  const frame = useRef<HTMLDivElement>(null), roomy = useRoomFor(frame, EVIDENCE_BESIDE);
  const promptDraftCount=useFullPromptDraftStore(state=>state.entries.length),promptDraftError=useFullPromptDraftStore(state=>state.error);
  useEffect(()=>{const store=useFullPromptDraftStore.getState();store.load();const flush=()=>useFullPromptDraftStore.getState().flush();const protect=(event:BeforeUnloadEvent)=>{flush();if(Object.values(useFullPromptDraftStore.getState().changes).some(value=>value!==null)){event.preventDefault();event.returnValue='';}};window.addEventListener('pagehide',flush);window.addEventListener('beforeunload',protect);return()=>{flush();window.removeEventListener('pagehide',flush);window.removeEventListener('beforeunload',protect);};},[]);
  const [initial] = useState(initialGraph);
  const [graph, setGraph] = useState<IntelWorkflow>(initial.graph);
  const [savedGraph, setSavedGraph] = useState(() => JSON.stringify(initial.saved));
  const workflowChanged = useMemo(() => workflowKey(graph) !== workflowKey(JSON.parse(savedGraph)), [graph, savedGraph]);
  const savedWorkflow = useMemo(() => JSON.parse(savedGraph) as IntelWorkflow, [savedGraph]);
  // Its view, investigation tab and answer width come back after another feature was open (owner, 6 Dec 2026); a launch
  // that brings a conversation or material opens on the chat.
  const explicitLaunch = Boolean(launchData && typeof launchData === 'object' && Object.keys(launchData).length);
  const [view, setView] = useRememberedState<'chat' | 'canvas' | 'state' | 'tasks'>('intel-search:view', 'chat', oneOf(['chat', 'canvas', 'state', 'tasks'] as const), explicitLaunch);
  // Tasks stays mounted after its first opening, so a question that is being written is kept.
  const [tasksOpened, setTasksOpened] = useState(view === 'tasks');
  useEffect(() => { if (view === 'tasks') setTasksOpened(true); }, [view]);
  const [searching, setSearching] = useState(false);
  const [snapshot, setSnapshot] = useState(EMPTY_SNAPSHOT);
  // Behind text the light is quieter. A chat that comes back starts so, and the page keeps one light from its first frame.
  const [returns] = useState(() => { try { return Boolean(localStorage.getItem('intel-research-last-chat:intel-search') || localStorage.getItem('intel-search-last-research-chat')); } catch { return false; } });
  useEffect(() => {
    const requested = launchData && typeof launchData === 'object' && 'conversationId' in launchData ? launchData.conversationId : undefined;
    if (typeof requested === 'string' && snapshot.conversation?.id === requested) onSessionOpened?.();
  }, [launchData, snapshot.conversation?.id, onSessionOpened]);
  const [stateTab, setStateTab] = useRememberedState<InvestigationTab>('intel-search:state-tab', 'plan', oneOf(investigationTabs));
  const [answerExpanded,setAnswerExpanded]=useRememberedState('intel-search:answer-expanded', false, isFlag);
  const [railOpen, setRailOpen] = useState(() => { try { return localStorage.getItem('intel-evidence-panel-open') === 'true'; } catch { return false; } });
  useEffect(()=>{try{localStorage.setItem('intel-evidence-panel-open',String(railOpen));}catch{/* View preference remains available in this session. */}},[railOpen]);
  // The chats stand beside the conversation while there is room; over it they are open only until one is chosen.
  const [chatsKept, setChatsKept] = useState(() => { try { return localStorage.getItem('intel-chats-panel-open') === 'true'; } catch { return false; } }), [chatsOver, setChatsOver] = useState(false), [begun, setBegun] = useState(0);
  const chatsOpen = roomy ? chatsKept : chatsOver, chatsArrive = useArrives(chatsOpen);
  const showChats = useCallback((on: boolean) => { if (!roomy) { setChatsOver(on); return; } setChatsKept(on); try { localStorage.setItem('intel-chats-panel-open', String(on)); } catch { /* It stays for this session. */ } }, [roomy]);
  const [notice, setNotice] = useState(initial.recovered?RECOVERED_NOTICE:'');
  const draft=useRef({graph,dirty:workflowChanged});draft.current={graph,dirty:workflowChanged};
  const wasChanged=useRef(workflowChanged);
  // Steps that the person changed and did not save: a chat that is opened never replaces them (owner, 23 Dec 2026).
  const edited=useRef(initial.recovered);if(!workflowChanged)edited.current=false;
  const changeGraph=useCallback((next:IntelWorkflow)=>{edited.current=true;setGraph(next);},[]);
  // An edit that was undone or removed drops its stored draft, so a reload cannot bring it back. A first mount with no
  // edit leaves storage alone (an unreadable draft is kept). A new edit also clears the last notice.
  useEffect(()=>{const before=wasChanged.current;wasChanged.current=workflowChanged;
    if(!workflowChanged){if(before){try{localStorage.removeItem(INTEL_WORKFLOW_DRAFT_KEY);}catch{/* Storage stays as it is. */}setNotice(current=>current===RECOVERED_NOTICE?'':current);}}
    else if(!before)setNotice('');},[workflowChanged]);
  useEffect(()=>{if(!workflowChanged)return;const timer=window.setTimeout(()=>{try{persistWorkflowDraft(localStorage,graph);}catch{setNotice('Workflow draft could not be stored. Keep this view open and save or export before leaving.');}},350);return()=>window.clearTimeout(timer);},[graph,workflowChanged]);
  useEffect(()=>{const flush=()=>{if(draft.current.dirty)try{persistWorkflowDraft(localStorage,draft.current.graph);}catch{/* The visible save/storage status remains honest. */}};window.addEventListener('pagehide',flush);return()=>{flush();window.removeEventListener('pagehide',flush);};},[]);
  const [busy, setBusy] = useState(false);
  const [command, setCommand] = useState<ResearchWorkspaceCommand | null>(null);
  const [selectedNode, setSelectedNode] = useState<string>();
  const [memoryCitation, setMemoryCitation] = useState<ResearchCitation | null>(null);
  /** Research as of a date (owner, 7 Dec 2026): chosen in the Sources picker; the app's own searches stop at that day. */
  const [asOf, setAsOf] = useState<string>();
  const sequence = useRef(0);
  const openWindow = useAppStore(state => state.openWindow);
  const handed = useMemo(() => intelHandoff(incoming), [incoming]);
  // Pictures sent with a handoff (Lens) are attached before the draft is filled in; nothing starts by itself.
  const [prefill, setPrefill] = useState(() => launchHasPictures(launchData) ? null : handed);
  useEffect(() => {
    if (intelGraphLaunch(incoming)) return;
    const pictures = parseHandedPictures(launchData && typeof launchData === 'object' && 'pictures' in launchData ? launchData.pictures : undefined);
    if (!pictures.length || !handed) { setPrefill(handed); return; }
    const owner = new AbortController();
    void Promise.allSettled(pictures.map(picture => fetchHandedPicture(picture, owner.signal))).then(results => {
      if (owner.signal.aborted) return;
      const files = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      setPrefill({ ...handed, ...(files.length ? { files } : {}) });
    });
    return () => owner.abort();
  }, [incoming, launchData, handed]);
  // A handoff is used once. Reopening Intel Search must not attach it again.
  useEffect(() => { if (prefill) clearIntelPendingContext(); }, [prefill]);
  // A sender's date (a thesis view) starts the research as of that day; the operator can remove it in Sources.
  useEffect(() => { if (prefill?.asOf) setAsOf(prefill.asOf); }, [prefill]);
  const handoffSelectedIds = useMemo(() => prefill?.memorySelection ? [] : prefill?.selectedIds || [], [prefill]);
  const feed = useMemo(() => ({ surface: 'intel' as const,sceneMode:'reconstruct' as const, asOf, onAsOfChange: setAsOf, selectedIds: handoffSelectedIds, memorySelection: prefill?.memorySelection, intelWorkflow: graph, onEnableExperts() { setGraph(current => ({ ...current, nativeExperts: true })); }, expertTeam: graph.deepThink?.enabled && snapshot.engine !== 'opencode' ? { count: graph.deepThink.count || 8, onOff: () => setGraph(current => current.deepThink ? { ...current, deepThink: { ...current.deepThink, enabled: false } } : current) } : undefined, onRestoreWorkflow(value: IntelWorkflow) { const parsed = intelWorkflowSchema.safeParse(value); if (parsed.success && !edited.current) setGraph(presentStepNames(parsed.data)); }, workspaceKey: 'intel-search', context: null, sources: <div className="intel-source-scope"><h4>Available on demand</h4>{ON_DEMAND.map(({ icon: Icon, name, what }) => <div key={name} className="intel-source-row"><Icon size={18} aria-hidden="true"/><span><strong>{name}</strong><small>{what}</small></span></div>)}<button type="button" className="ge-btn ge-btn-small" onClick={() => setCommand({ sequence: ++sequence.current, action: 'plugins' })}>Plugins</button></div>, onClear() {} }), [graph,snapshot.engine,answerExpanded,handoffSelectedIds,prefill?.memorySelection,asOf]);
  const openCitation = useCallback((citation: ResearchCitation) => {
    if(citation.provider==='news'&&citation.remoteId.startsWith('sports:')){
      openWindow('database','Sports source',{sportsReceipt:{sportsCitation:citation.remoteId}});
      return;
    }
    if(citation.provider==='news'){const launch=readerCitationLaunch(citation);if(launch)openWindow('reader','Article Reader',launch);else setNotice('This source has no checked article identity. Open it from its owning feature.');}
    else if (citation.provider === 'memory') setMemoryCitation(citation);
    else setNotice('Open this source from its owning app. No arbitrary external URL was opened.');
  }, [openWindow]);
  /** The run of the steps in the open chat: live while it goes, and what it waits for. */
  const flowTurn = [...snapshot.turns].reverse().find(turn => turn.flow && turn.flow.state !== 'continued' && turn.intelWorkflow), flowNow = useMemo(() => flowTurn ? { chatId: snapshot.conversation?.id, turnId: flowTurn.id, shape: flowTurn.intelWorkflow!, run: flowTurn.flow!, live: flowTurn.state === 'running' } : null, [flowTurn, snapshot.conversation?.id]);
  // Only the last turn of a chat can go on.
  const decideFlow: FlowDecide | undefined = !busy && flowTurn && flowTurn === snapshot.turns.at(-1) ? (turnId, choice, note) => setCommand({ sequence: ++sequence.current, action: 'flow', turnId, choice, note }) : undefined;
  const openChatOf = async (id: string) => { if (busy) { setNotice('Another answer is on its way. Open this chat when it is ready.'); return; } try { const conversation = await conversationClient.read(id); setView('chat'); setCommand({ sequence: ++sequence.current, action: 'open-chat', conversation }); } catch { setNotice('This chat could not be opened. It can be in Trash.'); } };
  const sendCommand = (action: 'stop' | 'new-chat' | 'settings' | 'plugins' | 'instructions' | 'close-projects' | 'forget-chat') => setCommand({ sequence: ++sequence.current, action });
  const openCanvas = (id?: string) => { sendCommand('close-projects'); setSelectedNode(id); setView('canvas'); };
  const draftQuestion = (text: string) => { setView('chat'); setCommand({ sequence: ++sequence.current, action: 'draft', text }); };
  const saveInvestigation = async (value: IntelInvestigation) => {
    const owner = snapshot.conversation?.id; if (!owner || busy) throw new Error('Choose an idle saved investigation first.');
    const chat = await conversationClient.saveInvestigation(owner, value);
    setCommand({ sequence: ++sequence.current, action: 'metadata', conversation: chat });
  };
  const refreshInvestigation = async () => {
    const owner = snapshot.conversation?.id; if (!owner || busy) throw new Error('Choose an idle saved investigation first.');
    const chat = await conversationClient.read(owner);
    setCommand({ sequence: ++sequence.current, action: 'metadata', conversation: chat });
  };
  const chatItem = snapshot.conversation && snapshot.turns.length ? { kind: 'chat' as const, title: snapshot.conversation.title.slice(0, 500) || 'Intel search', conversationId: snapshot.conversation.id, from: 'intel-search', subtitle: `${snapshot.turns.length} ${snapshot.turns.length === 1 ? 'turn' : 'turns'}` } : null;
  useInvestigationSubject('intel-search', 'Open Intel search', chatItem);
  const evidenceShown = view === 'state' || (roomy && railOpen && (view === 'canvas' || (view === 'chat' && !snapshot.libraryOpen))), evidenceArrives = useArrives(evidenceShown);
  const showChat = () => { sendCommand('close-projects'); setView('chat'); };
  const sources = evidenceFor(snapshot).length;
  const answered = snapshot.turns.some(turn => turn.state === 'completed' && turn.answer);
  const deepThink = snapshot.engine !== 'opencode';
  const sendToReport = async() => { const turn = [...snapshot.turns].reverse().find(turn => turn.state === 'completed' && turn.answer); if(!turn){setNotice('There is no finished answer to send yet.');return;} let investigationSnapshot;try{if(snapshot.conversation?.id){setNotice('Preparing the report…');investigationSnapshot=captureInvestigationReport(await conversationClient.read(snapshot.conversation.id));setNotice('');}}catch{setNotice('Could not capture the current investigation. Refresh before creating its report.');return;} openWindow('report-studio', 'Report Studio', { title: snapshot.conversation?.title || turn.question, question: turn.question, answer: [...new Set([turn.answer, ...(turn.messages || []).filter(message => message.kind === 'assistant' && message.phase !== 'commentary').map(message => message.text)])].join('\n\n'), citations: turn.citations, source: 'Intel Search', sourceTurnId: turn.id, ...(turn.traces?.some(trace => trace.memoryObjectId) ? { memoryRecordIds: turn.traces.flatMap(trace => trace.memoryObjectId ? [trace.memoryObjectId] : []) } : {}),...(investigationSnapshot?{investigationSnapshot}:{}) }, { width: 1240, height: 780 }); };
  const saveWorkflow = () => { try { const value = acceptWorkflowDraft(localStorage,graph); setSavedGraph(value); setNotice('The workflow is saved on this device. It applies to the next question.'); } catch { setNotice('Workflow save could not be confirmed. Your current draft remains available; check storage before leaving.'); } };
  const discardWorkflow = () => { try { localStorage.removeItem(INTEL_WORKFLOW_DRAFT_KEY); setGraph(intelWorkflowSchema.parse(JSON.parse(savedGraph))); setNotice('The saved workflow is back. The changes you discarded were not run.'); } catch { setNotice('Draft could not be discarded. Current changes remain in view.'); } };
  const closeChats = () => { showChats(false); frame.current?.querySelector<HTMLElement>('.intel-chats-button')?.focus(); };
  const over = chatsOpen && !roomy;
  useEffect(() => {
    if (!over) return; const win = windowOf(frame.current), key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) closeChats(); };
    win.addEventListener('keydown', key); return () => win.removeEventListener('keydown', key);
  }, [over]); // eslint-disable-line react-hooks/exhaustive-deps
  const chatChosen = (conversation: SavedResearchConversation, created?: boolean) => { setView('chat'); setCommand({ sequence: ++sequence.current, action: 'open-chat', conversation, created }); };
  // Evidence opens beside the chat or the workflow, and over them where there is no room. It never changes the view that
  // the person works in: closing it gives that view back (owner, 23 Dec 2026).
  const evidenceOpen = view === 'state' || (roomy && railOpen && (view === 'chat' || view === 'canvas')), cameFrom = useRef<'chat' | 'canvas' | 'tasks'>('chat');
  const toggleEvidence = () => {
    if (evidenceOpen) { if (view === 'state') setView(cameFrom.current); setRailOpen(false); return; }
    cameFrom.current = view;
    sendCommand('close-projects'); setAnswerExpanded(false); setChatsOver(false);
    if (!roomy) { setView('state'); return; }
    if (view === 'tasks') setView('chat');
    setRailOpen(true);
  };
  const newChat = () => { setBegun(value => value + 1); setView('chat'); setChatsOver(false); sendCommand('new-chat'); };
  const place = (id: typeof view, label: string, open: () => void) => <button type="button" className="ge-tab" aria-current={view === id || (id === 'chat' && view === 'state') ? 'page' : undefined} onClick={open}>{label}</button>;
  // A name is never cut: one that is too long for the bar stands in the list of chats and over its answer.
  const name = snapshot.conversation?.title.trim() || '';
  const closeSearch = () => { setSearching(false); frame.current?.querySelector<HTMLElement>('.intel-search-button')?.focus(); };
  useEffect(() => {
    const win = windowOf(frame.current), key = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearching(true); } };
    win.addEventListener('keydown', key); return () => win.removeEventListener('keydown', key);
  }, []);
  return <div ref={frame} className="liquid-app-scope intel-search-foundation" data-feature-id="intel-search" data-module-state="foundation" data-runtime-authority="host-research-gateway" data-answer-expanded={answerExpanded&&view==='chat'} data-view={view}>
    <LightArt className="intel-art" x={0.9} y={0.06} strength={snapshot.turns.length || (returns && snapshot === EMPTY_SNAPSHOT) ? 0.35 : 0.85} />
    <header className="intel-search-toolbar ge-side-surface" data-searching={searching || undefined}>
      <div className="intel-bar-side">
        <button type="button" className="intel-bar-icon intel-chats-button" aria-label="Chats" title={chatsOpen ? 'Hide the chats' : 'Show the chats'} aria-expanded={chatsOpen} aria-controls={chatsOpen ? 'intel-chats' : undefined} onClick={() => showChats(!chatsOpen)}><PanelLeft size={19} strokeWidth={1.5} /></button>
        <button type="button" className="intel-bar-icon" aria-label="New chat" title="New chat" disabled={busy} onClick={newChat}><SquarePen size={18} strokeWidth={1.5} /></button>
        {name && name.length <= 80 && <h2 className="intel-bar-name" data-long={name.length > 34 || undefined}>{name}</h2>}
      </div>
      {searching
        ? <IntelContextSearch graph={graph} snapshot={snapshot} onCanvas={openCanvas} onOpenCitation={openCitation} onDraft={draftQuestion} onClose={closeSearch} />
        : <nav className="ge-tabs intel-places" aria-label="Intel workspace">
          {place('chat', 'Chat', showChat)}
          {place('tasks', 'Tasks', () => { sendCommand('close-projects'); setView('tasks'); })}
          {place('canvas', 'Workflow', () => openCanvas())}
        </nav>}
      <div className="intel-bar-side" data-end>
      <button type="button" className="intel-bar-icon intel-search-button" aria-label={searching ? 'Close search' : 'Search'} title={searching ? 'Close search' : `Search (${isMacPlatform() ? '⌘K' : 'Ctrl+K'})`} aria-expanded={searching} onClick={() => setSearching(value => !value)}>{searching ? <X size={19} strokeWidth={1.5} /> : <Search size={19} strokeWidth={1.5} />}</button>
      <IntelMoreMenu busy={busy}
        deepThink={deepThink ? { on: Boolean(graph.deepThink?.enabled), experts: graph.deepThink?.count || 8, change: on => setGraph(current => ({ ...current, deepThink: { ...DEFAULT_EXPERT_TEAM, ...current.deepThink, enabled: on } })) } : undefined}
        pictures={{ on: snapshot.mediaMode === 'rich', change: on => setCommand({ sequence: ++sequence.current, action: 'media', mode: on ? 'rich' : 'standard' }) }}
        plugins={snapshot.plugins} onPlugins={() => { setView('chat'); sendCommand('plugins'); }} onInstructions={() => { setView('chat'); sendCommand('instructions'); }} onSources={() => { setView('chat'); sendCommand('settings'); }}
        onReport={!busy && answered ? () => void sendToReport() : undefined}
        item={chatItem} onAdded={name => setNotice(`This chat is in ${name}.`)}
        workflowChanged={workflowChanged} onSaveWorkflow={saveWorkflow} onDiscardWorkflow={discardWorkflow} />
      <button type="button" className="ge-tab intel-evidence-button" aria-label={sources ? `Evidence, ${sources} ${sources === 1 ? 'source' : 'sources'}` : 'Evidence'} aria-expanded={evidenceOpen} onClick={toggleEvidence}>Evidence{sources > 0 && <em>{sources}</em>}<PanelRight size={18} strokeWidth={1.5} aria-hidden="true" /></button>
      </div>
    </header>
    {graphLaunch?.ticket && <Suspense fallback={<div className="intel-workspace-notice" role="status">Checking Neural Map selection…</div>}>
      <IntelGraphContext key={graphLaunch.ticket} ticket={graphLaunch.ticket}/>
    </Suspense>}
    {(promptDraftCount>0||promptDraftError)&&<div className="intel-workspace-notice" role={promptDraftError?'alert':'status'}><span>{promptDraftError||(promptDraftCount===1?'You changed the instructions of a step and do not use them yet.':`You changed the instructions of ${promptDraftCount} steps and do not use them yet.`)}</span><button type="button" onClick={()=>setView('canvas')}>Show</button>{promptDraftError&&<button type="button" onClick={()=>useFullPromptDraftStore.getState().flush()}>Try again</button>}</div>}
    {prefill?.universalHandoff?.items?.length ? <div className="intel-workspace-notice" role="status"><span title={`Sensitivity: ${prefill.universalHandoff.policyFloor?.sensitivity||'internal'}. Model reading: ${prefill.universalHandoff.policyFloor?.modelProcessing||'local_only'}.`}>{prefill.universalHandoff.items.length} {prefill.universalHandoff.items.length===1?'record is':'records are'} attached to your next question.</span></div> : null}
    {/* On Workflow the foot of the steps already says what the recovery notice says. */}
    {notice && !(notice === RECOVERED_NOTICE && workflowChanged && view === 'canvas') && <div className="intel-workspace-notice" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Dismiss workspace notice">×</button></div>}
    {snapshot.pendingRequests > 0 && view !== 'chat' && <div className="intel-pending-banner" role="status"><ShieldCheck size={16}/><span>{snapshot.pendingRequests} {snapshot.pendingRequests === 1 ? 'request needs' : 'requests need'} your response. The agent is waiting.</span><button type="button" onClick={showChat}>Review in Chat</button></div>}
    <div className="intel-workspace-layout" data-chats={chatsOpen || undefined}>
      {chatsOpen && !roomy && <div className="intel-chats-shade" aria-hidden="true" onClick={closeChats} />}
      {chatsOpen && <div className="intel-chats-slot" data-arrives={chatsArrive} data-beside={roomy || undefined}><IntelChats current={snapshot.conversation} changed={`${snapshot.conversation?.id || ''}:${snapshot.conversation?.title || ''}:${busy}`} busy={busy} beside={roomy} begun={begun} onOpen={chatChosen}
        onDetails={conversation => setCommand({ sequence: ++sequence.current, action: 'chat-details', conversation })} onGone={() => sendCommand('forget-chat')} onClose={closeChats} /></div>}
      <div className="intel-search-stage">
        {/* Subviews hide the conversation, but its mounted run remains owned until Stop or workspace closure. */}
        <div className="intel-search-chat" data-visible={view === 'chat'}>
          <ResearchPanel initialConversationId={launchData && typeof launchData === 'object' && 'conversationId' in launchData && typeof launchData.conversationId === 'string' ? launchData.conversationId : undefined} visualPlacement={answerExpanded?'document':'inline'} expanded={answerExpanded} onToggleExpanded={()=>setAnswerExpanded(value=>!value)} active feed={feed} prefill={prefill} workspaceLayout onChats={() => showChats(true)} workspaceCommand={command} onWorkspaceSnapshot={setSnapshot} onRunningChange={setBusy} onClose={() => openCanvas()} onManageGrants={() => openWindow('external-apps', 'EXTERNAL APPS')} onOpenCitation={openCitation} />
        </div>
        {view === 'canvas' && <Suspense fallback={<div className="intel-view-loading"><LoadingSkeleton label="Loading workflow editor" shape="rows" className="max-w-[640px]" /></div>}><WorkflowEditor changed={workflowChanged} saved={savedWorkflow} onAsk={showChat} onSave={saveWorkflow} onDiscard={discardWorkflow} deepThink={deepThink} graph={graph} onChange={changeGraph} onSelect={setSelectedNode} run={flowNow} onDecide={decideFlow} onStop={() => sendCommand('stop')} onOpenChat={chatId => { if (!chatId || chatId === snapshot.conversation?.id) showChat(); else void openChatOf(chatId); }} busy={busy} selectedNodeId={selectedNode} activity={snapshot.turns.at(-1) ? { traces: snapshot.turns.at(-1)!.traces, phase: snapshot.turns.at(-1)!.state === 'running' ? snapshot.turns.at(-1)!.progress?.phase : undefined } : undefined} /></Suspense>}
        {tasksOpened && <ResearchAutomationPage shown={view === 'tasks'} />}
      </div>
      <div className="intel-state-slot" data-visible={evidenceShown} data-arrives={evidenceArrives} data-expanded={view === 'state'}><IntelInvestigationPanel snapshot={snapshot} graph={graph} tab={stateTab} onTab={setStateTab} onOpenCitation={openCitation} onCanvas={() => openCanvas()} onSave={saveInvestigation} onRefresh={refreshInvestigation} onDraft={draftQuestion} expanded={view === 'state'} onExpand={roomy ? on => { setView(on ? 'state' : 'chat'); setRailOpen(true); } : undefined} onClose={toggleEvidence} /></div>
    </div>
    {memoryCitation && <IntelMemoryCitation key={memoryCitation.remoteId} citation={memoryCitation} onClose={() => setMemoryCitation(null)} />}
  </div>;
}
