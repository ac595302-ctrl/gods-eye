import './tacticalTools.css';
import React, { Suspense, useEffect, useRef, useState } from 'react';
import { oneOf, readPlace, useRememberedState, type Accept } from '../../../platform/rememberedPlace';
import { lazy } from '../../../platform/lazyView';
import { useHarnessStore } from '../../../store/useHarnessStore';
import { useCompactViewport } from '../../../hooks/useCompactViewport';
import { INVESTIGATE_TOOLS, type InvestigatePane } from './investigate/tools';
import { toolsOpened } from './investigate/session';
import QuickLookup from './QuickLookup';
import ToolPicture from './ToolPictures';
import { useFlowRequest } from '../../automation/runtime/flowHandover';

const Flows = lazy(() => import('../../automation/ui/Flows'));
const EvidenceTransformations = lazy(() => import('./EvidenceTransformations'));
const Investigate = lazy(() => import('./investigate/Investigate'));

const toolPaneFallback = (
  <div className="h-full w-full" aria-hidden="true" />
);

const TOOLS_TABS = ['home', 'investigate', 'transformations', 'flows'] as const;
type ToolsTab = typeof TOOLS_TABS[number];
// The workspace that the feature opens on is part of its first picture (platform/lazyView.ts).
if (typeof window !== 'undefined') void ({ investigate: Investigate, transformations: EvidenceTransformations, flows: Flows, home: undefined })[readPlace('tactical-tools:tab', oneOf(TOOLS_TABS)) || 'home']?.preload();
const isInvestigatePane: Accept<InvestigatePane> = (value): value is InvestigatePane => value === 'directory' || INVESTIGATE_TOOLS.some(tool => tool.id === value);

// One row of tabs at the top is the feature's whole navigation (owner, 18 Dec 2026: no "Tactical Tools" title, "just
// keep overview, investigate, transformations ... to save space"). The app's sidebar already names the feature.
const TOOLS_APP_NAV: Array<{ id: ToolsTab; label: string }> = [
  { id: 'home', label: 'Overview' },
  { id: 'investigate', label: 'Investigate' },
  { id: 'transformations', label: 'Transformations' },
  { id: 'flows', label: 'Workflows and automations' },
];

function ToolsNavButton({ item, active, onSelect }: { item: { id: ToolsTab; label: string }; active: boolean; onSelect: (id: ToolsTab) => void }) {
  const own = React.useRef<HTMLButtonElement>(null);
  // In a narrow window the row of tabs scrolls: the open one is always in sight, also after the row got another width.
  React.useEffect(() => {
    const row = active ? own.current?.parentElement : null;
    if (!row) return;
    const watch = new ResizeObserver(() => own.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    watch.observe(row);
    return () => watch.disconnect();
  }, [active]);
  return (
    <button ref={own} type="button" className="ge-tab" aria-current={active ? 'page' : undefined} onClick={() => onSelect(item.id)}>
      {item.label}
    </button>
  );
}

export default function Tools({ launchData }: { launchData?: unknown } = {}) {
  // Its place comes back after another feature was open (owner, 6 Dec 2026: every feature keeps its last view).
  const [activeTab, setActiveTab] = useRememberedState<ToolsTab>('tactical-tools:tab', 'home', oneOf(TOOLS_TABS));
  const [investigatePane, setInvestigatePane] = useRememberedState<InvestigatePane>('tactical-tools:investigate', 'domain', isInvestigatePane);
  // A saved finding handed over by Unified Files opens once per handoff, in its own tool (18 Dec 2026).
  const launchKey = JSON.stringify(launchData ?? null);
  useEffect(() => {
    if (!launchData || typeof launchData !== 'object' || !('finding' in launchData)) return;
    let live = true;
    // The reader and the session load with Investigate, not with the Tools home.
    void Promise.all([import('./investigate/savedFinding'), import('./investigate/session')]).then(([{ parseSavedFindingLaunch }, { openSavedFinding }]) => {
      const finding = live ? parseSavedFindingLaunch(launchData) : null;
      if (!finding) return;
      setActiveTab('investigate');
      setInvestigatePane(finding.tool);
      void openSavedFinding(finding);
    });
    return () => { live = false; };
  }, [launchKey]);
  // Another feature opens a tool with the look-up that it began there (Lens, 23 Dec 2026).
  useEffect(() => {
    const pane = launchData && typeof launchData === 'object' ? (launchData as { toolsPane?: unknown }).toolsPane : null;
    if (isInvestigatePane(pane)) { setActiveTab('investigate'); setInvestigatePane(pane); }
  }, [launchKey]);
  const [flowHome, setFlowHome] = useState(0);
  // One tab for what a person starts and what starts by itself (22 Dec 2026). A launch can still name either of the two
  // former tabs (the sidebar's automations menu, an older saved window): that kind then stands first.
  const [flowFirst, setFlowFirst] = useState<'workflow' | 'automation' | undefined>();
  useEffect(() => {
    const view = launchData && typeof launchData === 'object' ? (launchData as { toolsView?: unknown }).toolsView : null;
    const first = view === 'pipeline' || view === 'scene-creator' ? 'workflow' : view === 'automation' || view === 'automation-creator' ? 'automation' : undefined;
    // A launch that brings a workflow ("Use in a workflow", "Go on" of a message) stays with it. It went back to the first
    // question, and the draft was lost, when this tab was the last one that was open (22 Dec 2026).
    if (first) { setFlowFirst(first); if (!('flowRequest' in (launchData as object))) setFlowHome(count => count + 1); setActiveTab('flows'); }
  }, [launchKey]);
  // When the last window with this feature closes, only its last place stays in memory.
  const lastPane = useRef(investigatePane);
  lastPane.current = investigatePane;
  useEffect(() => toolsOpened(() => lastPane.current), []);
  const isCompactViewport = useCompactViewport();
  const { isFullscreen } = useHarnessStore();
  // "Use in a workflow" in another feature opens the tab that its draft belongs to; the screen then takes the draft.
  const flowRequest = useFlowRequest();
  useEffect(() => { if (flowRequest) setActiveTab('flows'); }, [flowRequest?.sequence]);
  // The free end of the tab row belongs to the open workflow; a press on the open tab goes back to its first question.
  const [flowActions, setFlowActions] = useState<HTMLElement | null>(null);
  const selectTab = (id: ToolsTab) => { if (id === activeTab && id === 'flows') setFlowHome(count => count + 1); else { setFlowHome(0); setActiveTab(id); } };
  const openTool = (pane: InvestigatePane) => { setInvestigatePane(pane); setActiveTab('investigate'); };

  return (
    <div className="tools-shell flex min-w-0 h-full flex-col font-sans text-(--ge-ink-2)" data-compact={isCompactViewport || undefined}>
      {!isFullscreen && (
        <header className="tools-top">
          <nav aria-label="Tactical Tools" className="ge-tabs">
            {TOOLS_APP_NAV.map((item) => (
              <ToolsNavButton key={item.id} item={item} active={activeTab === item.id} onSelect={selectTab} />
            ))}
          </nav>
          <div className="tools-top-actions" ref={setFlowActions} />
        </header>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex relative overflow-hidden">

        {/* VIEW: HOME */}
        {activeTab === 'home' && (
          <div className="tools-home-scroll">
            <div className="tools-home">
              <section className="tools-hero-copy" aria-label="Look something up">
                <h1>What do you want to look up?</h1>
                <QuickLookup onOpen={openTool} />
              </section>
              <ul className="tools-results" aria-label="Look-up tools">
                {INVESTIGATE_TOOLS.map(tool => (
                  <li key={tool.id}>
                    <button type="button" className="ge-card" onClick={() => openTool(tool.id)}>
                      <ToolPicture tool={tool.id} />
                      <span><strong>{tool.name}</strong><small>{tool.brief}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* VIEW: INVESTIGATE */}
        {activeTab === 'investigate' && (
          <Suspense fallback={toolPaneFallback}>
            <Investigate pane={investigatePane} onPane={setInvestigatePane} strip />
          </Suspense>
        )}

        {/* VIEW: TRANSFORMATIONS */}
        {activeTab === 'transformations' && (
          <Suspense fallback={toolPaneFallback}>
            <EvidenceTransformations />
          </Suspense>
        )}

        {/* VIEW: WORKFLOWS AND AUTOMATIONS */}
        {activeTab === 'flows' && (
          <Suspense fallback={toolPaneFallback}>
            <Flows key={flowFirst} first={flowFirst} slot={flowActions} home={flowHome} />
          </Suspense>
        )}

      </div>
    </div>
  );
}
