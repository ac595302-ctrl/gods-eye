import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Loader2, Play, RadioTower, Search, Send, Square, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useBlackboardStore } from '../../store/useBlackboardStore';
import { continueRun, describeStatus, openFlowResult, openFlowWith, runFlow, stopRun, useFlowRun, useFlows, useRunningFlows, type FlowListItem } from '../../features/automation/runtime/flowClient';
import { appSearchResultToContextPacket, searchAppWideData, type AppSearchResult } from '../../application/adapters/search/appWideSearch';
import { writeIntelPendingContext } from '../../features/intel-search/runtime/execution/intelPendingContext';

/** One saved workflow or automation: run it, stop it, open what it made. The same runner as Tactical Tools does the work,
 * so the run goes on when this panel closes (22 Dec 2026). */
function SavedFlow({ flow }: { flow: FlowListItem }) {
  const working = useRunningFlows().find(run => run.flowId === flow.id), [started, setStarted] = useState<string | null>(null), [problem, setProblem] = useState('');
  const run = useFlowRun(working?.id ?? started), step = run?.steps.find(item => item.state === 'working'), waiting = flow.waiting[0], last = run && run.state !== 'working' ? { sentence: run.result?.sentence || run.problem?.message || '', open: run.result?.open } : flow.lastRun;
  const act = (work: () => Promise<unknown>) => { setProblem(''); void work().catch(error => setProblem(error instanceof Error ? error.message : 'This did not work. Try again.')); };
  return (
    <div className="ge-card p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="break-words text-xs font-semibold text-(--ge-ink)">{flow.name}</div>
          <div className="mt-1 text-[11px] leading-relaxed text-(--ge-ink-3)">{describeStatus(flow)}</div>
        </div>
        <div className="flex shrink-0 flex-col gap-1.5">
          {working
            ? <button type="button" onClick={() => act(() => stopRun(working.id))} className="ge-btn ge-btn-small" aria-label={`Stop ${flow.name}`}><Square className="h-3.5 w-3.5" /> Stop</button>
            : flow.steps.length > 0 && <button type="button" onClick={() => act(async () => setStarted(await runFlow(flow)))} className="ge-btn ge-btn-small" aria-label={`Run ${flow.name} now`}><Play className="h-3.5 w-3.5" /> Run now</button>}
          <button type="button" onClick={() => openFlowWith({ flow })} className="ge-btn ge-btn-small" aria-label={`Open ${flow.name}`}><ArrowUpRight className="h-3.5 w-3.5" /> Open</button>
        </div>
      </div>
      <div role="status" className="mt-2 text-[11px] leading-relaxed text-(--ge-ink-2) empty:mt-0">
        {working ? <span className="flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-(--ge-accent)" />{step?.sentence || 'It works.'}</span> : problem || last?.sentence || ''}
      </div>
      {!working && !problem && (waiting || last?.open) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {waiting && <button type="button" onClick={() => act(() => continueRun(waiting.id))} className="ge-btn ge-btn-small">Ready for you: go on</button>}
          {last?.open && <button type="button" onClick={() => openFlowResult(last.open!)} className="ge-btn ge-btn-small">{last.open.label}</button>}
        </div>
      )}
    </div>
  );
}

interface SidebarAutomationMenuProps {
  embedded?: boolean;
  isOpen: boolean;
  onClose: () => void;
  isSidebarCollapsed: boolean;
}

export default function SidebarAutomationMenu({ isOpen, onClose, isSidebarCollapsed, embedded=false }: SidebarAutomationMenuProps) {
  const { flows, state, problem, retry } = useFlows();
  const addAppData = useAppStore((state) => state.addAppData);
  const openWindow = useAppStore((state) => state.openWindow);
  const addBlackboardEntry = useBlackboardStore((state) => state.addEntry);
  const [quickSearchQuery, setQuickSearchQuery] = useState('');

  // Canonical Unified Memory search (debounced, cancellable; stale responses discarded).
  const [quickSearchResults, setQuickSearchResults] = useState<AppSearchResult[]>([]);
  const [quickSearchState, setQuickSearchState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  useEffect(() => {
    const query = quickSearchQuery.trim();
    setQuickSearchResults([]);
    if (!query) { setQuickSearchState('idle'); return; }
    const owner = new AbortController();
    setQuickSearchState('loading');
    const timer = window.setTimeout(() => {
      searchAppWideData(query, 6, { signal: owner.signal, modelUse: 'cloud' })
        .then((results) => { if (!owner.signal.aborted) { setQuickSearchResults(results); setQuickSearchState('ready'); } })
        .catch(() => { if (!owner.signal.aborted) setQuickSearchState('error'); });
    }, 220);
    return () => { window.clearTimeout(timer); owner.abort(); };
  }, [quickSearchQuery]);

  const openSearchResult = (result: AppSearchResult) => {
    if (result.targetApp === 'reader') {
      openWindow('reader', 'SECURE READER PROTOCOL', result.data, { width: 1000, height: 700 });
      return;
    }
    if (result.targetApp === 'files' && result.data?.objectId) {
      openWindow('files', 'Unified Files', { objectId: result.data.objectId });
      return;
    }
    openWindow(result.targetApp || 'files', (result.targetApp || 'files').toUpperCase(), result.data);
  };

  const sendSearchResultToIntel = (result: AppSearchResult) => {
    writeIntelPendingContext({
      scope: 'feature',
      source: 'Sidebar Quick Search',
      title: result.title,
      prompt: appSearchResultToContextPacket(result, 'SIDEBAR QUICK SEARCH PACKET'),
      createdAt: Date.now(),
    });
    openWindow('intel-search', 'Intel Search', { scope: 'feature', source: 'Sidebar Quick Search' }, { width: 1220, height: 760 });
  };

  const pinSearchResult = (result: AppSearchResult) => {
    addBlackboardEntry({
      source: 'sidebar-quick-search',
      type: result.type,
      data: result,
    });
    // Canonical results are already Memory records; pinning keeps a reference only.
    if (result.data?.objectId) return;
    addAppData('files', {
      type: 'sidebar-search-packet',
      content: {
        name: `${result.title} - App Search Packet`,
        type: 'application/json',
        kind: 'app-search-packet',
        data: result,
        sourceApp: 'Sidebar Quick Search',
      },
    });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={embedded?false:{ opacity: 0, x: -12, scale: 0.97 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={{ opacity: 0, x: -10, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 430, damping: 34, mass: 0.55 }}
          style={embedded?undefined:{
            transformOrigin: 'left bottom',
            background: 'linear-gradient(150deg, rgba(8, 28, 48, 0.98), rgba(3, 9, 20, 0.99))',
            width: isSidebarCollapsed ? 'min(380px, calc(100vw - 7rem))' : 'min(380px, calc(100vw - 16rem))',
          }}
          className={embedded?"sidebar-workflows-embedded":"liquid-app-scope absolute bottom-4 left-[calc(100%+0.75rem)] z-[95] flex max-h-[min(560px,calc(100vh-2rem))] flex-col overflow-hidden rounded-2xl border border-(--ge-sidebar-control-border) shadow-(--ge-menu-depth)"}
        >
          <div className="sidebar-workflows-heading flex shrink-0 items-start justify-between gap-3 border-b border-(--ge-hair) [background:var(--ge-inset)] p-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-(--ge-accent)">
                <RadioTower className="h-4 w-4" />
                Saved workflows
              </div>
              <p className="mt-1 text-[11px] text-(--ge-ink-3)">Workflows and automations, ready to run</p>
            </div>
            <button type="button" aria-label="Close" onClick={onClose} className="rounded-xl p-2 text-(--ge-ink-3) transition-colors hover:bg-white/[0.06] hover:text-(--ge-accent)">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="shrink-0 border-b border-(--ge-hair) p-3">
            <div className="ge-card flex items-center gap-2 px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-(--ge-accent)" />
              <input
                value={quickSearchQuery}
                onChange={(event) => setQuickSearchQuery(event.target.value)}
                placeholder="Search Unified Memory records" aria-label="Search Unified Memory records"
                className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3)"
              />
            </div>
            {quickSearchQuery.trim() ? (
              <div className="mt-2 max-h-56 space-y-2 overflow-y-auto pr-1 custom-scrollbar">
                {quickSearchResults.map((result) => (
                  <div key={result.id} className="ge-card p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="break-words text-[11px] font-semibold text-(--ge-ink)">{result.title}</div>
                        <div className="mt-1 break-words text-[11px] text-(--ge-ink-3)">{result.source} / {result.type}</div>
                        <p className="mt-1 text-[11px] leading-relaxed text-(--ge-ink-3)">{result.summary}</p>
                      </div>
                      <div className="flex shrink-0 flex-col gap-1">
                        <button onClick={() => openSearchResult(result)} className="ge-btn ge-btn-small">Open</button>
                        <button onClick={() => sendSearchResultToIntel(result)} className="ge-btn ge-btn-small">
                          <Send className="inline h-3 w-3" /> Intel
                        </button>
                        <button onClick={() => pinSearchResult(result)} className="ge-btn ge-btn-small">Pin</button>
                      </div>
                    </div>
                  </div>
                ))}
                {!quickSearchResults.length && (
                  <div role="status" className="rounded-2xl border border-dashed border-(--ge-hair) p-3 text-center text-[11px] text-(--ge-ink-3)">
                    {quickSearchState === 'loading' ? 'Searching Unified Memory…' : quickSearchState === 'error' ? 'Unified Memory search is unavailable' : 'No Unified Memory records matched'}
                  </div>
                )}
              </div>
            ) : null}
          </div>

          <div className="custom-scrollbar flex-1 overflow-y-auto p-3">
            <div className="space-y-2" aria-label="Saved workflows and automations">
              {flows.map((flow) => <SavedFlow key={flow.id} flow={flow} />)}
              {!flows.length && (
                <div role="status" className="rounded-[22px] border border-dashed border-(--ge-hair) p-5 text-center text-xs leading-relaxed text-(--ge-ink-3)">
                  {state === 'loading' ? 'Reading your workflows.' : state === 'error' ? problem : 'Nothing saved yet. Make a workflow in Tactical Tools; it then stands here, ready to run.'}
                  {state === 'error' ? <div className="mt-2"><button type="button" onClick={retry} className="ge-btn ge-btn-small">Try again</button></div>
                    : state === 'ready' ? <div className="mt-2"><button type="button" onClick={() => openWindow('tools', 'Tactical Tools', { toolsView: 'pipeline' }, { width: 1180, height: 780 })} className="ge-btn ge-btn-small">Open Tactical Tools</button></div> : null}
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
