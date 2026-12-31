import {DeskCitation} from '../../ask-ai/ui/research/DeskCitation';
import {isDeskCitation} from '../../ask-ai/ui/research/deskCitationFrame';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import {
  Suspense,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  type ComponentProps,
} from "react";
import { lazy } from "../../../platform/lazyView";
import { useOwnerWindow } from "../../../platform/windows/ownerWindow";
import { isSeenMedia, listenForMemoryChanges } from "../../unified-memory/runtime/worldMemoryInvalidation";
import ResearchPanel from "../../ask-ai/ui/research/ResearchPanel";
import {Network} from 'lucide-react';
import {detailsMenu} from '../../../shared/ui/closeOnOutside';
import type { ResearchWorkspaceSnapshot } from '../../ask-ai/ui/research/ResearchPanel';
import NeuralWorkbench from './NeuralWorkbench';
import type {NeuralCluster} from './neuralGraphTypes';
import {clusterResearchContext} from '../runtime/clusterResearchContext';
import type LegacyAnalysisPanel from "./legacy-reports/AnalysisPanel";
import type { ResearchCitation } from "../../../shared/externalResearch";
import type { NeuralResearchScope } from "../../../shared/neuralResearch";
import "../../ask-ai/ui/research/research.css";
import "../../ask-ai/ui/research/agentActivity.css";
import "./neuralResearch.css";

const Legacy = lazy(
  () => import("./legacy-reports/AnalysisPanel"),
);
type Props = ComponentProps<typeof LegacyAnalysisPanel> & {
  provenance?: import("../../../shared/memoryProvenance").MemoryProvenanceFilter;
  sourceIds?: string[];
  policyFingerprint?: string;
  viewSnapshot?:NeuralResearchScope['viewSnapshot'];
  objectIds?:string[];
  clusters?:NeuralCluster[];
  focusedClusterId?:string|null;
  storyLeadId?:string;
  buildSceneSummary?:string;
  onMemoryCitation?(id: string): void;
  onMemoryMap?(id:string,label:string):void;
  onExpandedChange?(expanded: boolean): void;
  onLegacyReportsModeChange?(active:boolean):void;
};
export default function NeuralAnalysisPane({
  sourceIds,
  policyFingerprint,
  provenance,
  viewSnapshot,
  objectIds,
  clusters=[],
  focusedClusterId,
  storyLeadId,
  buildSceneSummary,
  onMemoryCitation,
  onMemoryMap,
  onExpandedChange,
  onLegacyReportsModeChange,
  ...legacy
}: Props) {
  const [mode, setMode] = useState<"research" | "reports">("research");
  const [prefill, setPrefill] = useState<{ sequence: number; label: string; question: string; text: string } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<ResearchWorkspaceSnapshot | null>(null);
  const conversationOpen = expanded;
  useEffect(() => { onExpandedChange?.(expanded && mode === 'research'); }, [expanded, mode, onExpandedChange]);
  useEffect(() => () => onExpandedChange?.(false), [onExpandedChange]);
  useEffect(()=>{onLegacyReportsModeChange?.(legacy.isOpen&&mode==='reports');return()=>onLegacyReportsModeChange?.(false);},[legacy.isOpen,mode,onLegacyReportsModeChange]);
  const owner = useOwnerWindow();
  const [hiddenFocus, setHiddenFocus] = useState<string | null>(null);
  const [record, setRecord] = useState<{
    description?: string;
    reviewStatus?: string;
    epistemicClass?: string;
    neighbors: number;
    revision: number;
    signal: AbortSignal;
  } | null>(null);
  const [readError, setReadError] = useState("");
  const selectedId = legacy.selectedNode?(legacy.selectedNode.metadata?.canonicalObjectId||legacy.selectedNode.id):undefined;
  const scope: NeuralResearchScope = {
    sourceIds,
    provenance,
    viewSnapshot,
    objectIds: focusedClusterId ? (clusters.find(cluster=>cluster.id===focusedClusterId)?.nodeIds || []).filter(id=>!objectIds||objectIds.includes(id)).slice(0,200) : objectIds,
    ...clusterResearchContext(clusters,focusedClusterId),
    ...(focusedClusterId&&storyLeadId?{storyFocus:{clusterId:focusedClusterId,leadObjectId:storyLeadId,isolated:true}}:{}),
    selectedIds:
      typeof selectedId === "string" && selectedId !== hiddenFocus
        ? [selectedId]
        : focusedClusterId&&storyLeadId&&storyLeadId!==hiddenFocus?[storyLeadId]:[],
  };
  const sourceKey = JSON.stringify({sourceIds,provenance,objectIds:scope.objectIds});
  // A click authorizes one read in this view. Never replay it in another
  // workspace or under a replacement policy, even if the record ID is unchanged.
  const access = useMemo(() => ({ owner, workspace: legacy.workspaceId, sourceKey, revision: legacy.graphRevision, policyFingerprint }),
    [owner, legacy.workspaceId, sourceKey, legacy.graphRevision, policyFingerprint]);
  const [opened, setCitation] = useState<{ value: ResearchCitation; access: typeof access } | null>(null);
  const citation = legacy.isOpen && mode === 'research' && opened?.access === access ? opened.value : null;
  const openCitation = useCallback((value: ResearchCitation) => {
    if (value.provider === 'memory') { setCitation({ value, access }); }
    else if (value.url && /^https:\/\//i.test(value.url)) window.open(value.url, '_blank', 'noopener,noreferrer');
  }, [access]);
  const latestTurn=snapshot?.turns.at(-1);
  const prepareQuestion=useCallback((question:string)=>setPrefill({sequence:Date.now(),label:'Map research',question,text:''}),[]);
  const context = useMemo(() => <NeuralWorkbench view={latestTurn?.view} citations={latestTurn?.citations} onOpenCitation={openCitation} onFocus={onMemoryCitation} onAsk={prepareQuestion} entitiesOverride={legacy.entitiesOverride} connectionsOverride={legacy.connectionsOverride} selectedNode={legacy.selectedNode} revision={legacy.graphRevision}/>, [latestTurn?.view,latestTurn?.citations,openCitation,onMemoryCitation,prepareQuestion,legacy.entitiesOverride, legacy.connectionsOverride, legacy.selectedNode, legacy.graphRevision]);
  useLayoutEffect(() => {
    setRecord(null);
    setReadError("");
    if (!citation) {
      setCitation(null);
      return;
    }
    if (isDeskCitation(citation)) return;
    const controller = new AbortController();
    const release = listenForMemoryChanges();
    const targets = new Set([window, owner]);
    const invalidate = (event: Event) => {
      // A linked source can change eligibility even when its ID differs.
      if (isSeenMedia(event)) return;
      controller.abort();
      setRecord(null);
      setCitation(null);
    };
    for (const target of targets) target.addEventListener('world-memory:invalidated', invalidate);
    const timeout = owner.setTimeout(() => {
      controller.abort();
      setReadError(
        "Memory read timed out. Close and reopen this source to retry.",
      );
    }, 10000);
    fetch("/api/connectors/research/neural/read", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: citation.remoteId, scope: { sourceIds,provenance,objectIds:scope.objectIds } }),
    })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Memory record is unavailable in this scope.");
        const data = await response.json();
        if(controller.signal.aborted)return;
        if(data?.deskExcerpt || data?.object?.id!==citation.remoteId || !Array.isArray(data.peers))throw Error('Invalid Memory response');
        onMemoryCitation?.(citation.remoteId);
        setRecord({
            description: data.object.description,
            reviewStatus: data.object.reviewStatus,
            epistemicClass: data.object.epistemicClass,
            neighbors: Math.max(0,data.peers.length - 1),
            revision: data.graphRevision,
            signal: controller.signal,
          });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setReadError("Could not read this memory record.");
      })
      .finally(() => owner.clearTimeout(timeout));
    return () => {
      controller.abort();
      owner.clearTimeout(timeout);
      for (const target of targets) target.removeEventListener('world-memory:invalidated', invalidate);
      release();
    };
  }, [citation, owner, sourceKey]);
  return (
    <aside
      className="neural-research-pane"
      data-expanded={expanded}
      aria-label="Neural analysis"
    >
      <nav className="neural-research-modes neural-research-compact" aria-label="Research outputs">
        {mode === 'reports' ? <button onClick={() => setMode('research')}>← Research</button> : <details onToggle={detailsMenu}><summary>Explore</summary><div>{['Timeline', 'Entities', 'Connections'].map(label => <button key={label} onClick={event => { setPrefill({ sequence: Date.now(), label: `${label} research`, text: '', question: `Research ${label.toLowerCase()} in this view. Retrieve relevant canonical evidence, distinguish observation from inference and cite sources. Do not invent events or connections.` }); event.currentTarget.closest('details')?.removeAttribute('open'); }}>{label}</button>)}</div></details>}
        <button className="neural-saved-reports" onClick={() => setMode(mode === 'reports' ? 'research' : 'reports')}>{mode === 'reports' ? 'Saved reports open' : 'Saved reports'}</button>
      </nav>
      {mode === "reports" && (
        <Suspense fallback={<LoadingSkeleton label="Loading reports" count={3} height={56} />}>
          <Legacy {...legacy} />
        </Suspense>
      )}
      <div className={'neural-research-workbench' + (expanded && mode === 'research' ? ' ask-document-workspace' : '')} data-chat-open={conversationOpen}>
        <ResearchPanel
          key={legacy.workspaceId}
          active={legacy.isOpen && mode === 'research'}
          cohesiveAnswer={expanded}
          documentFallback={expanded ? context : undefined}
          prefill={prefill}
          onWorkspaceSnapshot={setSnapshot}
          visualPlacement={expanded ? 'document' : 'inline'}
          onClose={legacy.onToggle}
          onManageGrants={() => {}}
          expanded={expanded}
          onToggleExpanded={() => setExpanded((value) => !value)}
          onPanelAction={(change) =>
            change.mode === "close"
              ? legacy.onToggle()
              : setExpanded(change.mode === "expand")
          }
          onOpenCitation={openCitation}
          feed={{
            surface: "neural",
            sceneMode: expanded ? 'reconstruct' : undefined,
            workspaceKey: legacy.workspaceId,
            neuralScope: scope,
            selectedIds: [],
            context: scope.selectedIds?.length ? (
              <span className="neural-focus-chip">
                Focus: {legacy.selectedNode?.name||'Open story'}
                <button
                  type="button"
                  aria-label="Remove focused memory context"
                  onClick={() => setHiddenFocus(String(selectedId))}
                >
                  ×
                </button>
              </span>
            ) : null,
            onClear() {
              setHiddenFocus(
                typeof selectedId === "string" ? selectedId : null,
              );
            },
            sources: (
              <div className="research-news-sources">
                <p>
                  {objectIds?'Research reads the records drawn on this map (up to 200) with their recorded relationships and evidence.':'Research searches all eligible canonical memory, independent of the displayed node limit, and reads recorded neighbors and evidence with citations.'} Each answer is kept in Unified Memory as unreviewed analysis with the records it cites, under the strictest access of those records: an answer from records only this computer may read stays that way.
                </p>
                <p>
                  {objectIds?(viewSnapshot&&viewSnapshot.nodeCount>objectIds.length?`The first ${objectIds.length} of ${viewSnapshot.nodeCount.toLocaleString()} map records · bounded record scope`:`${objectIds.length} map ${objectIds.length===1?'record':'records'} · bounded record scope`):sourceIds
                    ? `${sourceIds.length} investigation sources`
                    : "All eligible memory sources"}{" "}
                  · investigative read policy
                </p>
                <p>
                  Visual proximity is not evidence. Unreviewed claims and
                  hypotheses remain labeled.
                </p>
                {clusters.length>0&&<p>{focusedClusterId?'Cluster focus: '+clusters.find(cluster=>cluster.id===focusedClusterId)?.label+' · '+(scope.objectIds?.length||0)+' records in this turn’s bounded read scope':clusters.length+' derived clusters in the loaded view'}. Formation methods and bounded record IDs accompany the question; research must inspect canonical links to explain them.</p>}
                {buildSceneSummary&&<p data-testid="analysis-build-scene-summary">{buildSceneSummary}</p>}
              </div>
            ),
          }}
        />
      </div>
      {!legacy.isOpen || mode!=='research' ? null : citation && isDeskCitation(citation) ? (
        <DeskCitation citation={citation} neuralScope={{sourceIds,provenance,objectIds:scope.objectIds}} onClose={()=>setCitation(null)}/>
      ) : citation && (
        <div
          className="neural-memory-citation"
          role="dialog"
          aria-label="Memory citation"
        >
          <button onClick={() => setCitation(null)}>Close</button>
          <strong>{citation.title}</strong>
          <p>{citation.author}</p>
          <code>{citation.remoteId}</code>
          {record ? (
            <>
              <p>{record.description || "No description recorded."}</p>
              <small>
                {record.reviewStatus} · {record.epistemicClass} ·{" "}
                {Math.max(0, record.neighbors)} eligible neighbors · current
                revision {record.revision}
              </small>
            </>
          ) : (
            <p role="status">{readError || "Reading canonical record…"}</p>
          )}
          <p>
            If loaded, the corresponding node is selected in the map. Use
            Research to inspect recorded relations and evidence.
          </p>
          {onMemoryMap && record && <div className="neural-citation-map-action">
            <button type="button" onClick={() => {
              if (record.signal.aborted) return;
              onMemoryMap(citation.remoteId, citation.title);
              setCitation(null);
              setExpanded(false);
            }}><Network size={15}/>Open recorded neighborhood in a map</button>
            <small>One exact record and eligible recorded neighbors · up to 100 nodes. No memory writes.</small>
          </div>}
        </div>
      )}
    </aside>
  );
}
