import {neuralCorpusFrame} from './neuralCorpusFrame';
import {useProgressiveGraph} from './useProgressiveGraph';
import {parseEditorDelivery,requireEditorObject,verifyEditorDelivery} from '../../unified-memory/runtime/editorDelivery';
import {useEditorChecks} from '../../unified-memory/ui/add-entity/useEditorChecks';
import type {EditorDelivery} from '../../../shared/entityEditing';
import {useEditorChanges} from './useEditorChanges';
import { launchEntityEditor } from '../../unified-memory/runtime/openEntityEditor';
import { isPlaceQuery } from '../../../shared/placePath';
import { notify } from '../../../platform/notifications/notify';
import WorkspaceDeleteDialog from './WorkspaceDeleteDialog';
import MapPicker from './MapPicker';
import {openRetainedNeuralTab,reconcileNeuralTabs,syncNeuralTabs,withdrawNeuralTab} from './neuralTabsMemory';
import type {NeuralTabLaunch} from '../../../shared/neuralTabLaunch';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { isNode } from '../../../platform/dom/realmSafe';
import { oneOf, useRememberedState } from '../../../platform/rememberedPlace';
import {NEURAL_WORKSPACES_STORAGE_KEY,nextInvestigationName,workspaceDisplayNames} from '../runtime/neuralWorkspaceIndex';
import {memoryOriginLabel} from '../../../shared/memoryOriginLabel';
import { WORLD_MEMORY_RELATION_ONTOLOGY, normalizeWorldMemoryRelationType } from '../../unified-memory/runtime/worldMemoryRelationOntology';
import {guardFeatureHostTransition} from '../../../platform/windowLeaveGuard';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import {type NodeBuildWorkspaceHandle,sessionBuildDrafts} from './nodeBuildDrafts';
import {onBuildMapRequest} from '../runtime/buildJobs';
import {parseNodeConstructLaunch,type NodeConstructLaunch} from '../../../shared/nodeConstructLocator';
import NeuralEnrichmentStatus from './NeuralEnrichmentStatus';
import {recordedScore} from '../runtime/connectionSupport';
import type {NeuralGraphLink} from './neuralGraphTypes';
import {createProjectionCache,markGraphSeed,prepareGraphPage,projectWorldMemoryNodes,projectWorldMemoryGraph} from '../runtime/canonicalGraphProjection';
import {TokenSign} from './TokenSign';
import {MEMORY_RECORD_TYPES,memoryRecordType,memoryGraphRecordType,memoryRecordFallbackLabel,type MemoryRecordType} from '../../../shared/memoryRecordPresentation';
/** Why a retained record matched, in words; the record type goes in the badge. */
const neuralMatchBasis=(basis:string,kind?:string)=>basis==='reported place'?'Reported place':basis==='similar meaning'?'Similar meaning':basis==='record text'?'Matched record text':kind==='evidence'?'Matched title':'Matched name or alias';
import {neuralCaptionNodeIds} from './neuralCaptionNodeIds';
import {normalizeMemoryGraphSelections,type MemoryGraphSelection} from '../../../shared/memoryGraphSelection';
import {useNativeWindowVisible} from '../../../shared/nativeVisibility';
import {useNeuralDiscovery,neuralQueryLabel} from './useNeuralDiscovery';
import {fitNameRoom,fitTopInset,readerInset,neuralArrangementFrame,neuralSearchFrame} from './neuralSearchFrame';
import {GLIDE_MS} from './neuralPlacementGlide';
import {neuralPresentationFrame} from './neuralPresentationFrame';
import {neuralOverviewFrame} from './neuralOverviewFrame';
import { applyNeuralLayout, captureNeuralLayout, rememberNeuralLayout, restoreNeuralLayout, type NeuralLayoutState, neuralLayoutReplaced } from './neuralLayoutState';
import { readNeuralNodeLimit, rememberNeuralNodeLimit, readNeuralViewState, rememberNeuralViewState, type NeuralCameraPose } from './neuralViewState';
import NeuralConnectionDetails from './NeuralConnectionDetails';
import {neuralViewSnapshot} from '../runtime/neuralViewSnapshot';
import {neuralSourceArticle} from '../runtime/neuralSourceArticle';
import NeuralNodePreview from './NeuralNodePreview';
import {useNeuralHover} from './useNeuralHover';
import {storyMembershipReason} from './neuralStoryRelevance';
import NeuralNodeDetails from './NeuralNodeDetails';
import NeuralClusterStory, { NeuralClusterHeading } from './NeuralClusterStory';
import NeuralStoryPicker from './NeuralStoryPicker';
import { storyLead } from './neuralStorySelection';
import type {NeuralCluster} from './neuralGraphTypes';
import React, { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo, Suspense} from 'react';
import { lazy } from '../../../platform/lazyView';
import { useEntityStore, Entity, Connection } from '../../../store/useEntityStore';
import { useAppStore } from '../../../store/useAppStore';
import { useNewsStore } from '../../../store/useNewsStore';
import { Library as LibraryIcon, Map as MapIcon, Globe2, Tag, CircleDashed, Shapes, Maximize2, Eraser, Eye, Boxes, Network, Search, Filter, Plus, X, Activity, Database, Trash2, AlertTriangle, Brain, Lock, Unlock, Upload, Merge, ChevronDown, GitCompareArrows, GitBranch, Route, Sparkles, MonitorUp, Download, Pencil, Check, Wrench, FileJson, ArrowLeft, RefreshCw, Workflow } from 'lucide-react';
import NeuralViewPanel,{NeuralViewToggle} from './NeuralViewPanel';
import LightArt from '../../../shared/ui/LightArt';
import NeuralHeaderMenu from './NeuralHeaderMenu';
import {prepareSavedMapLayer,mapLayerSummary,retainMapLayer,workspaceLayerId} from './sendMapLayer';
import { motion } from 'motion/react';
import { intelRuntimeClient } from '../../../application/clients/intelRuntimeClient';
import { normalizeWorldMemoryGraphPayload } from '../../unified-memory/runtime/worldMemoryEngine';
import { useDebounce } from '../../../hooks/useDebounce';
import { useNeuralSearch } from './useNeuralSearch';
import { selectNeuralInbox } from './neuralStorageSelectors';
import { neuralSearchWindow } from './neuralSearch';
import {analysisSourceProjection} from '../runtime/analysisSourceProjection';
import type { WorldMemoryEdge, WorldMemoryGraphDiagnostics, WorldMemoryNode } from '../../../types/worldMemory';

import {
  forgetNeuralGraphWorkspace,
  neuralGraphRequestKey,
  rememberNeuralGraphWorkspace,
  restoreNeuralGraphWorkspace,
  restoreNeuralGraphSnapshot,
  shouldApplyNeuralGraphSessionRestore,
} from './neuralGraphWorkspaceCache';
import { exportNeuralSetup, readNeuralSetup, retainedBundleSources } from './neuralWorkspaceSetup';
import { NEURAL_SCOPE_TAB_COPY } from './neuralScopeCopy';
import { buildNeuralModeView, deriveNeuralClusters, filterNeuralGraphVisibility, type NeuralGraphVisibilityMode } from './neuralGraphModes';
import { useHaloCommunities } from './useHaloCommunities';
import { communityName } from './neuralCommunityNames';
import { neuralNodeCaption } from './neuralNodeCaption';
import { finiteVector3, useNeuralRendererLifecycle, useObservedElementSize } from './neuralRendererLifecycle';
import { alignControlsTargetWithView, cameraLostFromGraph } from './neuralCameraLock';
import { createSelectionNavigator, sameSelectionPose } from './neuralSelectionNavigation';
import {
  isNeuralImportTextFile,
  readNeuralImportSelection,
  type NeuralImportBinary,
} from './neuralFileImport';
import {normalizeMemoryProvenance, type MemoryProvenanceFilter} from '../../../shared/memoryProvenance';
import { MEMORY_PERF_MARKS, markMemory } from '../../../utils/memoryPerfMarks';
import { DETAILED_BATCH_NODE_LIMIT } from './neuralOverviewLayout';
import type { NeuralGraphEngineHandle } from './neuralGraphEngine';
import { NEURAL_LOAD_ALL_MAX_RESTARTS, isStaleGraphCursorNotice, neuralLoadAllCap, neuralLoadAllNeedsConfirmation, neuralLoadAllStatus, takeGraphPageMembership, type GraphPageMembership, type NeuralLoadAllRun } from './neuralLoadAll';
import { fetchUploadLimits } from '../../../utils/uploadPolicy';
import './neuralControls.css';
import './neuralBar.css';
import { MemoryControl } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { UnifiedSearch } from '../../unified-memory/ui/search/UnifiedSearchLazy';
import type {LayerEditLaunch} from '../../../shared/mapLayerEditLaunch';
import { useRunningWork } from '../../../platform/sessions/runningWork';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
const NeuralGraphTransfer=lazy(()=>import('./graph-transfer/NeuralGraphTransfer'));
const LayerEditWorkspace=lazy(()=>import('./LayerEditWorkspace'));
const IdentityReviewQueue=lazy(()=>import('../../unified-memory/ui/entities/IdentityReviewQueue'));

const NodeStudio = lazy(() => import('./NodeStudio'));
// Build's bar is on the first picture of the map, which makes room for it: it comes with the map, not after it.
if (typeof window !== 'undefined') void NodeStudio.preload();
const NeuralCommunityHalos = lazy(() => import('./NeuralCommunityHalos'));
const HALOS_KEY = 'gods-eye:neural-community-halos';
const LABELS_KEY = 'gods-eye:neural-labels';
/** The node type key (Person, Organization …) can be hidden from the map; it is shown until switched off. */
const LEGEND_KEY = 'gods-eye:neural-type-legend';
const NeuralComparePanel = lazy(() => import('./NeuralComparePanel'));
const MemorySourceFilter = lazy(() => import('./MemorySourceFilter'));
const NeuralDataFlows = lazy(() => import('./NeuralDataFlows'));
const PrivateGmailEvidence = lazy(() => import('./PrivateGmailEvidence'));
const NeuralGraphCanvas = lazy(() => import('./NeuralGraphCanvas'));
const NeuralTileMap = lazy(() => import('./NeuralTileMap'));
const AnalysisPanel = lazy(() => import('./NeuralAnalysisPane'));
const CanonicalLibrary = lazy(() => import('../../unified-files/ui'));
const CONNECTION_COMMIT_INTERVAL_MS = 1500;
const EMPTY_ANALYSIS_ENTITIES: Entity[] = [];
const NO_CAPTIONS: string[] = [];
const EMPTY_ANALYSIS_CONNECTIONS: Connection[] = [];

function graphV2PageHasMore(page: {
  cursor?: string;
  counts: { hasMore?: boolean; remainingSeeds?: number | null };
}) {
  if (typeof page.counts.hasMore === 'boolean') return page.counts.hasMore;
  if (page.cursor) return true;
  return Number(page.counts.remainingSeeds || 0) > 0;
}

function graphV2MatchingSeeds(page: { counts: { totalMatchingSeeds?: number | null } }): number | null {
  const total = page.counts.totalMatchingSeeds;
  return typeof total === 'number' && Number.isFinite(total) ? total : null;
}

type NeuralScope = 'entity' | 'logistics' | 'causality' | 'appdata';
type NeuralGraphSource = 'world-memory' | 'entity-db';
type TacticalNeuralLayout = 'full' | 'map' | 'controls';

function neuralNodeSearchContext(node: any, query: string) {
  const needle = query.toLowerCase().trim();
  if (!needle) return '';
  const candidates: Array<[string, unknown]> = [
    ['name', node?.name],
    ['description', node?.entity?.description],
    ['source', node?.entity?.source],
    ['jurisdiction', node?.entity?.metadata?.jurisdiction],
    ['location', node?.entity?.metadata?.location],
    ['tags', Array.isArray(node?.entity?.metadata?.tags) ? node.entity.metadata.tags.join(', ') : ''],
  ];
  const match = candidates.find(([, value]) => String(value || '').toLowerCase().includes(needle));
  if (!match || match[0] === 'name') return '';
  return `Matched ${match[0]}: ${String(match[1]).slice(0, 140)}`;
}

type NeuralSearchSelection=MemoryGraphSelection&{key:string;label:string};
const selectionFilters=(values:NeuralSearchSelection[]):MemoryGraphSelection[]=>values.map((value):MemoryGraphSelection=>value.objectId?{objectId:value.objectId}:{query:value.query!});
function retainedSelections(raw:unknown):NeuralSearchSelection[]{
 if(!Array.isArray(raw)||raw.length>8)return [];
 try{return raw.map(value=>({ ...normalizeMemoryGraphSelections([value.objectId?{objectId:value.objectId}:{query:value.query}])![0],key:String(value.key).slice(0,300),label:String(value.label).slice(0,240)}));}catch{return [];}
}
type NeuralWorkspace = {
  nodeConstruct?:NodeConstructLaunch;
  provenance?:MemoryProvenanceFilter;
  excludedRecordIds?:string[];
  cleared?:boolean;
  selections?:NeuralSearchSelection[];
  rootObjectIds?:string[];
  autoEntityName?:boolean;
  includeNeighbours?:boolean;
  id: string;
  name: string;
  scope: NeuralScope;
  tabs: Record<NeuralScope, string>;
  graphSource: NeuralGraphSource;
  searchQuery: string;
  isIsolated: boolean;
  sourceIds: string[];
  loadedGraphQuery?: string;
  createdAt: number;
  updatedAt: number;
};

function neuralWorkspaceGraphRequestKey(workspace: Pick<NeuralWorkspace, 'searchQuery' | 'loadedGraphQuery' | 'isIsolated' | 'sourceIds' | 'rootObjectIds' | 'selections' | 'provenance'>) {
  return neuralGraphRequestKey({
    provenance:workspace.provenance,
    objectIds:workspace.rootObjectIds,
    selections:workspace.selections?.length?selectionFilters(workspace.selections):undefined,
    query: workspace.loadedGraphQuery ?? workspace.searchQuery,
    isIsolated: workspace.isIsolated,
    sourceIds: workspace.sourceIds,
    policyProfile: 'investigative',
  });
}

// Shown after a record or suggestion opens another map, so the operator can see where the map went and go back.
type WorkspaceOpenNotice = { fromId: string; fromName: string; reused: boolean };

function createNeuralWorkspace(name = 'Primary Map', isIsolated = false): NeuralWorkspace {
  const now = Date.now();
  return {
    id: `map-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    scope: 'entity',
    tabs: { entity: 'graph', logistics: 'flows', causality: 'drivers', appdata: 'browse' },
    graphSource: 'world-memory',
    searchQuery: '',
    isIsolated,
    sourceIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

function readNeuralWorkspaces(): { workspaces: NeuralWorkspace[]; activeId: string } {
  const fallback = createNeuralWorkspace();
  if (typeof window === 'undefined') return { workspaces: [fallback], activeId: fallback.id };
  try {
    const parsed = JSON.parse(window.localStorage.getItem(NEURAL_WORKSPACES_STORAGE_KEY) || '{}');
    const workspaces = Array.isArray(parsed.workspaces)
      ? parsed.workspaces.filter((workspace: any) => workspace?.id && workspace?.name).map((workspace: any, index: number) => ({
          ...createNeuralWorkspace(String(workspace.name), index > 0),
          ...workspace,
          // The first/main map is always the live app-wide view. Older builds
          // could persist it as an empty isolated workspace, making Unified
          // Memory appear broken even though thousands of sources existed.
          isIsolated: index === 0 ? false : workspace.isIsolated === true,
          scope:['entity','logistics','causality'].includes(workspace.scope)?workspace.scope:'entity',
          graphSource: 'world-memory' as const,
          rootObjectIds:Array.isArray(workspace.rootObjectIds)?Array.from(new Set(workspace.rootObjectIds.filter((id:unknown)=>typeof id==='string'&&id.trim().length>0&&id.length<=256))).slice(0,64):undefined,
          includeNeighbours:workspace.includeNeighbours!==false,
          nodeConstruct:parseNodeConstructLaunch(workspace.nodeConstruct) || undefined,
          selections:retainedSelections(workspace.selections),
          excludedRecordIds:Array.isArray(workspace.excludedRecordIds)?workspace.excludedRecordIds.filter((id:unknown)=>typeof id==='string'&&id.length<=256).slice(0,100000):[],
          sourceIds: Array.isArray(workspace.sourceIds) ? Array.from(new Set(workspace.sourceIds.map(String).filter(Boolean))).slice(0, 800) : [],
        }))
      : [];
    if (!workspaces.length) return { workspaces: [fallback], activeId: fallback.id };
    return { workspaces, activeId: workspaces.some((workspace: NeuralWorkspace) => workspace.id === parsed.activeId) ? parsed.activeId : workspaces[0].id };
  } catch {
    return { workspaces: [fallback], activeId: fallback.id };
  }
}

const NEURAL_SCOPE_TABS = NEURAL_SCOPE_TAB_COPY;

const MAX_INFERRED_LINKS = 140;
const INFERENCE_NODE_LIMIT = 120;
const INFERENCE_LINK_LIMIT = 220;
const DEFAULT_GRAPH_NODE_LIMIT = 100;
const MAX_GRAPH_NODE_LIMIT = 100_000;
const CONNECTION_WITHIN_LIMIT = 5_000;
const GRAPH_NODE_LIMIT_OPTIONS = [50, 100, 250, 500, 1_000, 1_200, 5_000, 10_000, 100_000] as const;
const GRAPH_VISIBILITY_OPTIONS: Array<{ id: NeuralGraphVisibilityMode; label: string; description: string }> = [
  { id: 'connected', label: 'Connected core', description: 'Only nodes with real relationship signals' },
  { id: 'high-signal', label: 'High signal', description: 'Hubs, repeated links, and strong evidence' },
  { id: 'entities-events', label: 'Entities & events', description: 'Hide source-document observations' },
  { id: 'evidence', label: 'Source evidence', description: 'Documents, claims, and their direct context' },
  { id: 'all', label: 'All records', description: 'Every record in Memory' },
];

function normalizeGraphEndpoint(endpoint: string | { id?: string; name?: string } | null | undefined) {
  if (endpoint == null) return '';
  if (typeof endpoint === 'string') {
    const trimmed = endpoint.trim();
    return trimmed.length <= 256 ? trimmed : trimmed.slice(0, 256);
  }
  if (typeof endpoint === 'object') {
    const id = String(endpoint.id ?? '').trim();
    const name = String(endpoint.name ?? '').trim();
    const resolved = id || name;
    return resolved.length <= 256 ? resolved : resolved.slice(0, 256);
  }
  return String(endpoint || '').trim().slice(0, 256);
}

const NEURAL_MAP_CAMERA_LOCK_KEY = 'neural-map-camera-lock-v1';
const NEURAL_MAP_CAMERA_POSE_KEY = 'neural-map-camera-pose-v1';

function readNeuralMapCameraPose() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(NEURAL_MAP_CAMERA_POSE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      pos?: { x: number; y: number; z: number };
      target?: { x: number; y: number; z: number };
    };
    if (!parsed?.pos || !parsed?.target) return null;
    return parsed;
  } catch {
    return null;
  }
}

function persistNeuralMapCameraPose(pos: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NEURAL_MAP_CAMERA_POSE_KEY, JSON.stringify({ pos, target }));
  } catch {
    // ignore quota errors
  }
}



export default function NeuralMap({ tacticalLayout = 'full', initialMemoryView = 'graph', onSessionOpened, initialWorkspaceId, editorTicket, inspectEdit, initialEntityId,initialObjectIds,initialEntityLabel,initialIncludeNeighbours=true,initialNodeLimit,enrichmentRevisionIds,nodeConstruct,memoryTab,initialBuildRefinePrompt,buildPicture,layerEdit }: { memoryTab?:NeuralTabLaunch; buildPicture?:import('../../../shared/lensLaunch').BuildPicture;layerEdit?:LayerEditLaunch;onSessionOpened?():void;initialWorkspaceId?:string;nodeConstruct?:NodeConstructLaunch; initialBuildRefinePrompt?:string; enrichmentRevisionIds?:string[];tacticalLayout?: TacticalNeuralLayout; initialMemoryView?: 'graph' | 'catalog';editorTicket?:unknown;inspectEdit?:string;initialEntityId?:string;initialObjectIds?:string[];initialEntityLabel?:string;initialIncludeNeighbours?:boolean;initialNodeLimit?:number }) {
  const ownerWindow = useOwnerWindow();
  // A World Map layer opened for editing (World Map's "Edit in Neural Map"); closing returns to this workspace's graph.
  const [layerEditOpen, setLayerEditOpen] = useState(Boolean(layerEdit));
  useEffect(() => { if (layerEdit) setLayerEditOpen(true); }, [layerEdit]);
  const entities = useEntityStore((state) => state.entities);
  const connections = useEntityStore((state) => state.connections);
  const draftEntities = useEntityStore((state) => state.draftEntities);
  const draftConnections = useEntityStore((state) => state.draftConnections);
  const isFrozen = useEntityStore((state) => state.isFrozen);
  const setFrozen = useEntityStore((state) => state.setFrozen);
  const calculateSuggestedMerges = useEntityStore((state) => state.calculateSuggestedMerges);
  const approveMerge = useEntityStore((state) => state.approveMerge);
  const commitDrafts = useEntityStore((state) => state.commitDrafts);
  const clearDrafts = useEntityStore((state) => state.clearDrafts);
  const requestedRoots=[...new Set((initialObjectIds|| (initialEntityId?[initialEntityId]:[])).filter(id=>typeof id==='string'&&id.length>0&&id.length<=180))].slice(0,60);
  const requestedRootsKey=requestedRoots.join('|');
  const [receivedEdit,confirmEdit]=useState<{ticket:EditorDelivery;workspace:string}>();
  const pendingEdit=editorTicket!==undefined&&(!inspectEdit||receivedEdit?.ticket.nonce!==inspectEdit);
  const latestEdit=useRef(inspectEdit);
  useLayoutEffect(()=>{latestEdit.current=inspectEdit;},[inspectEdit]);
  const newEntityNavigation=useRef(new Set<string>());
  const initialWorkspaceStateRef = useRef<ReturnType<typeof readNeuralWorkspaces> | null>(null);
  if (!initialWorkspaceStateRef.current) {
    const stored=readNeuralWorkspaces();
    if (initialWorkspaceId && stored.workspaces.some(workspace => workspace.id === initialWorkspaceId)) stored.activeId = initialWorkspaceId;
    if(requestedRoots.length){
      const existing=stored.workspaces.find(workspace=>workspace.id===stored.activeId&&workspace.rootObjectIds?.join('|')===requestedRootsKey&&workspace.includeNeighbours===initialIncludeNeighbours);
      if(!existing){const seeded={...createNeuralWorkspace(`${initialEntityLabel||'Entity'} map`,true),autoEntityName:true,rootObjectIds:requestedRoots,includeNeighbours:initialIncludeNeighbours};newEntityNavigation.current.add(seeded.id);stored.workspaces.push(seeded);stored.activeId=seeded.id;}
    }
    initialWorkspaceStateRef.current=stored;
  }
  const initialWorkspace = initialWorkspaceStateRef.current.workspaces.find((workspace) => workspace.id === initialWorkspaceStateRef.current?.activeId)
    || initialWorkspaceStateRef.current.workspaces[0];
  const [initialView] = useState(() => readNeuralViewState(initialWorkspace.id, neuralWorkspaceGraphRequestKey(initialWorkspace)));
  const pendingSelection = useRef(initialView.selectedNodeId);
  const restoredLayout = useRef<NeuralLayoutState | null>(null);
  const [layoutRestoreVersion, setLayoutRestoreVersion] = useState(0);
  const restoredCamera = useRef(initialView.camera);
  const fgRef = useRef<NeuralGraphEngineHandle | null>(null);
  const graphLoadGenerationRef = useRef(0);
  const sessionRestoreAllowedRef = useRef(true);
  const workspaceRestoreGenerationRef = useRef(0);
  const graphScopeEffectMountedRef = useRef(false);
  const disposeSceneObjects = useCallback(() => {
    fgRef.current?.disposeSceneObjects();
  }, []);
  const importControllerRef = useRef<AbortController | null>(null);
  const fileReadControllerRef = useRef<AbortController | null>(null);
  const fileReadGenerationRef = useRef(0);
  const [selectedNode, setCurrentNode] = useState<Entity | null>(null);
  const [presentationRestored,setPresentationRestored]=useState(!initialWorkspace.searchQuery);
  const storyOverviewCamera=useRef<NeuralCameraPose|undefined>(initialView.overviewCamera);
  const restoredStory=useRef({id:initialView.focusedClusterId,camera:initialView.storyLayoutVersion===1?initialView.camera:undefined,distance:initialView.storyDistance});
  const [focusedClusterId, setFocusedClusterId] = useState<string | null>(initialView.focusedClusterId || null);

  // Camera locking is intentionally session-only. Persisting it made the map
  // reopen with every navigation control disabled and no obvious recovery path.
  const [cameraLocked, setCameraLocked] = useState(false);
  const [workspaceOpenNotice, setWorkspaceOpenNotice] = useState<WorkspaceOpenNotice | null>(null);
  const [searchQuery, setSearchQueryState] = useState(initialWorkspace.searchQuery);
  const searchQueryRef = useRef(initialWorkspace.searchQuery);
  const setSearchQuery = useCallback((value: string) => {
    searchQueryRef.current = value;
    setSearchQueryState(value);
  }, []);
  const [multiSearch,setMultiSearch]=useState(false);
  const [personReviewQuery,setPersonReviewQuery]=useState<string|undefined>();

  const [showVisualAffinities, setShowVisualAffinities] = useState(initialView.visualAffinities || false);
  // Start with a navigable graph. A relationship-only default can legitimately
  // return zero nodes for a newly rebuilt or sparsely-linked Unified Memory;
  // in that state ForceGraph never mounts, which makes the map feel frozen.
  const [graphVisibilityMode, setGraphVisibilityMode] = useState<NeuralGraphVisibilityMode>((initialView.visibility as NeuralGraphVisibilityMode) || 'all');
  const [isNeuralSearchFocused, setIsNeuralSearchFocused] = useState(false);
  const [neuralSearchActiveIndex, setNeuralSearchActiveIndex] = useState(-1);
  const debouncedSearchQuery = useDebounce(searchQuery, 300);
  const [layoutEntities, setLayoutEntities] = useState(entities);
  const [layoutConnections, setLayoutConnections] = useState(connections);
  const layoutUpdateGenerationRef = useRef(0);
  useEffect(() => {
    const generation = ++layoutUpdateGenerationRef.current;
    const frame = window.requestAnimationFrame(() => {
      if (generation !== layoutUpdateGenerationRef.current) return;
      React.startTransition(() => {
        setLayoutEntities((current) => generation !== layoutUpdateGenerationRef.current || current === entities ? current : entities);
        setLayoutConnections((current) => generation !== layoutUpdateGenerationRef.current || current === connections ? current : connections);
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [entities, connections]);
  useEffect(() => {
    markMemory(MEMORY_PERF_MARKS.neuralLayoutReady, {
      view: 'graph',
      nodeCount: layoutEntities.length,
      linkCount: layoutConnections.length,
    });
  }, [layoutConnections, layoutEntities]);
  const [showClusters, setShowClusters] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [manualMergeEntity1, setManualMergeEntity1] = useState('');
  const [manualMergeEntity2, setManualMergeEntity2] = useState('');
  const [manualMergeLoading, setManualMergeLoading] = useState(false);
  const [manualMergeError, setManualMergeError] = useState('');
  const [showAddLinkModal, setShowAddLinkModal] = useState(false);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [transferMode,setTransferMode]=useState<'share'|'export'|null>(null);
  const [fittedLink,setFittedLink]=useState<string>();
  const [selectedConnection, setSelectedConnection] = useState<Connection | null>(null);
  const pendingSelectionPan=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const cancelSelectionPan=useCallback(()=>{clearTimeout(pendingSelectionPan.current);pendingSelectionPan.current=undefined;},[]);
  // The inspector has exactly one subject. Only a user selection or reset
  // replaces it. An edge-page refresh of the node cache must leave a link open.
  const setSelectedNode = useCallback((node:Entity|null)=>{
    cancelSelectionPan();
    setSelectedConnection(null);
    setCurrentNode(node);
  },[cancelSelectionPan]);
  const [importText, setImportText] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  useRunningWork(isImporting, { label: 'Import into Unified Memory', feature: 'neural-map',
    // The words that are left say how it ended: an import that worked empties the field, a closed one leaves no problem.
    ended: () => !importText ? { title: 'The import into Unified Memory is ready', message: importError || undefined } : importError ? { title: 'The import did not finish', message: importError, failed: true } : null });
  const [uploadedFiles, setUploadedFiles] = useState<NeuralImportBinary[]>([]);
  const [isReadingImportFiles, setIsReadingImportFiles] = useState(false);
  // Analysis history can be expensive on large workspaces. Keep it opt-in so
  // visiting Neural Map or changing routes never performs an unrelated DB read.
  const [isAnalysisOpen, setIsAnalysisOpen] = useState(false);
  const [legacyAnalysisRequested,setLegacyAnalysisRequested]=useState(false);
  const [researchWorkspaceExpanded, setResearchWorkspaceExpanded] = useState(false);
  const [neuralScope, setNeuralScope] = useState<NeuralScope>(initialWorkspace.scope);
  const [activeScopeTabs, setActiveScopeTabs] = useState<Record<NeuralScope, string>>(initialWorkspace.tabs);
  const [showScopeGuide, setShowScopeGuide] = useState(true);
  const [showAppDataBrowser, setShowAppDataBrowser] = useState(false);
  const [graphSource, setGraphSource] = useState<NeuralGraphSource>('world-memory');
  // Map, Library or Data flows comes back after another feature was open (owner, 6 Dec 2026), on the full Neural Map only;
  // a launch that brings a workspace, records, a construct or the Library view opens as it asks.
  const memoryViewPlace = tacticalLayout === 'full' && initialMemoryView === 'graph' ? 'neural-map:memory-view' : null;
  const explicitNeuralLaunch = Boolean(initialWorkspaceId || initialEntityId || initialObjectIds?.length || nodeConstruct || memoryTab || layerEdit || buildPicture || initialBuildRefinePrompt);
  const [memoryView, setMemoryView] = useRememberedState<'graph' | 'catalog' | 'flows'>(memoryViewPlace, initialMemoryView, oneOf(['graph', 'catalog', 'flows'] as const), explicitNeuralLaunch);
  const [showSourceFilter,setShowSourceFilter]=useState(false);
  const filterButtonRef=useRef<HTMLButtonElement>(null);
  const [lastGraphUpdate,setLastGraphUpdate]=useState('');
  const [sourceFilterVersion,setSourceFilterVersion]=useState(0);
  const [neuralWorkspaces, setNeuralWorkspaces] = useState<NeuralWorkspace[]>(initialWorkspaceStateRef.current.workspaces);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(initialWorkspaceStateRef.current.activeId);
  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;
  const [isRenamingWorkspace, setIsRenamingWorkspace] = useState(false);
  // The map's bottom-left line: its counts, the state of the read, and Build's source note (drawn there by Build).
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState(initialWorkspace.name);
  const [workspaceDeleteArmed, setWorkspaceDeleteArmed] = useState<string | null>(null);
  const [worldMemoryRevision, setWorldMemoryRevision] = useState<number | null>(null);
  const [worldMemoryGraph, setWorldMemoryGraph] = useState<{ nodes: WorldMemoryNode[]; edges: WorldMemoryEdge[] }>({ nodes: [], edges: [] });
  const pendingSearchFrame=useRef<{requestKey:string;generation:number;workspaceId:string}|null>(null);
  const [graphNodeLimit, setGraphNodeLimit] = useState(initialNodeLimit&&Number.isFinite(initialNodeLimit)?Math.max(1,Math.min(1200,Math.floor(initialNodeLimit))):readNeuralNodeLimit(initialWorkspace.id)??DEFAULT_GRAPH_NODE_LIMIT);
  const [hasLoadedWorldMemory, setHasLoadedWorldMemory] = useState(false);
  const [worldMemoryGraphFreshness, setWorldMemoryGraphFreshness] = useState<'fresh' | 'stale-revision' | 'unverified'>('fresh');
  const [worldMemoryGraphMeta, setWorldMemoryGraphMeta] = useState<{
    totalEligible: number | null;
    nextCursor?: string;
    hasMore: boolean;
    diagnostics?: WorldMemoryGraphDiagnostics;
    graphRevision?: number;
    queryFingerprint?: string;
    policyFingerprint?: string;
    returnedSeeds?: number;
    returnedContext?: number;
    supportingSources?: number;
    requestKey?: string;
    loadedQuery?: string;
    loadedSelections?:MemoryGraphSelection[];
    connectionsIncomplete?: boolean;
    loadedPageCount?: number;
    loadedNodeLimit?: number;
  }>({ totalEligible: null, hasMore: false });
  const [isLoadingWorldMemory, setIsLoadingWorldMemory] = useState(false);
  const [areaCount,setAreaCount]=useState<number>();
  const [limitedLinks,setLimitedLinks]=useState<number>();
  const fitFirstCorpus=useRef<string|undefined>(undefined);
  const [loadAllRun, setLoadAllRun] = useState<NeuralLoadAllRun | null>(null);
  const loadAllCountControllerRef = useRef<AbortController | null>(null);
  const loadAllRequestedCursorRef = useRef<string | undefined>(undefined);
  const [isLoadingConnections,setIsLoadingConnections]=useState(false);
  const [worldMemoryError, setWorldMemoryError] = useState('');
  // The graph load that failed, so its notice can offer Try again itself instead of naming a toolbar button
  // (owner, 26 Nov 2026: the notice said "use Load to retry" while the button read Reload).
  const [failedGraphLoad, setFailedGraphLoad] = useState<{ notice: string; options: { query?: string; append?: boolean; cursor?: string; nodeLimit?: number; selections?: NeuralSearchSelection[] } } | null>(null);
  const graphLoadControllerRef = useRef<AbortController | null>(null);
  const workspaceRevisionControllerRef = useRef<AbortController | null>(null);
  const connectionControllerRef = useRef<AbortController | null>(null);
  const completedConnectionIdsRef = useRef(new Set<string>());
  const invalidateNeuralGraphAsyncWork = useCallback((reason: string) => {
    fitFirstCorpus.current=undefined;
    connectionControllerRef.current?.abort(new DOMException(reason, 'AbortError'));
    completedConnectionIdsRef.current.clear();
    workspaceRestoreGenerationRef.current += 1;
    graphLoadGenerationRef.current += 1;
    graphLoadControllerRef.current?.abort(new DOMException(reason, 'AbortError'));
    graphLoadControllerRef.current = null;
    workspaceRevisionControllerRef.current?.abort(new DOMException(reason, 'AbortError'));
    workspaceRevisionControllerRef.current = null;
    setIsLoadingWorldMemory(false);
  }, []);
  const [importError, setImportError] = useState('');
  const { ref: containerRef, element: graphContainerElement, size: dimensions } = useObservedElementSize<HTMLDivElement>();
  const [buildClearance,setBuildClearance]=useState(0);
  const hoverPreview=useNeuralHover(graphContainerElement);
  const hoverNode=hoverPreview.preview?.entity;
  useEffect(()=>{hoverPreview.clear();},[selectedNode?.id,activeWorkspaceId,hoverPreview.clear]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isMapOnly = tacticalLayout === 'map';
  const [nodeStudioOpen,setNodeStudioOpen]=useState(true);
  const [buildSceneSummary,setBuildSceneSummary]=useState('');
  const [buildVisible,setBuildVisible]=useState(true);
  // Whole Memory, streamed by view (22 Nov): a separate view of every record placed by meaning.
  const [wholeMemory,setWholeMemory]=useState(false);
  const buildDrafts=useRef(sessionBuildDrafts),buildWorkspaceHandle=useRef<NodeBuildWorkspaceHandle|null>(null);
  useEffect(()=>guardFeatureHostTransition('neural-map',()=>buildWorkspaceHandle.current?.prepareLeave()!==false),[]);
  const constructLaunchWorkspace=useRef(activeWorkspaceId);
  const rememberConstruct=(pointer:NodeConstructLaunch|undefined)=>{if(pointer&&nodeConstruct&&pointer.recordId===nodeConstruct.recordId&&pointer.sourceId===nodeConstruct.sourceId&&pointer.namespace===nodeConstruct.namespace)onSessionOpened?.();if(constructLaunchWorkspace.current===activeWorkspaceId)constructLaunchWorkspace.current='';setNeuralWorkspaces(current=>{const next=current.map(workspace=>workspace.id===activeWorkspaceId?{...workspace,nodeConstruct:pointer?{...pointer,action:'open' as const}:undefined}:workspace);persistNeuralWorkspaces(next,activeWorkspaceIdRef.current);return next;});};
  const [buildSceneActive,setBuildSceneActive]=useState(false);
  const [buildStats,setBuildStats]=useState({nodes:0,links:0});
  const isControlsOnly = tacticalLayout === 'controls';
  const openWindow = useAppStore((state) => state.openWindow);
  const [mapLayerNotice,setMapLayerNotice]=useState(''),[mapLayerBusy,setMapLayerBusy]=useState(false);
  const neuralMapInbox = useAppStore(selectNeuralInbox);
  const activeWorkspace = useMemo(
    () => neuralWorkspaces.find((workspace) => workspace.id === activeWorkspaceId) || neuralWorkspaces[0],
    [activeWorkspaceId, neuralWorkspaces],
  );
  const activeWorkspaceSourceKey = (activeWorkspace?.sourceIds || []).join(',');
  // A map opened on chosen records (an investigation, a record's links) is not "empty" while they load or if they are gone.
  const chosenRoots = activeWorkspace?.cleared ? 0 : activeWorkspace?.rootObjectIds?.length || 0;


  useEffect(() => {
    markMemory(MEMORY_PERF_MARKS.neuralRouteMounted, {
      route: 'neural-map',
      view: initialMemoryView,
      workspaceId: initialWorkspace.id,
    });
    const frame = window.requestAnimationFrame(() => {
      markMemory(MEMORY_PERF_MARKS.neuralRouteInteractive, {
        route: 'neural-map',
        view: initialMemoryView,
        workspaceId: activeWorkspaceIdRef.current,
      });
    });
    return () => window.cancelAnimationFrame(frame);
    // A route instance has one mount/first-interactive milestone. Workspace and
    // graph generations carry their own marks below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const candidates = neuralMapInbox.filter((item) => item.type === 'graph_import_candidates');
    if (!candidates.length) return;
    const { removeAppData } = useAppStore.getState();

    // Every candidate in every packet joins the drafts awaiting review; the packet is
    // removed only after it is staged in full (F-098).
    let importedEntities = 0;
    candidates.forEach((item) => {
      const content = item.content as { entities?: unknown[]; connections?: unknown[] } | unknown[] | null;
      if (content && typeof content === 'object' && !Array.isArray(content) && Array.isArray(content.entities)) {
        const entityList = content.entities as any[];
        const connectionList = (content.connections || []) as any[];
        useEntityStore.getState().stageDrafts(entityList, connectionList);
        importedEntities += entityList.length;
      }
      removeAppData('neural-map', item.id);
    });

    if (importedEntities > 0) {
      console.info(`Neural Map drained ${candidates.length} graph import candidate packet(s) (${importedEntities} entities).`);
    }
  }, [neuralMapInbox]);

  const neuralScopes = useMemo(() => [
    { id: 'entity' as const, label: 'Entity Graph', icon: Network, description: 'People, orgs, events, documents, and relationship evidence.' },
    { id: 'logistics' as const, label: 'Logistics', icon: Route, description: 'Systems, flows, dependencies, resources, constraints, and bottlenecks.' },
    { id: 'causality' as const, label: 'Cause / Effect', icon: GitBranch, description: 'Claims, triggers, second-order effects, feedback loops, and confidence.' },
  ], []);

  const activeNeuralTab = activeScopeTabs[neuralScope];
  const activeNeuralTabConfig = NEURAL_SCOPE_TABS[neuralScope].find((tab) => tab.id === activeNeuralTab) || NEURAL_SCOPE_TABS[neuralScope][0];

  const persistNeuralWorkspaces = useCallback((workspaces: NeuralWorkspace[], activeId: string) => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(NEURAL_WORKSPACES_STORAGE_KEY, JSON.stringify({ workspaces, activeId }));
    } catch {
      // Workspace state remains usable for the current session if storage is unavailable.
    }
  }, []);

  const rememberActiveWorkspaceGraph = useCallback(() => {
    if (!hasLoadedWorldMemory && worldMemoryGraph.nodes.length === 0) return;
    rememberNeuralGraphWorkspace(activeWorkspaceId, {
      graph: worldMemoryGraph,
      meta: worldMemoryGraphMeta,
      hasLoaded: hasLoadedWorldMemory,
      freshness: worldMemoryGraphFreshness,
    });
  }, [activeWorkspaceId, hasLoadedWorldMemory, worldMemoryGraph, worldMemoryGraphFreshness, worldMemoryGraphMeta]);

  const paintWorkspaceGraph = useCallback((workspace: NeuralWorkspace,skipSnapshot=false) => {
    const workspaceId = workspace.id;
    const cached = !skipSnapshot && restoreNeuralGraphWorkspace(workspaceId, {
      requestKey: neuralWorkspaceGraphRequestKey(workspace),
    });
    if (cached && !workspace.cleared) {
      setWorldMemoryGraph(cached.graph);
      setWorldMemoryGraphMeta(cached.meta);
      setHasLoadedWorldMemory(cached.hasLoaded);
      setWorldMemoryGraphFreshness(cached.freshness || 'fresh');
      markMemory(MEMORY_PERF_MARKS.neuralCachePainted, {
        view: 'graph',
        workspaceId,
        nodeCount: cached.graph.nodes.length,
        linkCount: cached.graph.edges.length,
        graphRevision: cached.meta.graphRevision,
        freshness: cached.freshness || 'fresh',
        fromCache: true,
        cache: 'hit',
      });
      return;
    }
    setWorldMemoryGraph({ nodes: [], edges: [] });
    setWorldMemoryGraphMeta({ totalEligible: null, hasMore: false });
    setHasLoadedWorldMemory(false);
    setWorldMemoryGraphFreshness('fresh');
  }, []);

  // Back in sight after a rest (platform/sessions/keptScreens.ts): the same map, camera and layout are there at once. One
  // small question tells whether Memory has moved on meanwhile; the records on the map are not read again.
  const screenShown = useScreenShown(), wasShown = useRef(screenShown);
  useEffect(() => {
    if (wasShown.current === screenShown) return;
    wasShown.current = screenShown;
    if (!screenShown || !hasLoadedWorldMemory) return;
    const controller = new AbortController(), workspaceId = activeWorkspaceIdRef.current, known = worldMemoryGraphMeta.graphRevision;
    const generation=graphLoadGenerationRef.current;
    // A comparison without a loaded revision is a no-op. A known-stale
    // graph can only become fresh by loading another page, never by probing.
    if (known == null || worldMemoryGraphFreshness === 'stale-revision') return;
    const current = () => !controller.signal.aborted && generation === graphLoadGenerationRef.current &&
      activeWorkspaceIdRef.current === workspaceId;
    // Let the retained graph draw before asking Memory. A quick pass
    // through this screen needs neither a read nor an abort in the worker.
    const timer = window.setTimeout(() => {
      if (!current()) return;
      void intelRuntimeClient.getWorldMemoryRevision(controller.signal).then(({ graphRevision }) => {
        if (current()) setWorldMemoryGraphFreshness(previous =>
          previous === 'stale-revision' || known !== graphRevision ? 'stale-revision' : 'fresh');
      }, () => undefined);
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once per return
  }, [screenShown]);

  const probeWorkspaceGraphRevision = useCallback((workspace: NeuralWorkspace) => {
    const workspaceId = workspace.id, requestKey = neuralWorkspaceGraphRequestKey(workspace);
    const generation = ++workspaceRestoreGenerationRef.current;
    workspaceRevisionControllerRef.current?.abort(new DOMException('Superseded by a newer workspace revision probe.', 'AbortError'));
    const controller = new AbortController(); workspaceRevisionControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(new DOMException('Freshness could not be verified in time.', 'TimeoutError')), 8_000);
    const current = () => generation === workspaceRestoreGenerationRef.current && activeWorkspaceIdRef.current === workspaceId;
    const snapshot = Promise.all([restoreNeuralGraphSnapshot(workspaceId, { requestKey }), restoreNeuralLayout(workspaceId, requestKey)]).then(([saved, layout]) => {
      if (current() && !workspace.cleared) { restoredLayout.current = layout; setLayoutRestoreVersion(value => value + 1); if (saved) { setWorldMemoryGraph(saved.graph); setWorldMemoryGraphMeta(saved.meta); setHasLoadedWorldMemory(saved.hasLoaded); setWorldMemoryGraphFreshness('unverified'); } }
      return saved;
    });
    void intelRuntimeClient.getWorldMemoryRevision(controller.signal).then(async ({ graphRevision }) => {
      const saved = await snapshot; if (!current() || !saved) return;
      setWorldMemoryGraphFreshness(saved.meta.graphRevision == null ? 'unverified' : saved.meta.graphRevision === graphRevision ? 'fresh' : 'stale-revision');
    }).catch(() => { if (current()) setWorldMemoryGraphFreshness('unverified'); }).finally(() => {
      window.clearTimeout(timeoutId); if (workspaceRevisionControllerRef.current === controller) workspaceRevisionControllerRef.current = null;
    });
    void snapshot.catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!hasLoadedWorldMemory) return;
    rememberNeuralGraphWorkspace(activeWorkspaceId, {
      graph: worldMemoryGraph,
      meta: worldMemoryGraphMeta,
      hasLoaded: true,
      freshness: worldMemoryGraphFreshness,
    });
  }, [activeWorkspaceId, hasLoadedWorldMemory, worldMemoryGraph, worldMemoryGraphFreshness, worldMemoryGraphMeta]);

  useEffect(() => {
    // Explicit handoffs must not paint a saved copy while the selected edition is being checked.
    if(pendingEdit)return;
    let cancelled = false;
    const workspaceId = activeWorkspaceId;
    const requestKey = neuralWorkspaceGraphRequestKey(initialWorkspace);
    const generation = ++workspaceRestoreGenerationRef.current;
    const controller = new AbortController();
    workspaceRevisionControllerRef.current?.abort(new DOMException('Superseded by Neural Map mount restore.', 'AbortError'));
    workspaceRevisionControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => {
      controller.abort(new DOMException('Unified Memory freshness could not be verified in time.', 'TimeoutError'));
    }, 8_000);
    // Paint the saved graph without waiting for a busy/offline revision probe.
    // Reuse this single snapshot read: large disk entries must not be cloned a
    // second time merely to attach a freshness label.
    const snapshot = Promise.all([restoreNeuralGraphSnapshot(workspaceId, { requestKey }), restoreNeuralLayout(workspaceId, requestKey)]).then(([graph, layout]) => {
      if (canPaint()) { restoredLayout.current = layout; setLayoutRestoreVersion(value => value + 1); }
      return graph;
    });
    const canPaint = () => !initialWorkspace.cleared && !cancelled
      && generation === workspaceRestoreGenerationRef.current
      && activeWorkspaceIdRef.current === workspaceId
      && sessionRestoreAllowedRef.current;
    void snapshot.then(restored => {
      if (!canPaint()) return;
      if (!restored && initialWorkspace.loadedGraphQuery !== undefined) {
        // A quit before connection reconciliation may leave no complete disk
        // snapshot. Recover only a previously loaded workspace, using its saved
        // query, scope and bounded first-page budget. Fresh maps stay opt-in.
        void loadWorldMemoryGraph({ query: initialWorkspace.loadedGraphQuery || undefined, frame: Boolean(initialWorkspace.selections?.length) });
        return;
      }
      if (!shouldApplyNeuralGraphSessionRestore(true, restored)) return;
      setWorldMemoryGraph(restored.graph);
      setWorldMemoryGraphMeta(restored.meta);
      setHasLoadedWorldMemory(restored.hasLoaded);
      setWorldMemoryGraphFreshness('unverified');
      markMemory(MEMORY_PERF_MARKS.neuralCachePainted, {
        view: 'graph', workspaceId, nodeCount: restored.graph.nodes.length,
        linkCount: restored.graph.edges.length, graphRevision: restored.meta.graphRevision,
        freshness: 'unverified', fromCache: true, cache: 'hit',
      });
    }).catch(() => undefined);
    void intelRuntimeClient.getWorldMemoryRevision(controller.signal)
      .then(async ({ graphRevision }) => {
        const restored = await snapshot;
        if (!canPaint() || !restored) return;
        setWorldMemoryGraphFreshness(restored.meta.graphRevision == null ? 'unverified'
          : restored.meta.graphRevision === graphRevision ? 'fresh' : 'stale-revision');
      })
      .catch(() => {
        if (canPaint()) setWorldMemoryGraphFreshness('unverified');
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (workspaceRevisionControllerRef.current === controller) workspaceRevisionControllerRef.current = null;
      });
    return () => {
      cancelled = true;
      controller.abort(new DOMException('Neural Map unmounted.', 'AbortError'));
      window.clearTimeout(timeoutId);
    };
    // One restore per Neural Map mount so an unfocused rest can return the last healthy graph.
    // Workspace switches paint the session cache immediately, then probe /api/world-memory/revision.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only restore; workspace switches call paintWorkspaceGraph.
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setNeuralWorkspaces((current) => {
        const next = current.map((workspace) => workspace.id === activeWorkspaceId ? {
          ...workspace,
          scope: neuralScope,
          tabs: activeScopeTabs,
          graphSource,
          searchQuery,
          updatedAt: Date.now(),
        } : workspace);
        persistNeuralWorkspaces(next, activeWorkspaceId);
        return next;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [activeScopeTabs, activeWorkspaceId, graphSource, neuralScope, persistNeuralWorkspaces, searchQuery]);

  const restoreWorkspacePresentation = (workspace: NeuralWorkspace) => {
    setMultiSearch(false);
    const view = readNeuralViewState(workspace.id, neuralWorkspaceGraphRequestKey(workspace));
    setPresentationRestored(!workspace.searchQuery);
    pendingSelection.current = view.selectedNodeId;
    restoredCamera.current = view.camera; restoredLayout.current = null;
    setSelectedNode(null); hoverPreview.clear();
    storyOverviewCamera.current=view.overviewCamera;
    restoredStory.current={id:view.focusedClusterId,camera:view.storyLayoutVersion===1?view.camera:undefined,distance:view.storyDistance};
    setFocusedClusterId(view.focusedClusterId || null);
    setGraphVisibilityMode((view.visibility as NeuralGraphVisibilityMode) || 'all');
    setShowVisualAffinities(view.visualAffinities || false);
    setGraphNodeLimit(view.nodeLimit ?? DEFAULT_GRAPH_NODE_LIMIT);
  };

  // `list` lets a caller switch with an updated workspace list (for example the leaving map's cleared search text).
  const switchNeuralWorkspace = (workspaceId: string, list: NeuralWorkspace[] = neuralWorkspaces, notice: WorkspaceOpenNotice | null = null) => {
    const workspace = list.find((candidate) => candidate.id === workspaceId);
    if (!workspace||workspace.id===activeWorkspaceId) return;
    if(buildWorkspaceHandle.current?.prepareLeave()===false)return;
    invalidateNeuralGraphAsyncWork('Neural workspace changed.');
    rememberActiveWorkspaceGraph();
    setWorkspaceOpenNotice(notice);
    if (list !== neuralWorkspaces) setNeuralWorkspaces(list);
    setActiveWorkspaceId(workspace.id);
    restoreWorkspacePresentation(workspace);
    setNeuralScope(workspace.scope);
    setActiveScopeTabs(workspace.tabs);
    setGraphSource('world-memory');
    setSearchQuery(workspace.searchQuery);
    setWorkspaceNameDraft(workspace.name);
    setIsRenamingWorkspace(false);
    setWorldMemoryError('');
    setSelectedNode(null);
    persistNeuralWorkspaces(list, workspace.id);
    const fromEditor=pendingEdit&&workspace.rootObjectIds?.length===1&&workspace.rootObjectIds[0]===initialEntityId;
    paintWorkspaceGraph(workspace,fromEditor);
    if(!fromEditor)probeWorkspaceGraphRevision(workspace);
  };

  // A launcher target selects the existing workspace; it never clones its records.
  useEffect(() => {
    if (!initialWorkspaceId) return;
    if (!neuralWorkspaces.some(workspace => workspace.id === initialWorkspaceId)) {
      setWorldMemoryError('That saved map workspace is no longer available. Your current map is unchanged.');
      return;
    }
    switchNeuralWorkspace(initialWorkspaceId);
  }, [initialWorkspaceId, onSessionOpened]);
  useEffect(() => { if (initialWorkspaceId && activeWorkspaceId === initialWorkspaceId) onSessionOpened?.(); }, [initialWorkspaceId, activeWorkspaceId, onSessionOpened]);

  const workspaceLabels = useMemo(() => workspaceDisplayNames(neuralWorkspaces), [neuralWorkspaces]);
  const createWorkspace = () => {
    if(buildWorkspaceHandle.current?.prepareLeave()===false)return;
    invalidateNeuralGraphAsyncWork('A new Neural workspace was created.');
    rememberActiveWorkspaceGraph();
    setWorkspaceOpenNotice(null);
    const next = createNeuralWorkspace(nextInvestigationName(neuralWorkspaces.map(workspace => workspace.name)), true);
    const workspaces = [...neuralWorkspaces, next];
    setNeuralWorkspaces(workspaces);
    setActiveWorkspaceId(next.id);
    restoreWorkspacePresentation(next);
    setNeuralScope(next.scope);
    setActiveScopeTabs(next.tabs);
    setGraphSource('world-memory');
    setSearchQuery('');
    setWorldMemoryError('');
    setWorkspaceNameDraft(next.name);
    setIsRenamingWorkspace(true);
    persistNeuralWorkspaces(workspaces, next.id);
    paintWorkspaceGraph(next);
    probeWorkspaceGraphRevision(next);
  };

  const saveWorkspaceName = () => {
    const name = workspaceNameDraft.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name) return;
    renameWorkspace(activeWorkspaceId, name);
    setIsRenamingWorkspace(false);
  };
  const renameWorkspace = (id: string, name: string) => {
    setNeuralWorkspaces((current) => {
      const next = current.map((workspace) => workspace.id === id
        ? { ...workspace, name, updatedAt: Date.now() }
        : workspace);
      persistNeuralWorkspaces(next, activeWorkspaceId);
      return next;
    });
  };

  const clearGraph = () => {
    if(buildSceneActive)buildWorkspaceHandle.current?.clear();
    invalidateNeuralGraphAsyncWork('Graph cleared.');
    loadAllCountControllerRef.current?.abort();setLoadAllRun(null);
    forgetNeuralGraphWorkspace(activeWorkspaceId);
    setNeuralWorkspaces(current=>{const next=current.map(workspace=>workspace.id===activeWorkspaceId?{...workspace,cleared:true,updatedAt:Date.now()}:workspace);persistNeuralWorkspaces(next,activeWorkspaceId);return next;});
    setWorldMemoryGraph({nodes:[],edges:[]});setWorldMemoryGraphMeta({totalEligible:null,hasMore:false});setHasLoadedWorldMemory(false);
    setSelectedNode(null);setFocusedClusterId(null);hoverPreview.clear();setWorldMemoryError('');setLastGraphUpdate('Graph cleared');
  };
  const updateRecordExclusions=(ids:string[])=>{
    setNeuralWorkspaces(current=>{const next=current.map(workspace=>workspace.id===activeWorkspaceId?{...workspace,excludedRecordIds:ids,updatedAt:Date.now()}:workspace);persistNeuralWorkspaces(next,activeWorkspaceId);return next;});
    setSelectedNode(null);setFocusedClusterId(null);hoverPreview.clear();
  };
  const useAllSources=()=>{
    invalidateNeuralGraphAsyncWork('Source boundary cleared.');
    const next=neuralWorkspaces.map(workspace=>workspace.id===activeWorkspaceId?{...workspace,isIsolated:false,sourceIds:[],updatedAt:Date.now()}:workspace);
    setNeuralWorkspaces(next);persistNeuralWorkspaces(next,activeWorkspaceId);setFocusedClusterId(null);setSourceFilterVersion(value=>value+1);
  };

  useEffect(() => { setWorkspaceDeleteArmed(null); }, [activeWorkspaceId]);

  useEffect(() => {
    if (!showAppDataBrowser) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowAppDataBrowser(false);
    };
    ownerWindow.addEventListener('keydown', closeOnEscape);
    return () => ownerWindow.removeEventListener('keydown', closeOnEscape);
  }, [showAppDataBrowser, ownerWindow]);

  // A map renamed from the start screen's Sessions while this one is open (floating) takes its new name here too.
  useEffect(() => {
    const renamed = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; name?: string }>).detail;
      if (!detail?.id || !detail.name) return;
      setNeuralWorkspaces(current => current.map(workspace => workspace.id === detail.id ? { ...workspace, name: detail.name! } : workspace));
      if (detail.id === activeWorkspaceId) setWorkspaceNameDraft(detail.name);
    };
    window.addEventListener('neural-map:workspace-renamed', renamed);
    return () => window.removeEventListener('neural-map:workspace-renamed', renamed);
  }, [activeWorkspaceId]);

  // Map tabs are kept in Unified Memory (owner, 18 Dec 2026; rules and bounds in neuralTabsMemory.ts). Opening adds the
  // tabs Memory keeps that this device lacks and sends the ones Memory lacks. A change is sent once the tabs have been
  // quiet for 8 s, and at leaving. Nothing here reads a model, and a tab that was only looked at is not written.
  const tabsForMemory = useRef(neuralWorkspaces);
  tabsForMemory.current = neuralWorkspaces;
  const [tabsMemoryOpened, setTabsMemoryOpened] = useState(false);
  const [tabsMemoryNotice, setTabsMemoryNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void reconcileNeuralTabs(tabsForMemory.current, undefined, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setTabsMemoryOpened(true);
      if (!result.added.length) return;
      const have = new Set(tabsForMemory.current.map(workspace => workspace.id));
      const added = result.added.filter(tab => !have.has(tab.id)).map((tab): NeuralWorkspace => ({ ...createNeuralWorkspace(tab.name, true), ...tab, graphSource: 'world-memory', selections: retainedSelections(tab.selections) }));
      if (!added.length) return;
      setNeuralWorkspaces(current => { const next = [...current, ...added.filter(tab => !current.some(workspace => workspace.id === tab.id))]; persistNeuralWorkspaces(next, activeWorkspaceIdRef.current); return next; });
      setTabsMemoryNotice(`${added.length === 1 ? `The map "${added[0].name}" was` : `${added.length} maps were`} added from Unified Memory.${result.hiddenNotKept ? ' A map with more than 5,000 hidden records keeps the first 5,000, so some hidden records can show again.' : ''}`);
    }).catch(() => { if (!controller.signal.aborted) setTabsMemoryOpened(true); });
    return () => { controller.abort(); void syncNeuralTabs(tabsForMemory.current).catch(() => undefined); };
  }, [persistNeuralWorkspaces]);
  useEffect(() => {
    if (!tabsMemoryOpened) return;
    const timer = window.setTimeout(() => { void syncNeuralTabs(tabsForMemory.current).catch(() => undefined); }, 8000);
    return () => window.clearTimeout(timer);
  }, [neuralWorkspaces, tabsMemoryOpened]);
  // A map tab's record opened from the Library (Open in Neural Map). It runs after the opening pass above, so a tab
  // that pass added is already in the list: the tab this device holds is selected, and a tab it still lacks is added
  // from its record first. No records are copied; the tab holds only what the map shows.
  const switchWorkspaceNow = useRef(switchNeuralWorkspace);
  switchWorkspaceNow.current = switchNeuralWorkspace;
  // A notification that names a Build opens its map tab here (../runtime/buildJobs.ts).
  useEffect(() => onBuildMapRequest(id => { if (tabsForMemory.current.some(workspace => workspace.id === id)) switchWorkspaceNow.current(id, tabsForMemory.current); else setWorldMemoryError('That map is no longer available. Your current map is unchanged.'); }), []);
  useEffect(() => {
    if (!memoryTab || !tabsMemoryOpened) return;
    const controller = new AbortController();
    const unavailable = () => { if (!controller.signal.aborted) setWorldMemoryError('That saved map is no longer available. Your current map is unchanged.'); };
    void openRetainedNeuralTab(memoryTab, id => tabsForMemory.current.some(workspace => workspace.id === id), undefined, controller.signal).then(tab => {
      if (controller.signal.aborted) return;
      if (!tab) { unavailable(); return; }
      const list = tabsForMemory.current;
      if (list.some(workspace => workspace.id === tab.id)) { switchWorkspaceNow.current(tab.id, list); return; }
      const added: NeuralWorkspace = { ...createNeuralWorkspace(tab.name, true), ...tab, graphSource: 'world-memory', selections: retainedSelections(tab.selections) };
      switchWorkspaceNow.current(added.id, [...list, added]);
    }).catch(unavailable);
    return () => controller.abort();
  }, [memoryTab?.recordId, memoryTab?.sourceId, memoryTab?.namespace, tabsMemoryOpened]);

  /** A map that is not on the screen goes without touching the one that is. */
  const deleteWorkspace = (id: string) => {
    if (id === activeWorkspaceId) { deleteActiveWorkspace(); return; }
    if (neuralWorkspaces.length <= 1) return;
    buildDrafts.current.delete(id);
    forgetNeuralGraphWorkspace(id);
    void withdrawNeuralTab(id).catch(() => undefined);
    const remaining = neuralWorkspaces.filter(workspace => workspace.id !== id);
    if (workspaceOpenNotice?.fromId === id) setWorkspaceOpenNotice(null);
    setNeuralWorkspaces(remaining);
    persistNeuralWorkspaces(remaining, activeWorkspaceId);
  };
  const deleteActiveWorkspace = () => {
    if (neuralWorkspaces.length <= 1) return;
    if(buildWorkspaceHandle.current?.prepareLeave(true)===false)return;
    const deletedWorkspaceId = activeWorkspaceId;
    buildDrafts.current.delete(deletedWorkspaceId);
    setWorkspaceOpenNotice(null);
    invalidateNeuralGraphAsyncWork('The active Neural workspace was deleted.');
    forgetNeuralGraphWorkspace(deletedWorkspaceId);
    // The tab's record in Unified Memory is withdrawn with it (journaled and retried by the bridge).
    void withdrawNeuralTab(deletedWorkspaceId).catch(() => undefined);
    const remaining = neuralWorkspaces.filter((workspace) => workspace.id !== deletedWorkspaceId);
    const next = remaining[0];
    setWorkspaceDeleteArmed(null);
    setNeuralWorkspaces(remaining);
    setActiveWorkspaceId(next.id);
    restoreWorkspacePresentation(next);
    setNeuralScope(next.scope);
    setActiveScopeTabs(next.tabs);
    setGraphSource('world-memory');
    setSearchQuery(next.searchQuery);
    setWorkspaceNameDraft(next.name);
    setWorldMemoryError('');
    setSelectedNode(null);
    persistNeuralWorkspaces(remaining, next.id);
    paintWorkspaceGraph(next);
    probeWorkspaceGraphRevision(next);
  };

  const exportActiveWorkspace = () => {
    const workspace = neuralWorkspaces.find((candidate) => candidate.id === activeWorkspaceId);
    if (!workspace || typeof window === 'undefined') return;
    try {
      const saved = readNeuralViewState(workspace.id, neuralWorkspaceGraphRequestKey(workspace));
      const { text, inventory } = exportNeuralSetup({
        workspace: { ...workspace, scope: neuralScope, tabs: activeScopeTabs, searchQuery },
        view: { ...saved, nodeLimit: graphNodeLimit, visibility: graphVisibilityMode, visualAffinities: showVisualAffinities },
        visible: filteredGraphData.nodes, nodes: worldMemoryGraph.nodes,
      });
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'neural-map-setup.json';
        anchor.click();
      } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
      notify({ featureId: 'neural-map', level: 'success', passing: true, title: 'Map setup exported',
        message: (inventory ? 'Settings and record IDs only. ' : 'Settings only. The record list exceeds the setup limit. ') +
          'Opening this setup reads currently available records again.' });
    } catch {
      notify({ featureId: 'neural-map', level: 'error', title: 'Map setup could not be exported',
        message: 'Check the map filters and exclusions. A setup must fit the 2 MB text import limit.' });
    }
  };

  const reconcileWorldMemoryConnections = useCallback((input: {
    nodes: WorldMemoryNode[]; edges: WorldMemoryEdge[]; graphRevision: number; generation: number; workspaceId: string; provenance?:MemoryProvenanceFilter; sourceIds?: string[];
  }) => {
    connectionControllerRef.current?.abort();
    const controller = new AbortController();
    connectionControllerRef.current = controller;
    setIsLoadingConnections(true);
    setWorldMemoryGraphMeta((current) => ({ ...current, connectionsIncomplete: true }));
    const pendingIds = input.nodes.filter((node) => !completedConnectionIdsRef.current.has(node.id)).map((node) => node.id);
    // Only connections between loaded records are drawn, so only those are asked for: the ones that start at the new
    // records, and the ones that the earlier records have to them. A very large map asks without that limit.
    const loadedIds = input.nodes.map((node) => node.id), earlierIds = loadedIds.filter((id) => completedConnectionIdsRef.current.has(id));
    const sides = loadedIds.length > CONNECTION_WITHIN_LIMIT ? [undefined]
      : [{ side: 'from' as const, ids: loadedIds }, ...(earlierIds.length ? [{ side: 'to' as const, ids: earlierIds }] : [])];
    // Each commit re-projects the whole map and its layout, so edge pages are
    // committed together instead of once per page.
    const bufferedEdges: WorldMemoryEdge[] = [];
    // A low-priority edge update may still be pending when the scan ends.
    // Keep one current array so the final status and exact edge snapshot
    // publish in the same React batch, even when the last buffer is empty.
    let snapshot=input.edges, lastEdgeCommit=0, complete=false;
    const commitBufferedEdges = (final=false) => {
      lastEdgeCommit = Date.now();
      const previous=snapshot;
      if (bufferedEdges.length) {
        const keys = new Set(input.nodes.map((node) => node.nodeKey));
        const edges = new Map(previous.map((edge) => [edge.id, edge]));
        const priorCount=edges.size;
        for (const edge of bufferedEdges) if (keys.has(edge.sourceNodeKey) && keys.has(edge.targetNodeKey) && !edges.has(edge.id))
          edges.set(edge.id, edge);
        bufferedEdges.length=0;
        if (edges.size!==priorCount) snapshot=[...edges.values()];
      }
      const next=snapshot;
      if (next===input.edges || (!final && next===previous)) return;
      // Check the request before dispatch. React can replay an earlier
      // transition after an unchanged Reload has advanced the generation.
      // Reading the mutable generation inside the updater would then erase
      // links that were already committed. A replacement owns a new node array.
      if (input.generation!==graphLoadGenerationRef.current || controller.signal.aborted ||
          activeWorkspaceIdRef.current!==input.workspaceId) return;
      setWorldMemoryGraph(current => current.nodes!==input.nodes || current.edges===next
        ? current : {...current,edges:next});
    };
    void (async () => {
      // Background intake commits to Memory many times a minute (owner, 26 Nov 2026: "Connection loading did not
      // finish ... happening a lot"). Each page names the last connection it read and the next page starts below it, so
      // a commit between two pages refuses nothing (duplicates are skipped, and only edges between loaded records are
      // added). A page that times out because the app is busy is read once more before the read reports that it did not
      // finish.
      let revision = input.graphRevision;
      const pause = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
      for (let start = 0; start < pendingIds.length; start += 200) {
        const objectIds = pendingIds.slice(start, start + 200);
        for (const within of sides) {
        let after: { updatedAt: string; id: string } | undefined, timeouts = 0;
        for (;;) {
          // Each page has its own deadline, so one slow page can be read again without ending the whole read.
          const pageController = new AbortController();
          const stopPage = () => pageController.abort(controller.signal.reason);
          controller.signal.addEventListener('abort', stopPage, { once: true });
          const deadline = window.setTimeout(() => pageController.abort(new DOMException('Connection read timed out.', 'TimeoutError')), 45_000);
          let page;
          try {
            page = await intelRuntimeClient.getWorldMemoryGraphEdges({ objectIds, within, provenance:input.provenance, sourceIds: input.sourceIds,
              graphRevision: revision, after, signal: pageController.signal });
          } catch (error) {
            if (controller.signal.aborted) throw error;
            const timedOut = pageController.signal.reason?.name === 'TimeoutError';
            if (timedOut && timeouts < 1) { timeouts++; await pause(1500); continue; }
            throw timedOut ? pageController.signal.reason : error;
          } finally { window.clearTimeout(deadline); controller.signal.removeEventListener('abort', stopPage); }
          if (input.generation !== graphLoadGenerationRef.current || activeWorkspaceIdRef.current !== input.workspaceId || controller.signal.aborted) return;
          if (Number.isSafeInteger(page.graphRevision)) {
            // Continue the seek cursor on the newer revision. Its edges cannot
            // certify that the older node page is still the current edition.
            if (revision===input.graphRevision && page.graphRevision!==revision)
              setWorldMemoryGraphFreshness('stale-revision');
            revision = page.graphRevision;
          }
          bufferedEdges.push(...(page.edges || []));
          // No progress transition for the very last page. The final
          // synchronous commit below already publishes it with completion.
          const more=page.next || within!==sides[sides.length-1] || start+objectIds.length<pendingIds.length;
          if (more && Date.now() - lastEdgeCommit >= CONNECTION_COMMIT_INTERVAL_MS)
            React.startTransition(()=>commitBufferedEdges());
          after = page.next;
          if (!after) break;
        }
        }
        objectIds.forEach((id) => completedConnectionIdsRef.current.add(id));
      }
      complete=true;
    })().catch((error) => {
      if (!controller.signal.aborted && input.generation === graphLoadGenerationRef.current) {
        setWorldMemoryError(`Connection loading did not finish: ${error instanceof Error ? error.message.replace(/[.\s]+$/, '') : 'the read stopped'}. Existing graph data is preserved; Retry connections continues where it stopped.`);
      }
    }).finally(()=>{
      // Retry skips completed ids, so what they already read must not be dropped.
      if(connectionControllerRef.current!==controller)return;
      if(!controller.signal.aborted && input.generation===graphLoadGenerationRef.current && activeWorkspaceIdRef.current===input.workspaceId){
        commitBufferedEdges(true);
        if(complete)setWorldMemoryGraphMeta((current) => ({ ...current, connectionsIncomplete:false }));
      }
      connectionControllerRef.current=null;
      setIsLoadingConnections(false);
    });
  }, []);

  const graphPageMembership = useRef(new WeakMap<WorldMemoryNode[], GraphPageMembership>());
  const loadWorldMemoryGraph = useCallback(async (options: { query?: string; silent?: boolean; append?: boolean; cursor?: string; frame?:boolean; nodeLimit?:number; selections?:NeuralSearchSelection[]; corpusPage?:boolean; } = {}) => {
    if(!options.corpusPage) {
      // A new search or refresh owns its own scope. An earlier count or
      // Load all continuation must not page this result or label it complete.
      fitFirstCorpus.current=undefined;
      loadAllCountControllerRef.current?.abort();
      loadAllCountControllerRef.current=null;
      loadAllRequestedCursorRef.current=undefined;
      setLoadAllRun(null);
    }
    sessionRestoreAllowedRef.current = false;
    workspaceRestoreGenerationRef.current += 1;
    // A request may abort the scan and then fail or return an unchanged
    // page. Retrying must include IDs whose pending edge snapshot was retired.
    if(connectionControllerRef.current)completedConnectionIdsRef.current.clear();
    connectionControllerRef.current?.abort();
    const generation = ++graphLoadGenerationRef.current;
    const loadWorkspaceId = activeWorkspaceId;
    graphLoadControllerRef.current?.abort(new DOMException('Superseded by a newer graph load.', 'AbortError'));
    const requestController = new AbortController();
    graphLoadControllerRef.current = requestController;
    // A cold SQLite catalog can spend several seconds warming indexes even
    // though the bounded response is small. Keep the request finite, but do
    // not abort a healthy first page while the server is starting.
    const timeoutId = window.setTimeout(() => {
      requestController.abort(new DOMException('Unified Memory did not respond within 45 seconds.', 'TimeoutError'));
    }, 45_000);
    if (!options.silent) setIsLoadingWorldMemory(true);
    setWorldMemoryError('');setFailedGraphLoad(null);
    markMemory(MEMORY_PERF_MARKS.graphRequest, {
      view: 'graph',
      endpoint: '/api/world-memory/graph-v2',
      limit: graphNodeLimit,
      cursor: options.cursor,
    });
    try {
      let isolatedSourceIds = activeWorkspace?.isIsolated
        ? (activeWorkspace.sourceIds || [])
        : [];
      // A fresh workspace may explicitly load shared Memory. Source limits
      // are operator choices, never frozen from a sampled first graph page.
      const existingNodeCount = options.append ? worldMemoryGraph.nodes.length : 0;
      const targetLimit = options.nodeLimit ?? graphNodeLimit;
      const remainingCapacity = targetLimit - existingNodeCount;
      if (options.append && remainingCapacity <= 0) return true;
      const requestLimit = Math.max(1, Math.min(remainingCapacity || targetLimit, targetLimit));
      const requestedSelections=options.selections ?? activeWorkspace?.selections ?? [];
      const graphRequest = {
        selections:options.append?worldMemoryGraphMeta.loadedSelections:requestedSelections.length?selectionFilters(requestedSelections):undefined,
        objectIds:options.selections===undefined&&activeWorkspace?.rootObjectIds?.length?activeWorkspace.rootObjectIds:undefined,
        query: options.append ? worldMemoryGraphMeta.loadedQuery : options.query || undefined,
        sourceIds: isolatedSourceIds.length ? isolatedSourceIds : undefined,
        provenance: activeWorkspace?.provenance,
        // Page budgets stay bounded even when the operator chooses a large overview.
        // An append near the cap still asks for a useful page (240); only new records up to the cap are kept.
        limit: options.selections===undefined&&activeWorkspace?.rootObjectIds?.length&&activeWorkspace.includeNeighbours===false?Math.min(activeWorkspace.rootObjectIds.length,requestLimit):Math.min(1200, options.append?Math.max(240, requestLimit):requestLimit),
        policyProfile: 'investigative' as const,
        signal: requestController.signal,
      };
      // The status query scans the complete memory catalog and used to block
      // every manual graph load. The bounded graph page is the critical path;
      // refresh status after the graph paints so a large catalog cannot make
      // the renderer appear stuck on "initializing".
      const arrival=pendingEdit&&graphRequest.objectIds?.includes(initialEntityId||'')
        ?parseEditorDelivery(editorTicket,'neural-map',initialEntityId,inspectEdit):undefined;
      if(arrival){
        if(graphRequest.objectIds?.length!==1||options.append)throw Error('Open the selected record on its own first.');
        await verifyEditorDelivery(arrival,requestController.signal);
      }
      let graphRaw = await (async () => {
          try {
            return await intelRuntimeClient.getWorldMemoryGraphV2({
              ...graphRequest,
              cursor: options.cursor ?? (options.append ? worldMemoryGraphMeta.nextCursor : undefined),
            });
          } catch (error) {
            if(arrival)throw error; // A legacy response cannot prove a selected edition.
            const statusCode = Number((error as { status?: unknown })?.status);
            const routeMissing = statusCode === 404 && /(?:api route not found|not found)/i.test(error instanceof Error ? error.message : '');
            if (!routeMissing || requestController.signal.aborted || graphRequest.objectIds?.length) throw error;

            // Mixed-version local installs may still expose the stable V1
            // graph endpoint. Degrade to it once instead of trapping the UI in
            // an initializing state while the server is being upgraded.
            const legacy = await intelRuntimeClient.getWorldMemoryGraph({
              ...graphRequest,
              offset: options.append ? existingNodeCount : 0,
            });
            return {
              graphRevision: 0,
              queryFingerprint: 'legacy-compatible',
              policyFingerprint: 'legacy-compatible',
              cursor: legacy.nextOffset == null ? undefined : String(legacy.nextOffset),
              seedNodes: legacy.nodes,
              contextNodes: [],
              edges: legacy.edges,
              evidenceOnlyRecords: [],
              counts: {
                totalMatchingSeeds: legacy.totalEligible,
                returnedSeeds: legacy.nodes.length,
                returnedContext: 0,
                returnedNodes: legacy.nodes.length,
                returnedEdges: legacy.edges.length,
                remainingSeeds: Math.max(0, legacy.totalEligible - (legacy.offset + legacy.nodes.length)),
                hasMore: Boolean(legacy.hasMore || (legacy.nextOffset != null)),
                supportingSources: legacy.diagnostics.totalEligibleNodes,
                seedClassificationExact: false,
              },
              quality: {
                dataQuality: 'warning' as const,
                connectivity: legacy.edges.length ? 'connected' as const : legacy.nodes.length ? 'sparse' as const : 'empty' as const,
                reviewCoverage: 0,
                unresolvedEndpointCount: 0,
                quarantinedCount: 0,
                candidateCount: 0,
              },
              diagnostics: legacy.diagnostics,
            };
          }
        })();
      if(arrival){
        const node=graphRaw.seedNodes.length===1?graphRaw.seedNodes[0]:undefined;
        requireEditorObject(arrival,node?.id,node?.metadata?.graphRevision);
        await verifyEditorDelivery(arrival,requestController.signal);
        if(latestEdit.current!==arrival.nonce||generation!==graphLoadGenerationRef.current)return false;
      }
      markMemory(MEMORY_PERF_MARKS.graphResponseComplete, {
        endpoint: '/api/world-memory/graph-v2',
        nodeCount: graphRaw.counts.returnedNodes,
        linkCount: graphRaw.counts.returnedEdges,
        graphRevision: graphRaw.graphRevision,
      });
      const graphHasMore = graphV2PageHasMore(graphRaw);
      const matchingSeeds = graphV2MatchingSeeds(graphRaw);
      const graph = normalizeWorldMemoryGraphPayload({
        // When a search, selection or record asked for them, the matched seeds are always drawn, documents included (F-322).
        nodes: [...(graphRequest.query?.trim()||graphRequest.objectIds?.length||graphRequest.selections?.length?graphRaw.seedNodes.map(markGraphSeed):graphRaw.seedNodes), ...graphRaw.contextNodes],
        edges: graphRaw.edges,
        totalEligible: matchingSeeds ?? graphRaw.counts.returnedNodes,
        hasMore: graphHasMore,
        diagnostics: graphRaw.diagnostics,
      });
      if (generation !== graphLoadGenerationRef.current || activeWorkspaceIdRef.current !== loadWorkspaceId) return false;
      // Records already on the map must not use up this page's remaining capacity: near the cap they
      // used to fill most of it, so each Load next added only a handful of new records.
      const membership = takeGraphPageMembership(graphPageMembership.current, options.append ? worldMemoryGraph.nodes : undefined);
      const { ids: loadedIds, keys: allowedNodeKeys } = membership;
      const nodes: WorldMemoryNode[] = [];
      let partialPage=false;
      for (const item of graph.nodes) {
        if (loadedIds.has(item.id)) continue;
        // Appends may request a minimum of 240 to get past duplicates.
        // Only an extra distinct record makes this a partially consumed page.
        if (nodes.length >= requestLimit) { partialPage=true; break; }
        loadedIds.add(item.id);
        allowedNodeKeys.add(item.nodeKey);
        nodes.push(item);
      }
      const edges = [...graph.edges, ...(graphRaw.incidentEdges || [])]
        .filter(edge => allowedNodeKeys.has(edge.sourceNodeKey) && allowedNodeKeys.has(edge.targetNodeKey));
      const requestKey = neuralGraphRequestKey({
        provenance:graphRequest.provenance,
        objectIds:graphRequest.objectIds,
        selections:graphRequest.selections,
        query: graphRequest.query,
        isIsolated: activeWorkspace?.isIsolated,
        sourceIds: isolatedSourceIds,
        policyProfile: 'investigative',
      });
      const nextGraph = options.append
        ? (() => {
          const edgeById = new Map<string, WorldMemoryEdge>();
          for (const edge of worldMemoryGraph.edges) {
            if (allowedNodeKeys.has(edge.sourceNodeKey) && allowedNodeKeys.has(edge.targetNodeKey)) edgeById.set(edge.id, edge);
          }
          for (const edge of edges) edgeById.set(edge.id, edge);
          return { nodes: worldMemoryGraph.nodes.concat(nodes), edges: [...edgeById.values()] };
        })()
        : { nodes, edges };
      const nextMeta = {
        totalEligible: matchingSeeds,
        // Raising the limit can revisit this exact cursor and skip the
        // already-loaded prefix. Advancing would strand the omitted suffix.
        nextCursor: partialPage && options.append ? (options.cursor ?? worldMemoryGraphMeta.nextCursor) : graphRaw.cursor,
        hasMore: graphHasMore || partialPage,
        diagnostics: graphRaw.diagnostics,
        graphRevision: graphRaw.graphRevision,
        queryFingerprint: graphRaw.queryFingerprint,
        policyFingerprint: graphRaw.policyFingerprint,
        returnedSeeds: graphRaw.counts.returnedSeeds,
        returnedContext: graphRaw.counts.returnedContext,
        supportingSources: graphRaw.counts.supportingSources,
        requestKey,
        loadedQuery: graphRequest.query,
        loadedSelections:graphRequest.selections,
        loadedPageCount: options.append ? (worldMemoryGraphMeta.loadedPageCount ?? 1) + 1 : 1,
        loadedNodeLimit: options.append ? worldMemoryGraphMeta.loadedNodeLimit : targetLimit,
        connectionsIncomplete: true,
      };
      // A first page contains only its bounded edge slice. When the epoch,
      // scope, policy and node payload are identical, keep the already reconciled
      // edges and their cache instead of briefly replacing them with that slice.
      // An explicit arrival retired its prior canvas before this read. The
      // identical data case must still repopulate it, even in a reused window.
      const unchanged = !arrival && !options.append
        && worldMemoryGraphMeta.requestKey === requestKey
        && worldMemoryGraphMeta.graphRevision === graphRaw.graphRevision
        && worldMemoryGraphMeta.queryFingerprint === graphRaw.queryFingerprint
        && worldMemoryGraphMeta.policyFingerprint === graphRaw.policyFingerprint
        && worldMemoryGraph.nodes.length === nextGraph.nodes.length
        && worldMemoryGraph.nodes.every((node, index) => node.id === nextGraph.nodes[index].id)
        // The revision and fingerprints already cover payloads; compare them only while cheap.
        && (nextGraph.nodes.length > 1200 || JSON.stringify(worldMemoryGraph.nodes) === JSON.stringify(nextGraph.nodes));
      const committedGraph = unchanged ? worldMemoryGraph : nextGraph;
      if (options.corpusPage && nextMeta.nextCursor && committedGraph.nodes.length < targetLimit)
        graphPageMembership.current.set(committedGraph.nodes, membership);
      const committedMeta = unchanged ? {...nextMeta, connectionsIncomplete:worldMemoryGraphMeta.connectionsIncomplete} : nextMeta;
      pendingSearchFrame.current=options.frame?{requestKey,generation,workspaceId:loadWorkspaceId}:null;
      if (!unchanged) setWorldMemoryGraph(committedGraph);
      setWorldMemoryGraphMeta(committedMeta);
      setHasLoadedWorldMemory(true);
      if(arrival)confirmEdit({ticket:arrival,workspace:loadWorkspaceId});
      setWorldMemoryGraphFreshness('fresh');
      setLastGraphUpdate('Updated '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}));
      markMemory(MEMORY_PERF_MARKS.graphStateCommitted, {
        view: 'graph',
        workspaceId: loadWorkspaceId,
        nodeCount: committedGraph.nodes.length,
        linkCount: committedGraph.edges.length,
        graphRevision: graphRaw.graphRevision,
      });
      markMemory(MEMORY_PERF_MARKS.neuralDataReady, {
        view: 'graph',
        workspaceId: loadWorkspaceId,
        nodeCount: committedGraph.nodes.length,
        linkCount: committedGraph.edges.length,
        graphRevision: graphRaw.graphRevision,
        freshness: 'fresh',
        fromCache: unchanged,
        cache: unchanged ? 'hit' : 'miss',
      });
      rememberNeuralGraphWorkspace(loadWorkspaceId, {
        graph: committedGraph,
        meta: committedMeta,
        hasLoaded: true,
        freshness: 'fresh',
      });
      setNeuralWorkspaces((current) => {
        const next = current.map((workspace) => workspace.id === loadWorkspaceId
          ? { ...workspace, cleared:false, rootObjectIds:graphRequest.objectIds, includeNeighbours:graphRequest.objectIds?workspace.includeNeighbours:undefined,
            name:!graphRequest.objectIds&&(workspace.autoEntityName||workspace.rootObjectIds?.length&&workspace.name.endsWith(' map'))?(requestedSelections.length?'Comparison map':'Research map'):workspace.name,
            autoEntityName:graphRequest.objectIds?workspace.autoEntityName:false, selections:requestedSelections, searchQuery: searchQueryRef.current, loadedGraphQuery: graphRequest.query || '',
            updatedAt: Date.now() } : workspace);
        // Commit the live draft, dataset identity and requested scope together.
        // Reopen must never combine an old draft with the newly cleared map.
        persistNeuralWorkspaces(next, activeWorkspaceIdRef.current);
        return next;
      });
      // Connections have their own bounded read pages. Paint the first useful
      // graph immediately, then reconcile ALL loaded canonical endpoints without
      // blocking Node or silently chopping dense investigations at an edge cap.
      // Load all supersedes each intermediate page immediately. Starting an
      // edge scan here could mark its IDs complete, then discard buffered
      // edges at the next generation. Scan the final node set once. If the
      // run stops early, incomplete stays true and Retry reads that subset.
      const moreCorpusPages=options.corpusPage && nextMeta.nextCursor && committedGraph.nodes.length<targetLimit;
      if ((!options.append && !unchanged) || (options.append && worldMemoryGraphMeta.connectionsIncomplete))
        completedConnectionIdsRef.current.clear();
      if (!moreCorpusPages && (!unchanged || worldMemoryGraphMeta.connectionsIncomplete))
        reconcileWorldMemoryConnections({ nodes: committedGraph.nodes, edges: committedGraph.edges, graphRevision: graphRaw.graphRevision, generation,
          workspaceId: loadWorkspaceId, provenance:activeWorkspace?.provenance, sourceIds: isolatedSourceIds.length ? isolatedSourceIds : undefined });
      // Only the graph revision is used here. The full status counts every table (about 8 s on a cold profile)
      // and queued ahead of record reads in the reader worker after each graph load (nov23h native check, 23 Nov).
      if (!options.append) void intelRuntimeClient.getWorldMemoryRevision()
        .then(({ graphRevision }) => {
          if (generation === graphLoadGenerationRef.current && activeWorkspaceIdRef.current === loadWorkspaceId) setWorldMemoryRevision(graphRevision);
        })
        .catch(() => undefined);
      return true;
    } catch (error) {
      if (generation !== graphLoadGenerationRef.current || activeWorkspaceIdRef.current !== loadWorkspaceId) return false;
      if (requestController.signal.aborted && requestController.signal.reason?.name === 'AbortError') return false;
      if(!pendingEdit)console.error('Failed to load Unified Memory graph:', error);
      const rawMessage = requestController.signal.aborted && requestController.signal.reason?.name === 'TimeoutError'
        ? requestController.signal.reason.message
        : error instanceof Error ? error.message : 'Unified Memory graph could not be loaded.';
      const message = /api route not found/i.test(rawMessage)
        ? 'Unified Memory graph service is unavailable in this runtime. Restart the current server build and retry.'
        : rawMessage;
      const notice = pendingEdit||!hasLoadedWorldMemory?message:`${message} The map keeps what it already shows.`;
      setWorldMemoryError(notice);
      setFailedGraphLoad({ notice, options: { query: options.query, append: options.append, cursor: options.cursor, nodeLimit: options.nodeLimit, selections: options.selections } });
      return false;
    } finally {
      window.clearTimeout(timeoutId);
      if (graphLoadControllerRef.current === requestController) graphLoadControllerRef.current = null;
      if (generation === graphLoadGenerationRef.current && activeWorkspaceIdRef.current === loadWorkspaceId && !options.silent) setIsLoadingWorldMemory(false);
    }
  }, [editorTicket,inspectEdit,pendingEdit,initialEntityId,activeWorkspace?.provenance,activeWorkspace?.selections,activeWorkspace?.rootObjectIds,activeWorkspace?.includeNeighbours,activeWorkspace?.isIsolated, activeWorkspace?.sourceIds, activeWorkspaceId, activeWorkspaceSourceKey, graphNodeLimit, hasLoadedWorldMemory, worldMemoryGraph.edges, worldMemoryGraph.nodes, worldMemoryGraphMeta.nextCursor, worldMemoryGraphMeta.graphRevision, worldMemoryGraphMeta.requestKey, worldMemoryGraphMeta.connectionsIncomplete, worldMemoryGraphMeta.loadedQuery, worldMemoryGraphMeta.loadedSelections, worldMemoryGraphMeta.loadedPageCount, worldMemoryGraphMeta.loadedNodeLimit, persistNeuralWorkspaces]);

  // A filter narrows the current search; it never drops it (4 Dec 2026: "Netanyahu" + App: Global Feed showed the app's
  // whole page, 95 nodes, while the search chip stayed on screen).
  // The camera stays where the operator left it (owner rule: fitting is an explicit action; a filter is not one).
  useEffect(()=>{if(sourceFilterVersion)void loadWorldMemoryGraph({frame:false,query:activeWorkspace?.loadedGraphQuery||undefined});},[sourceFilterVersion]);

  // The node-limit control and Load all raise the cap through this one path (owner, 26 Nov 2026).
  const applyGraphNodeLimit=(nextLimit:number)=>{rememberNeuralNodeLimit(activeWorkspaceId,nextLimit);setGraphNodeLimit(nextLimit);};
  // Load all of Unified Memory: the server's record count first, then the same bounded graph pages as Load next,
  // up to the renderer's capacity. Pages append without framing, so the camera stays where the operator left it.
  const beginLoadAll=(cap:number,total:number|null)=>{
    // A blank map has no point of interest yet. Leave a saved pose, a lock
    // or even one manual interaction in charge throughout pagination.
    fitFirstCorpus.current=!hasLoadedWorldMemory&&!cameraLocked&&!restoredCamera.current?activeWorkspaceId:undefined;
    applyGraphNodeLimit(cap);
    loadAllRequestedCursorRef.current=undefined;
    setLoadAllRun({phase:'loading',total,cap,restarts:0});
    void loadWorldMemoryGraph({nodeLimit:cap,selections:[],corpusPage:true});
  };
  const startLoadAll=async()=>{
    fitFirstCorpus.current=undefined;
    loadAllCountControllerRef.current?.abort();
    const controller=new AbortController();loadAllCountControllerRef.current=controller;
    const timeout=window.setTimeout(()=>controller.abort(),45_000);
    setLoadAllRun({phase:'counting',total:null,cap:MAX_GRAPH_NODE_LIMIT,restarts:0});
    let total:number|null=null;
    try{
      const page=await intelRuntimeClient.listWorldMemoryObjects({provenance:activeWorkspace?.provenance,limit:1,includeTotal:true,policyProfile:'investigative',signal:controller.signal});
      total=Number.isFinite(page.total)?page.total:null;
    }catch{total=null;}
    finally{window.clearTimeout(timeout);}
    if(loadAllCountControllerRef.current!==controller)return;
    loadAllCountControllerRef.current=null;
    if(controller.signal.aborted&&total===null){setLoadAllRun(null);return;}
    if(neuralLoadAllNeedsConfirmation(total,MAX_GRAPH_NODE_LIMIT)){setLoadAllRun({phase:'confirm',total,cap:MAX_GRAPH_NODE_LIMIT,restarts:0});return;}
    beginLoadAll(neuralLoadAllCap(total!,GRAPH_NODE_LIMIT_OPTIONS),total);
  };
  // Stop keeps every record already on the map; the header Stop and the Load all Stop are the same action.
  const stopGraphLoading=()=>{
    loadAllCountControllerRef.current?.abort();loadAllCountControllerRef.current=null;
    invalidateNeuralGraphAsyncWork('Graph load stopped.');setLastGraphUpdate('Load stopped');
    setLoadAllRun(run=>!run||run.phase==='counting'||run.phase==='confirm'?null:run.phase==='loading'?{...run,phase:'stopped'}:run);
  };
  useEffect(()=>{fitFirstCorpus.current=undefined;loadAllCountControllerRef.current?.abort();loadAllCountControllerRef.current=null;setLoadAllRun(null);},[activeWorkspaceId]);
  const projectionCache = useMemo(createProjectionCache, [activeWorkspaceId, graphSource]);
  // One page at a time, from committed state, so each append reads the current graph and cursor.
  useEffect(()=>{
    // A failed first page must end the run too, so this does not wait for a committed graph.
    if(loadAllRun?.phase!=='loading'||isLoadingWorldMemory)return;
    if(failedGraphLoad){
      if(isStaleGraphCursorNotice(failedGraphLoad.notice)&&loadAllRun.restarts<NEURAL_LOAD_ALL_MAX_RESTARTS){
        // Replace the old revision. Appending here would keep removed records
        // and prevent updated copies of existing IDs from replacing stale data.
        loadAllRequestedCursorRef.current=undefined;
        setLoadAllRun({...loadAllRun,restarts:loadAllRun.restarts+1,notice:'Unified Memory changed while loading. Reading again from the newest records.'});
        void loadWorldMemoryGraph({selections:[],nodeLimit:loadAllRun.cap,corpusPage:true});
        return;
      }
      fitFirstCorpus.current=undefined;
      setLoadAllRun({...loadAllRun,phase:'failed',notice:failedGraphLoad.notice});
      return;
    }
    const cursor=worldMemoryGraphMeta.nextCursor;
    if(cursor&&worldMemoryGraph.nodes.length<loadAllRun.cap){
      if(loadAllRequestedCursorRef.current===cursor)return;
      loadAllRequestedCursorRef.current=cursor;
      void loadWorldMemoryGraph({append:true,cursor,nodeLimit:loadAllRun.cap,corpusPage:true});
      // Start the next read first. While it is in flight, prepare up to one
      // committed page of labels for the next coalesced redraw.
      prepareGraphPage(worldMemoryGraph.nodes.slice(-1200), projectionCache);
      return;
    }
    if(worldMemoryGraph.nodes.length<=5000) fitFirstCorpus.current=undefined;
    setLoadAllRun({...loadAllRun,phase:'done',notice:undefined,moreAtCap:Boolean(cursor)});
  },[loadAllRun,isLoadingWorldMemory,failedGraphLoad,worldMemoryGraphMeta.nextCursor,worldMemoryGraph.nodes,loadWorldMemoryGraph,projectionCache]);
  const loadAllActive=loadAllRun?.phase==='loading'||loadAllRun?.phase==='counting';
  useEffect(()=>{if(!loadAllActive)graphPageMembership.current=new WeakMap();},[loadAllActive]);
  const graphLoadBusy=isLoadingWorldMemory||loadAllActive;
  // A deliberate refresh after Load all should cover that same bounded set.
  // Never reuse a draft search or silently expand the approved read limit.
  const refreshCorpus=loadAllRun?.phase==='done' && !worldMemoryGraphMeta.loadedQuery &&
    worldMemoryGraph.nodes.length>1200 && graphNodeLimit>=worldMemoryGraph.nodes.length;
  const refreshLoaded=()=>{
    if(refreshCorpus)beginLoadAll(graphNodeLimit,null);
    else void loadWorldMemoryGraph({query:hasLoadedWorldMemory?worldMemoryGraphMeta.loadedQuery||undefined:searchQuery||undefined});
  };
  const applySourceFilter=(provenance?:MemoryProvenanceFilter,excluded?:string[])=>{
    provenance=normalizeMemoryProvenance(provenance);
    invalidateNeuralGraphAsyncWork('Source scope changed.');
    const next=neuralWorkspaces.map(workspace=>workspace.id===activeWorkspaceId?{...workspace,provenance,...(excluded?{excludedRecordIds:excluded}:{}),updatedAt:Date.now()}:workspace);
    setNeuralWorkspaces(next);persistNeuralWorkspaces(next,activeWorkspaceId);
    setWorldMemoryGraph({nodes:[],edges:[]});setWorldMemoryGraphMeta({totalEligible:null,hasMore:false});setHasLoadedWorldMemory(false);
    setSelectedNode(null);setFocusedClusterId(null);hoverPreview.clear();
    setSourceFilterVersion(value=>value+1);
  };
  const entityScopeLoads=useRef(new Set<string>());
  const retireEditorGraph=useCallback((workspace:string)=>{
    if(activeWorkspaceIdRef.current!==workspace)return;
    invalidateNeuralGraphAsyncWork('The selected record needs confirmation.');
    setWorldMemoryGraph({nodes:[],edges:[]});
    setWorldMemoryGraphMeta({totalEligible:null,hasMore:false});
    setHasLoadedWorldMemory(false);
    setSelectedNode(null);setFocusedClusterId(null);
    forgetNeuralGraphWorkspace(workspace);
  },[invalidateNeuralGraphAsyncWork]);
  const ticketForView=receivedEdit?.workspace===activeWorkspaceId&&receivedEdit.ticket.nonce===inspectEdit&&
    activeWorkspace?.rootObjectIds?.length===1&&activeWorkspace.rootObjectIds[0]===receivedEdit.ticket.ref.id
    ?receivedEdit.ticket:undefined;
  useEditorChecks(ticketForView?[{...ticketForView.ref,expiresAt:ticketForView.expiresAt}]:[],()=>{
    if(!ticketForView)return;
    retireEditorGraph(activeWorkspaceId);
    confirmEdit(undefined);
    setFailedGraphLoad(null);
    setWorldMemoryError('The selected record changed or access expired. Open the current record from the editor.');
  },undefined,'neural-map');
  const startedEdit=useRef<string>(undefined);
  useLayoutEffect(()=>{
    if(pendingEdit&&inspectEdit&&activeWorkspace?.rootObjectIds?.length===1&&activeWorkspace.rootObjectIds[0]===initialEntityId){
      if(startedEdit.current===inspectEdit)return;
      startedEdit.current=inspectEdit;
      entityScopeLoads.current.add(activeWorkspaceId);
      if(hasLoadedWorldMemory)retireEditorGraph(activeWorkspaceId);
      else {setSelectedNode(null);}
      newEntityNavigation.current.delete(activeWorkspaceId);
      void loadWorldMemoryGraph({frame:true});
      return;
    }
    if(activeWorkspace?.cleared||!activeWorkspace?.rootObjectIds?.length||hasLoadedWorldMemory||isLoadingWorldMemory||entityScopeLoads.current.has(activeWorkspaceId))return;
    entityScopeLoads.current.add(activeWorkspaceId);
    // Opening a new exact-record map is intentional navigation. Frame it once
    // when it has no saved pose; reload/cap changes and restored views retain theirs.
    const saved=readNeuralViewState(activeWorkspaceId,neuralWorkspaceGraphRequestKey(activeWorkspace));
    // The empty renderer may have recorded its default camera before this
    // effect runs. Explicit new-record navigation still owns its first frame.
    const fresh=newEntityNavigation.current.delete(activeWorkspaceId);
    void loadWorldMemoryGraph({frame:fresh||!saved.camera});
  },[activeWorkspace?.rootObjectIds,activeWorkspaceId,hasLoadedWorldMemory,isLoadingWorldMemory,loadWorldMemoryGraph,pendingEdit,inspectEdit,initialEntityId]);

  const createEntityWorkspace=(entity:{id:string;name:string},options:{includeNeighbours:boolean;nodeLimit:number;sourceIds?:string[];rootObjectIds?:string[]})=>{
    const roots=options.rootObjectIds||[entity.id];
    // The map being left keeps only the search it applied. Typed text that led to a suggestion is not its scope.
    const leaving=activeWorkspace;
    const kept=leaving?neuralWorkspaces.map(workspace=>workspace.id===leaving.id?{...workspace,searchQuery:typeof leaving.loadedGraphQuery==='string'?leaving.loadedGraphQuery:hasLoadedWorldMemory?searchQueryRef.current:''}:workspace):neuralWorkspaces;
    const notice=leaving?{fromId:leaving.id,fromName:workspaceLabels.get(leaving.id)||leaving.name,reused:false}:null;
    // Opening the same records again returns to their map (with its camera) instead of adding another copy.
    const sourceKey=(options.sourceIds||[]).join('|');
    const existing=kept.find(workspace=>workspace.id!==leaving?.id&&!workspace.cleared&&workspace.rootObjectIds?.join('|')===roots.join('|')&&Boolean(workspace.includeNeighbours)===options.includeNeighbours&&(workspace.sourceIds||[]).join('|')===sourceKey);
    if(existing){switchNeuralWorkspace(existing.id,kept,notice&&{...notice,reused:true});return;}
    if(buildWorkspaceHandle.current?.prepareLeave()===false)return;
    invalidateNeuralGraphAsyncWork('An entity-centred map was requested.');rememberActiveWorkspaceGraph();
    const next={...createNeuralWorkspace(`${entity.name} map`,true),autoEntityName:true,provenance:activeWorkspace?.provenance,rootObjectIds:roots,includeNeighbours:options.includeNeighbours,...(options.sourceIds?{sourceIds:[...options.sourceIds]}:{})};
    newEntityNavigation.current.add(next.id);
    const workspaces=[...kept,next];setWorkspaceOpenNotice(notice);setNeuralWorkspaces(workspaces);setActiveWorkspaceId(next.id);setNeuralScope(next.scope);setActiveScopeTabs(next.tabs);setGraphSource('world-memory');setSearchQuery('');setGraphNodeLimit(options.nodeLimit);setMemoryView('graph');setWorldMemoryError('');persistNeuralWorkspaces(workspaces,next.id);paintWorkspaceGraph(next);
  };

  useEffect(() => {
    if (!graphScopeEffectMountedRef.current) {
      graphScopeEffectMountedRef.current = true;
      return;
    }
    invalidateNeuralGraphAsyncWork('Neural graph scope changed.');
  }, [graphSource, invalidateNeuralGraphAsyncWork, neuralScope]);

  // Shrinking reuses fetched rows; raising beyond the retained page reloads
  // the current explicit scope automatically with the new bounded budget.

  // Unified Memory is intentionally loaded only after an explicit user action.
  // Rebuilding a 3D force graph on every query/scope change caused the app-wide
  // performance stalls this screen is designed to avoid. Loaded workspace pages
  // are cached in-memory so switching maps does not throw away an already-paid
  // canonical read or make a healthy web appear to disappear.

  const openAppDataBrowser = () => setShowAppDataBrowser(true);
  const openMapView = () => {
    setMemoryView('graph');setGraphSource('world-memory');activateNeuralScope('entity');
    setActiveScopeTabs(current=>({...current,entity:'graph'}));setShowClusters(false);
  };
  const openLibraryRecord = (record:import('../../../types/worldMemory').WorldMemoryObject) => {
    setShowAppDataBrowser(false);
    createEntityWorkspace({id:record.id,name:record.displayLabel},{includeNeighbours:true,nodeLimit:graphNodeLimit});
  };
  // Several records chosen in the picker open together on one map, each with its connections.
  const openLibraryRecords = (records:import('../../../types/worldMemory').WorldMemoryObject[]) => {
    if(!records.length)return;
    setShowAppDataBrowser(false);
    const name=records.length===1?records[0].displayLabel:`${records[0].displayLabel} and ${records.length-1} more`;
    createEntityWorkspace({id:records[0].id,name},{includeNeighbours:true,nodeLimit:graphNodeLimit,rootObjectIds:records.slice(0,60).map(record=>record.id)});
  };

  // Singleton windows receive new launch props without remounting.
  useEffect(()=>{
    if(!requestedRoots.length||activeWorkspace?.rootObjectIds?.join('|')===requestedRootsKey)return;
    createEntityWorkspace({id:requestedRoots[0],name:initialEntityLabel||'Selected records'},{includeNeighbours:initialIncludeNeighbours,nodeLimit:initialNodeLimit||graphNodeLimit,rootObjectIds:requestedRoots});
  },[requestedRootsKey,initialEntityLabel,initialIncludeNeighbours,initialNodeLimit,inspectEdit]);

  const activateNeuralTab = (scope: NeuralScope, tabId: string) => {
    setActiveScopeTabs((current) => ({ ...current, [scope]: tabId }));
    if (scope === 'entity') {
      setShowClusters(tabId === 'clusters');
      if (tabId === 'staging') setShowImportModal(true);
    }
    if (scope === 'logistics' || scope === 'causality') setShowScopeGuide(true);
    if (scope === 'appdata') {
      setShowAppDataBrowser(true);
    }
  };

  const activateNeuralScope = (scope: NeuralScope) => {
    setNeuralScope(scope);
    setShowClusters(scope === 'entity' && activeScopeTabs.entity === 'clusters');
    setSelectedNode(null);
    hoverPreview.clear();
    if (scope === 'logistics' || scope === 'causality') setShowScopeGuide(true);
  };



  const getNodeColor = (type:string) => MEMORY_RECORD_TYPES[memoryGraphRecordType(type)].color;
  // Owner, 11 Dec 2026: every node should have its name, readable at once, as in a well-made graph. Labels start on;
  // turning them off is remembered on this device.
  const [showNodeNames,setShowNodeNamesState]=useState(()=>{if(requestedRoots.length>0)return true;try{return localStorage.getItem(LABELS_KEY)!=='0';}catch{return true;}});
  const setShowNodeNames=useCallback((value:boolean|((current:boolean)=>boolean))=>setShowNodeNamesState(current=>{const next=typeof value==='function'?value(current):value;try{localStorage.setItem(LABELS_KEY,next?'1':'0');}catch{/* names still change for this visit */}return next;}),[]);
  // A Build construct made only of named nodes is read by its names: Labels is turned on once for it (F-160).
  const showBuildNames=useCallback(()=>setShowNodeNames(true),[]);
  // Community halos: an optional soft layer over the existing clustering (remembered per viewer).
  const [showHalos,setShowHalos]=useState(()=>{try{return localStorage.getItem(HALOS_KEY)==='1';}catch{return false;}});
  useEffect(()=>{try{localStorage.setItem(HALOS_KEY,showHalos?'1':'0');}catch{/* storage optional */}},[showHalos]);
  const [showLegend,setShowLegend]=useState(()=>{try{return localStorage.getItem(LEGEND_KEY)!=='0';}catch{return true;}});
  useEffect(()=>{try{localStorage.setItem(LEGEND_KEY,showLegend?'1':'0');}catch{/* storage optional */}},[showLegend]);
  // Edge pages do not change canonical nodes. Reuse their projection identity
  // so each connection page cannot tear down/rebuild the whole search worker.
  const drawing = useProgressiveGraph(
    worldMemoryGraph,
    JSON.stringify([activeWorkspaceId, worldMemoryGraphMeta.requestKey, worldMemoryGraphMeta.graphRevision, worldMemoryGraphMeta.policyFingerprint]),
    graphSource === 'world-memory' && loadAllRun?.phase === 'loading' && !!worldMemoryGraphMeta.nextCursor && worldMemoryGraphFreshness === 'fresh',
  );
  const projectedWorldMemoryNodes = useMemo(
    () => projectWorldMemoryNodes(drawing.nodes, projectionCache),
    [drawing.nodes, projectionCache],
  );
  const graphData = useMemo(() => {
    if (graphSource === 'world-memory') {
      return projectWorldMemoryGraph(drawing, projectedWorldMemoryNodes);
    }

    const graphEntities = layoutEntities;
    const graphConnections = layoutConnections;
    const shouldInferLinks = graphEntities.length <= INFERENCE_NODE_LIMIT && graphConnections.length <= INFERENCE_LINK_LIMIT;
    const nodes = graphEntities.map(e => ({
      id: e.id,
      name: e.name,
      val: e.type === 'event' ? 1.5 : 1,
      type: e.type,
      color: getNodeColor(e.type),
      entity: e
    }));

    const nodeIds = new Set(graphEntities.map(e => e.id));
    
    const links: NeuralGraphLink[] = graphConnections
      .filter(c => nodeIds.has(c.source) && nodeIds.has(c.target))
      .map(c => ({
        source: c.source,
        target: c.target,
        label: c.label,
        strength: c.strength ?? 0.5,
        connection: c,
        isInferred: false,
        isVisualAffinity: c.relationType === 'visual_affinity' || c.metadata?.epistemicStatus === 'inferred' || c.metadata?.factual === false,
      }));

    if (!shouldInferLinks) {
      return { nodes, links };
    }

    // These are visual exploration hints only. They never become canonical
    // relationships and are excluded from typed analytical modes/clusters.
    const stopWords = new Set(['the', 'and', 'a', 'to', 'of', 'in', 'i', 'is', 'that', 'it', 'on', 'you', 'this', 'for', 'but', 'with', 'are', 'have', 'be', 'at', 'or', 'as', 'was', 'so', 'if', 'out', 'not']);
    
    // Create a map of entity ID to significant words
    const entityWords = new Map<string, Set<string>>();
    graphEntities.forEach(e => {
      const words = new Set<string>();
      const text = `${e.name} ${e.description}`.toLowerCase();
      text.split(/[\s,.-]+/).forEach(w => {
        if (w.length > 3 && !stopWords.has(w)) words.add(w);
      });
      entityWords.set(e.id, words);
    });

    // Define Realms for Topological Inference
    const realms: Record<string, string[]> = {
      familial: ['sister', 'brother', 'mother', 'father', 'sibling', 'parent', 'child', 'son', 'daughter', 'wife', 'husband', 'spouse', 'family', 'relative', 'cousin', 'uncle', 'aunt', 'nephew', 'niece'],
      professional: ['works', 'colleague', 'boss', 'employee', 'manager', 'coworker', 'partner', 'business', 'company', 'organization', 'associate', 'client'],
      locational: ['located', 'lives', 'based', 'near', 'adjacent', 'city', 'country', 'resides', 'headquarters'],
      involvement: ['involved', 'participated', 'attended', 'member', 'part of', 'role']
    };

    // Build adjacency lists for each realm and a general one
    const realmAdjLists: Record<string, Map<string, string[]>> = {};
    Object.keys(realms).forEach(realm => {
      realmAdjLists[realm] = new Map<string, string[]>();
      graphEntities.forEach(e => realmAdjLists[realm].set(e.id, []));
    });

    const generalAdjList = new Map<string, string[]>();
    graphEntities.forEach(e => generalAdjList.set(e.id, []));

    graphConnections.forEach(c => {
      const lbl = c.label.toLowerCase();
      
      // General
      generalAdjList.get(c.source)?.push(c.target);
      generalAdjList.get(c.target)?.push(c.source);

      // Realms
      Object.entries(realms).forEach(([realm, keywords]) => {
        if (keywords.some(k => lbl.includes(k))) {
          realmAdjLists[realm].get(c.source)?.push(c.target);
          realmAdjLists[realm].get(c.target)?.push(c.source);
        }
      });
    });

    const existingLinks = new Set(graphConnections.map(c => `${c.source}-${c.target}`));
    const existingLinksRev = new Set(graphConnections.map(c => `${c.target}-${c.source}`));
    const hasDirectLink = (id1: string, id2: string) => existingLinks.has(`${id1}-${id2}`) || existingLinksRev.has(`${id1}-${id2}`);

    const inferredLinksSet = new Set<string>();

    // 1. Realm-based BFS (Unlimited degrees within the same realm)
    if (shouldInferLinks) Object.keys(realms).forEach(realm => {
      const adjList = realmAdjLists[realm];
      
      graphEntities.forEach(startEntity => {
        if (inferredLinksSet.size >= MAX_INFERRED_LINKS) return;
        const queue: { id: string, depth: number }[] = [{ id: startEntity.id, depth: 0 }];
        const visited = new Set<string>([startEntity.id]);

        while (queue.length > 0) {
          const { id, depth } = queue.shift()!;
          if (depth > 4 || inferredLinksSet.size >= MAX_INFERRED_LINKS) continue;
          
          if (depth > 1) { // Not direct
            const linkKey1 = `${startEntity.id}-${id}`;
            const linkKey2 = `${id}-${startEntity.id}`;
            
            if (!hasDirectLink(startEntity.id, id) && !inferredLinksSet.has(linkKey1) && !inferredLinksSet.has(linkKey2)) {
              links.push({
                source: startEntity.id,
                target: id,
                label: `Affinity · ${realm} path (${depth} hops)`,
                strength: Math.max(0.1, 0.5 - (depth * 0.1)), // Strength decays with distance
                connection: {
                  id: `inferred-${realm}-${startEntity.id}-${id}`,
                  source: startEntity.id,
                  target: id,
                  label: `Visual affinity · ${realm} path`,
                  createdAt: 0,
                  status: 'draft',
                  evidence: `Exploration hint from a ${depth}-hop ${realm} path. No source asserts a direct relationship.`,
                  relationType: 'visual_affinity',
                  metadata: { epistemicStatus: 'inferred', factual: false, method: 'realm_path' },
                },
                isInferred: true,
                isVisualAffinity: true,
              });
              inferredLinksSet.add(linkKey1);
              inferredLinksSet.add(linkKey2);
            }
          }

          // Continue traversal
          const neighbors = adjList.get(id) || [];
          for (const neighbor of neighbors) {
            if (!visited.has(neighbor)) {
              visited.add(neighbor);
              queue.push({ id: neighbor, depth: depth + 1 });
            }
          }
        }
      });
    });

    // 2. Network Pivots (Shared Neighbors) & Keyword Inference
    if (shouldInferLinks) for (let i = 0; i < graphEntities.length && inferredLinksSet.size < MAX_INFERRED_LINKS; i++) {
      for (let j = i + 1; j < graphEntities.length; j++) {
        if (inferredLinksSet.size >= MAX_INFERRED_LINKS) break;
        const e1 = graphEntities[i];
        const e2 = graphEntities[j];
        
        if (hasDirectLink(e1.id, e2.id)) continue;
        const linkKey1 = `${e1.id}-${e2.id}`;
        const linkKey2 = `${e2.id}-${e1.id}`;
        if (inferredLinksSet.has(linkKey1) || inferredLinksSet.has(linkKey2)) continue;

        // Network Pivots
        const neighbors1 = generalAdjList.get(e1.id) || [];
        const neighbors2 = generalAdjList.get(e2.id) || [];
        const sharedNeighbors = neighbors1.filter(n => neighbors2.includes(n));
        
        if (sharedNeighbors.length >= 2) {
           const n1 = graphEntities.find(e => e.id === sharedNeighbors[0])?.name;
           const n2 = graphEntities.find(e => e.id === sharedNeighbors[1])?.name;
           links.push({
             source: e1.id,
             target: e2.id,
             label: `Affinity · shared pivots`,
             strength: 0.3,
             connection: {
               id: `inferred-shared-${e1.id}-${e2.id}`,
               source: e1.id,
               target: e2.id,
               label: 'Visual affinity · shared pivots',
               createdAt: 0,
               status: 'draft',
               evidence: `Exploration hint: both records connect to ${n1 || 'one pivot'} and ${n2 || 'another pivot'}. No direct relationship is asserted.`,
               relationType: 'visual_affinity',
               metadata: { epistemicStatus: 'inferred', factual: false, method: 'shared_neighbors' },
             },
             isInferred: true,
             isVisualAffinity: true,
           });
           inferredLinksSet.add(linkKey1);
           inferredLinksSet.add(linkKey2);
           continue;
        }

        // Keyword Inference
        const words1 = entityWords.get(e1.id);
        const words2 = entityWords.get(e2.id);
        
        if (!words1 || !words2) continue;
        
        let sharedCount = 0;
        const sharedWords: string[] = [];
        words1.forEach(w => {
          if (words2.has(w)) {
            sharedCount++;
            sharedWords.push(w);
          }
        });
        
        if (sharedCount >= 2) {
          links.push({
            source: e1.id,
            target: e2.id,
            label: `Affinity · shared terms`,
            strength: 0.2, // Weak connection
            connection: {
              id: `inferred-kw-${e1.id}-${e2.id}`,
              source: e1.id,
              target: e2.id,
              label: 'Visual affinity · shared terms',
              createdAt: 0,
              status: 'draft',
              evidence: `Exploration hint from shared descriptive terms: ${sharedWords.slice(0, 2).join(', ')}. This is not evidence of a real-world relationship.`,
              relationType: 'visual_affinity',
              metadata: { epistemicStatus: 'inferred', factual: false, method: 'shared_terms' },
            },
            isInferred: true,
            isVisualAffinity: true,
          });
          inferredLinksSet.add(linkKey1);
          inferredLinksSet.add(linkKey2);
        }
      }
    }

    return { nodes, links };
  }, [layoutConnections, layoutEntities, graphSource, drawing, projectedWorldMemoryNodes]);

  const inferredLinksCapped = useMemo(() => {
    if (graphSource === 'world-memory') return false;
    return graphData.links.filter((link: NeuralGraphLink) => link.isInferred).length >= MAX_INFERRED_LINKS;
  }, [graphData.links, graphSource]);

  const graphNodeById = useMemo(() => new Map(graphData.nodes.map((node) => [String(node.id), node])), [graphData.nodes]);

  const scopedNodes = useMemo(() => {
    const excluded = new Set(activeWorkspace.excludedRecordIds || []);
    if (!excluded.size) return graphData.nodes;
    return graphData.nodes.filter(node => !excluded.has(String(node.entity?.metadata?.worldMemoryNodeId || node.id)));
  }, [graphData.nodes, activeWorkspace.excludedRecordIds]);
  const scopedNodeIds = useMemo(() => new Set(scopedNodes.map(node => String(node.id))), [scopedNodes]);
  const scopedGraphData = useMemo(
    () => {
      const links = graphData.links.filter(link => scopedNodeIds.has(normalizeGraphEndpoint(link.source)) && scopedNodeIds.has(normalizeGraphEndpoint(link.target)));
      return buildNeuralModeView({nodes: scopedNodes, links}, neuralScope, activeNeuralTab, { includeVisualAffinities: showVisualAffinities });
    },
    [activeNeuralTab, graphData.links, neuralScope, showVisualAffinities, scopedNodes, scopedNodeIds],
  );
  const visibilityGraphData = useMemo(
    () => filterNeuralGraphVisibility(scopedGraphData, graphVisibilityMode, graphNodeLimit),
    [graphNodeLimit, graphVisibilityMode, scopedGraphData],
  );
  const effectiveVisibilityGraphData = visibilityGraphData;

  const visibleWorkspaceSelections=useMemo(()=>{
    const selections=[...(activeWorkspace.selections||[])];
    for(const id of activeWorkspace.rootObjectIds||[])if(!selections.some(value=>value.objectId===id))selections.unshift({key:'record:'+id,objectId:id,label:worldMemoryGraph.nodes.find(node=>node.id===id)?.label||(activeWorkspace.rootObjectIds?.length===1?activeWorkspace.name.replace(/ map$/,''):id)});
    return selections.slice(0,8);
  },[activeWorkspace.selections,activeWorkspace.rootObjectIds,activeWorkspace.name,worldMemoryGraph.nodes]);
  const topicSearch=/^(topic|text|place|place-exact):/.test(searchQuery);
  const discovery=useNeuralDiscovery(debouncedSearchQuery,isNeuralSearchFocused&&searchQuery===debouncedSearchQuery,activeWorkspace?.isIsolated&&activeWorkspace.sourceIds.length?activeWorkspace.sourceIds:undefined,activeWorkspace?.provenance);
  const committedPlainQuery=graphSource==='world-memory'&&!/^(topic|text|place|place-exact):/.test(worldMemoryGraphMeta.loadedQuery||'')?(worldMemoryGraphMeta.loadedQuery||''):'';
  const searchWorkerQuery=committedPlainQuery||(topicSearch?'':debouncedSearchQuery);
  // Empty-query graph loading does not use a local match index. Start the
  // search owner when the user focuses its input or the view has a real query.
  const searchResult = useNeuralSearch(scopedGraphData.nodes, searchWorkerQuery,
    screenShown && (isNeuralSearchFocused || Boolean(searchWorkerQuery.trim())));
  const neuralSearchSuggestions = useMemo(() => {
    if (committedPlainQuery&&committedPlainQuery!==debouncedSearchQuery || topicSearch || !searchQuery.trim() || searchQuery !== debouncedSearchQuery || !searchResult) return [];
    return searchResult.suggestions.map((id) => {
      const node = graphNodeById.get(id)!;
      return { node, matchContext: neuralNodeSearchContext(node, debouncedSearchQuery) };
    }).filter((suggestion) => suggestion.node);
  }, [debouncedSearchQuery, graphNodeById, searchQuery, searchResult,topicSearch,committedPlainQuery]);

  const discoveryOptions=useMemo(()=>[
    ...discovery.data.topics.map(topic=>({key:'topic:'+topic.slug,topic,node:undefined,record:undefined,text:undefined})),
    ...discovery.data.records.map(record=>({key:'record:'+record.id,topic:undefined,record,node:graphNodeById.get('object:'+record.id),text:undefined})),
    ...neuralSearchSuggestions.filter(({node})=>!discovery.data.records.some(record=>'object:'+record.id===node.id)).slice(0,7).map(({node})=>({key:node.id,topic:undefined,record:undefined,node,text:undefined})),
    ...(neuralQueryLabel(searchQuery).trim().length>=2?[{key:'text-query',topic:undefined,record:undefined,node:undefined,text:neuralQueryLabel(searchQuery).trim()}]:[]),
  ],[discovery.data,neuralSearchSuggestions,graphNodeById,searchQuery]);
  useEffect(()=>setNeuralSearchActiveIndex(-1),[searchQuery]);
  const selectNeuralSearchSuggestion=(index:number)=>{
    const option=discoveryOptions[index];if(!option)return;
    setIsNeuralSearchFocused(false);
    if(option.text||option.topic){const query=option.topic?.query||(isPlaceQuery(option.text)?option.text:'text:'+option.text);setFocusedClusterId(null);setSelectedNode(null);hoverPreview.clear();setSearchQuery(query);void loadWorldMemoryGraph({query,frame:true,selections:[]});return;}
    // A visible node may have only a partial loaded neighborhood. Resolve an
    // entity result through its canonical ID even when that node is on screen.
    if(option.record?.kind==='entity'){createEntityWorkspace({id:option.record.id,name:option.record.label},{includeNeighbours:true,nodeLimit:graphNodeLimit});return;}
    if(option.node){setSearchQuery(option.node.name);setSelectedNode(option.node.entity);return;}
    if(option.record)createEntityWorkspace({id:option.record.id,name:option.record.label},{includeNeighbours:true,nodeLimit:graphNodeLimit});
  };

  const clearNeuralSearch = () => {
    setSearchQuery('');setMultiSearch(false);
    const clearedWorkspaces = neuralWorkspaces.map((workspace) => workspace.id === activeWorkspaceId
      ? { ...workspace, searchQuery: '', scope: neuralScope, tabs: activeScopeTabs, graphSource, updatedAt: Date.now() }
      : workspace);
    persistNeuralWorkspaces(clearedWorkspaces, activeWorkspaceId);
    setNeuralWorkspaces(clearedWorkspaces);
    setIsNeuralSearchFocused(false);
    setFocusedClusterId(null);
    setSelectedNode(null);
    pendingSelection.current = undefined;
    hoverPreview.clear();
    // Typing and the clear button must both leave a server-filtered dataset.
    // Also supersede an unfinished search: its response cannot repopulate the
    // map after the input is empty. Keep workspace scope and the node budget.
    if (worldMemoryGraphMeta.loadedQuery?.trim() || activeWorkspace.loadedGraphQuery?.trim()
      || activeWorkspace.selections?.length || activeWorkspace.rootObjectIds?.length || topicSearch || graphLoadControllerRef.current) void loadWorldMemoryGraph({ frame: true, selections: [] });
  };

  const filteredGraphData = useMemo(() => {
    // Canonical search is applied by the bounded server read on Enter/click.
    // Draft typing only updates discovery; it must not repeatedly rebuild the map.
    const localQuery=graphSource==='world-memory'?committedPlainQuery:topicSearch?'':searchQuery;
    if (!localQuery) return effectiveVisibilityGraphData;

    // Keep the useful graph while the current generation is searching. A stale
    // worker result can never become a new query's match set.
    if (!searchResult || graphSource!=='world-memory'&&searchQuery !== debouncedSearchQuery) return effectiveVisibilityGraphData;
    return neuralSearchWindow(scopedGraphData, searchResult.ids, graphNodeLimit);
  }, [debouncedSearchQuery, effectiveVisibilityGraphData, graphNodeLimit, scopedGraphData, searchQuery, searchResult,topicSearch,graphSource,committedPlainQuery]);
  const layerRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setMapLayerNotice('');
    setMapLayerBusy(false);
    return () => { layerRequest.current?.abort(); layerRequest.current = null; };
  }, [activeWorkspace.id, memoryView, filteredGraphData.nodes]);
  const sendMapLayer = async () => {
    if (layerRequest.current) return;
    const controller = new AbortController(), generation = graphLoadGenerationRef.current;
    layerRequest.current = controller;
    const current = () => !controller.signal.aborted && activeWorkspaceIdRef.current === activeWorkspace.id &&
      generation === graphLoadGenerationRef.current;
    setMapLayerBusy(true);
    setMapLayerNotice('Checking saved locations and their sources…');
    try {
      const name = activeWorkspace.autoEntityName ? 'Neural Map layer' : activeWorkspace.name;
      const { layer, pins } = await prepareSavedMapLayer(filteredGraphData.nodes, workspaceLayerId(activeWorkspace.id), name, controller.signal);
      if (!current()) return;
      if (!layer.placements.length) { setMapLayerNotice(mapLayerSummary(layer)); return; }
      setMapLayerNotice('Submitting saved locations to Unified Memory…');
      const result = await retainMapLayer(layer, pins);
      if (!current()) return;
      if (result.status !== 'stored-pending' && result.status !== 'session-pending') throw Error('The layer could not be queued.');
      setMapLayerNotice(mapLayerSummary(layer) + ' World Map will show the saved locations after confirmation.');
      openWindow('world-map', 'World Map', { memoryLayer: layer }, { width: 1400, height: 850 });
    } catch (error) {
      if (current()) setMapLayerNotice('The layer was not made. ' + (error instanceof Error ? error.message : 'Refresh the map and try again.'));
    } finally {
      if (layerRequest.current === controller) {
        if (!current()) setMapLayerNotice('The map changed. Check the new view before sending it.');
        layerRequest.current = null;
        setMapLayerBusy(false);
      }
    }
  };

  // A restored graph paints before the search worker finishes. Its temporary
  // unfiltered communities must never invalidate a saved Story or selection.
  const presentationGraphReady = graphSource==='world-memory'?(!committedPlainQuery||searchResult!==null):!searchQuery || topicSearch || (searchQuery === debouncedSearchQuery && searchResult !== null);
  useEffect(()=>{if(presentationGraphReady)setPresentationRestored(true);},[presentationGraphReady]);
  const canPaintPresentation=presentationGraphReady||presentationRestored;
  const presentationRequestKey = neuralWorkspaceGraphRequestKey(activeWorkspace);
  const layoutRestored = useMemo(() => applyNeuralLayout(restoredLayout.current, presentationRequestKey, filteredGraphData.nodes, filteredGraphData.links), [filteredGraphData, presentationRequestKey, layoutRestoreVersion]);
  const saveLayout = useCallback(() => {
    // A temporary arrangement (By type) is a view: the map's own placement is what is saved (neuralArrangementHold.ts).
    const save = () => {
      const value = captureNeuralLayout(activeWorkspaceId, presentationRequestKey, filteredGraphData.nodes, filteredGraphData.links);
      if (activeWorkspaceIdRef.current === activeWorkspaceId && value) restoredLayout.current = value;
      void rememberNeuralLayout(value);
    };
    const hold = fgRef.current?.arrangement;
    if (hold) hold.save(save); else save();
  }, [activeWorkspaceId, filteredGraphData, presentationRequestKey]);
  // The camera that framed a temporary arrangement (By type) is part of that view. Like the records' places, it is not
  // what the map opens with: "As connected" then opened through By type's camera, small and off centre (19 Dec 2026).
  const arrangementCamera = useRef('');
  const saveCamera = useCallback((camera: NeuralCameraPose,storyDistance?:number) => {
    if (!presentationGraphReady || !filteredGraphData.nodes.length) return;
    if (fgRef.current?.arrangement?.active) { arrangementCamera.current = JSON.stringify(camera); return; }
    // Closing the map puts the records back first and saves the same camera once more.
    if (arrangementCamera.current === JSON.stringify(camera)) return;
    restoredCamera.current = camera;
    rememberNeuralViewState(activeWorkspaceId, { requestKey: presentationRequestKey, camera, storyLayoutVersion:storyDistance?1:undefined, storyDistance });
  }, [activeWorkspaceId, presentationRequestKey, filteredGraphData.nodes.length, presentationGraphReady]);
  const nativeWindowVisible=useNativeWindowVisible();
  useEditorChanges({
    workspace: activeWorkspaceId, requestKey: worldMemoryGraphMeta.requestKey,
    visible: screenShown && nativeWindowVisible && memoryView==='graph', busy: graphLoadBusy || isLoadingConnections,
    active: graphSource==='world-memory' && hasLoadedWorldMemory && !activeWorkspace?.cleared,
    singlePage: worldMemoryGraphMeta.loadedPageCount === 1 && worldMemoryGraphMeta.loadedNodeLimit !== undefined,
    includes: id => graphNodeById.has('object:'+id) || !!activeWorkspace?.rootObjectIds?.includes(id),
    markStale: () => setWorldMemoryGraphFreshness('stale-revision'),
    onChange: () => void loadWorldMemoryGraph({ frame:false, query:worldMemoryGraphMeta.loadedQuery, nodeLimit:worldMemoryGraphMeta.loadedNodeLimit }),
  });
  const selectionRestoring = pendingSelection.current !== undefined;
  useEffect(() => {
    if (!hasLoadedWorldMemory || !presentationGraphReady || pendingSelection.current === undefined) return;
    const id = pendingSelection.current; pendingSelection.current = undefined;
    setSelectedNode(filteredGraphData.nodes.find(node => node.id === id)?.entity || null);
  }, [filteredGraphData.nodes, hasLoadedWorldMemory, presentationGraphReady]);
  useEffect(() => {
    if (!hasLoadedWorldMemory || !presentationGraphReady || selectionRestoring) return;
    rememberNeuralViewState(activeWorkspaceId, { requestKey: presentationRequestKey, selectedNodeId: selectedNode?.id || null, focusedClusterId, visibility: graphVisibilityMode, visualAffinities: showVisualAffinities });
  }, [activeWorkspaceId, presentationRequestKey, selectedNode, focusedClusterId, graphVisibilityMode, showVisualAffinities, hasLoadedWorldMemory, selectionRestoring, presentationGraphReady]);

  // Only called for a definitive refusal of the inspected record. A network
  // error keeps the map, as in Files. This is not an operator Hide preference.
  const retireRefusedRecord=(id:string)=>{
    if(activeWorkspaceIdRef.current!==activeWorkspaceId||graphSource!=='world-memory'||!selectedNode||
       graphNodeById.get(selectedNode.id)?.entity!==selectedNode)return;
    const key=selectedNode.id;
    if(!worldMemoryGraph.nodes.some(node=>node.nodeKey===key&&(node.metadata?.canonicalObjectId||node.id)===id))return;
    // A pending page, edge scan or snapshot must not put this record back.
    stopGraphLoading();
    forgetNeuralGraphWorkspace(activeWorkspaceId);
    setWorldMemoryGraph({
      nodes:worldMemoryGraph.nodes.filter(node=>node.nodeKey!==key),
      edges:worldMemoryGraph.edges.filter(edge=>edge.sourceNodeKey!==key&&edge.targetNodeKey!==key),
    });
    setWorldMemoryGraphMeta(meta=>({
      totalEligible:null,hasMore:true,requestKey:meta.requestKey,loadedQuery:meta.loadedQuery,
      queryFingerprint:meta.queryFingerprint,policyFingerprint:meta.policyFingerprint,
      loadedSelections:meta.loadedSelections,loadedNodeLimit:meta.loadedNodeLimit,loadedPageCount:meta.loadedPageCount,
    }));
    setWorldMemoryGraphFreshness('stale-revision');
    // Keep a previously completed Load all refresh bounded to its approved cap.
    setLoadAllRun(run=>run?.phase==='done'?{...run,total:run.total??worldMemoryGraph.nodes.length}:null);
    setSelectedNode(null);hoverPreview.clear();
    setLastGraphUpdate('Map needs a refresh');
    setFailedGraphLoad(null);
    setWorldMemoryError('This record is no longer available. Refresh the map to check the remaining records.');
  };
  // The inspector holds the current record from the active graph. A save
  // replaces it in place, and undo of a creation drops it altogether.
  useEffect(()=>{
    if(graphSource!=='world-memory'||!hasLoadedWorldMemory)return;
    setCurrentNode(current=>current?graphNodeById.get(current.id)?.entity||null:null);
  },[graphNodeById,graphSource,hasLoadedWorldMemory]);
  const lastEdit=useRef<string|undefined>(undefined);
  useEffect(()=>{
    if(pendingEdit||!inspectEdit||lastEdit.current===inspectEdit||!initialEntityId||!presentationGraphReady||!hasLoadedWorldMemory
      ||activeWorkspace?.rootObjectIds?.join('|')!==initialEntityId)return;
    const record=graphNodeById.get('object:'+initialEntityId);
    if(!record)return;
    lastEdit.current=inspectEdit;
    setSelectedConnection(null);
    setSelectedNode(record.entity);
  },[pendingEdit,inspectEdit,initialEntityId,activeWorkspace?.rootObjectIds,presentationGraphReady,hasLoadedWorldMemory,graphNodeById]);
  const isLargeGraph = filteredGraphData.nodes.length > 120 || filteredGraphData.links.length > 260;
  const useDetailedNodeObjects = graphSource === 'entity-db' && filteredGraphData.nodes.length <= 140;
  const useCompactNodeObjects = !useDetailedNodeObjects && filteredGraphData.nodes.length <= 2000;
  const visualAffinityLinkCount = useMemo(() => {
    let count = 0;
    for (const link of graphData.links) if (link.isVisualAffinity) count += 1;
    return count;
  }, [graphData.links]);

  const clusterInspectorOpen = neuralScope === 'entity' && activeNeuralTab === 'clusters' && showClusters;
  // Story (288 px) and Analysis (up to 480 px) sit beside the map only while the map keeps 360 px. On a narrower window
  // the panel opened last stays and the other closes, so the map never collapses to nothing (F-320).
  const lastSidePanel=useRef<'story'|'analysis'>('analysis');
  const closeStoryPanel=()=>{setActiveScopeTabs(current=>({...current,entity:'graph'}));setShowClusters(false);};
  const sidePanelsFit=()=>{const row=graphContainerElement?.closest('[data-neural-workspace]')?.parentElement;return !row||row.getBoundingClientRect().width>=288+480+360;};
  const toggleAnalysis=()=>{if(!isAnalysisOpen)lastSidePanel.current='analysis';setIsAnalysisOpen(!isAnalysisOpen);};
  useEffect(()=>{
    if(!(clusterInspectorOpen&&isAnalysisOpen&&!isMapOnly))return;
    const row=graphContainerElement?.closest('[data-neural-workspace]')?.parentElement;if(!row)return;
    const check=()=>{if(sidePanelsFit())return;if(lastSidePanel.current==='story')setIsAnalysisOpen(false);else closeStoryPanel();};
    check();const Observer=(ownerWindow as Window&{ResizeObserver?:typeof ResizeObserver}).ResizeObserver||ResizeObserver;
    const observer=new Observer(check);observer.observe(row);return()=>observer.disconnect();
  },[clusterInspectorOpen,isAnalysisOpen,isMapOnly,ownerWindow,graphContainerElement]);
  const clusterComputationActive=clusterInspectorOpen||isAnalysisOpen||focusedClusterId!==null;
  const clusters = useMemo(() => {
    if (!clusterComputationActive || !presentationGraphReady) return [];
    const entityById = new Map(filteredGraphData.nodes.map((node: any) => [String(node.id), node.entity as Entity]));
    return deriveNeuralClusters(filteredGraphData).map((cluster) => ({
      ...cluster,
      entities: cluster.nodeIds.map((id) => entityById.get(id)).filter((entity): entity is Entity => Boolean(entity)),
    })).filter((cluster) => cluster.entities.length > 1);
  }, [clusterComputationActive, filteredGraphData, presentationGraphReady]);
  const focusedCluster = clusters.find(cluster=>cluster.id===focusedClusterId);
  const detectedHaloCommunities=useHaloCommunities(showHalos&&presentationGraphReady,filteredGraphData);
  const haloCommunities=useMemo(()=>{
    if(!detectedHaloCommunities.length)return [];
    const typeById=new Map(filteredGraphData.nodes.map((node:any)=>[String(node.id),String(node.entity?.type||node.type||'other')]));
    const namedById=new Map(filteredGraphData.nodes.map((node:any)=>[String(node.id),{id:node.id,val:node.val,type:typeById.get(String(node.id)),caption:neuralNodeCaption(node)}]));
    return detectedHaloCommunities.map(community=>{
      const counts=new Map<string,number>();for(const id of community.nodeIds){const type=typeById.get(id)||'other';counts.set(type,(counts.get(type)||0)+1);}
      const dominant=[...counts.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||'other';
      return {...community,color:getNodeColor(dominant),name:communityName(community.nodeIds,namedById)};
    });
  },[detectedHaloCommunities,filteredGraphData]);
  const comparisonAnchorIds=useMemo(()=>{if(!activeWorkspace.selections?.length)return undefined;return filteredGraphData.nodes.filter(node=>activeWorkspace.selections!.some(selection=>selection.objectId?node.entity?.metadata?.canonicalObjectId===selection.objectId:selection.query?.startsWith('topic:')&&node.name?.toLocaleLowerCase()===neuralQueryLabel(selection.query).toLocaleLowerCase())).map(node=>String(node.id)).slice(0,8);},[activeWorkspace.selections,filteredGraphData.nodes]);
  const focusedStoryNodes=useMemo(()=>{if(!focusedCluster)return [];const ids=new Set(focusedCluster.nodeIds);return filteredGraphData.nodes.filter(node=>ids.has(String(node.id)));},[focusedCluster,filteredGraphData.nodes]);
  useEffect(()=>{if(hasLoadedWorldMemory && presentationGraphReady && filteredGraphData.nodes.length && focusedClusterId&&!focusedCluster)setFocusedClusterId(null);},[hasLoadedWorldMemory,presentationGraphReady,filteredGraphData.nodes.length,focusedClusterId,focusedCluster]);

  const activeStoryLead=useMemo(()=>focusedCluster?storyLead(focusedStoryNodes,focusedCluster.representativeNodeIds):undefined,[focusedCluster,focusedStoryNodes]);
  const analysisClusters=useMemo(()=>clusters.map(cluster=>({...cluster,nodeIds:cluster.nodeIds.map(id=>{
    const entity=graphNodeById.get(id)?.entity;return typeof entity?.metadata?.canonicalObjectId==='string'?entity.metadata.canonicalObjectId:id;
  })})),[clusters,graphNodeById]);
  // Inspect exactly the same relationships the map counts, including
  // explicit exclusions and Story focus. Preserve each assertion by ID.
  const visibleLinks=useMemo(()=>{
    if(!focusedCluster)return filteredGraphData.links;
    const ids=new Set(focusedCluster.nodeIds);
    return filteredGraphData.links.filter(link=>ids.has(normalizeGraphEndpoint(link.source)) && ids.has(normalizeGraphEndpoint(link.target)));
  },[focusedCluster,filteredGraphData.links]);
  const focusedStoryLinkCount=visibleLinks.length;
  const chosenId=selectedNode?.id || '';
  const selectedGraphConnections=useMemo(()=>chosenId ? visibleLinks.filter(link=>
    normalizeGraphEndpoint(link.source)===chosenId || normalizeGraphEndpoint(link.target)===chosenId
  ) : [],[visibleLinks,chosenId]);
  const readRelations=useCallback((start:number,end:number)=>selectedGraphConnections.slice(start,end).flatMap(link=>{
    const source=normalizeGraphEndpoint(link.source);
    const related=graphNodeById.get(source===chosenId?normalizeGraphEndpoint(link.target):source)?.entity;
    return related ? [{connection:link.connection,related}] : [];
  }),[selectedGraphConnections,graphNodeById,chosenId]);
  // An edited or undone assertion must not leave a retired connection card.
  // Reconcile only after all loaded edge pages settled, so a temporary first
  // page cannot close a still-eligible inspector.
  useEffect(()=>{
    if(graphSource!=='world-memory'||!hasLoadedWorldMemory||worldMemoryGraphMeta.connectionsIncomplete!==false)return;
    setSelectedConnection(current=>current?visibleLinks.find(link=>link.connection?.id===current.id)?.connection||null:null);
  },[visibleLinks,graphSource,hasLoadedWorldMemory,worldMemoryGraphMeta.connectionsIncomplete]);
  const analysisViewSnapshot=useMemo(()=>({
    ...neuralViewSnapshot(focusedCluster?focusedStoryNodes:filteredGraphData.nodes,focusedStoryLinkCount,clusters,worldMemoryGraphMeta.graphRevision||0,Boolean(worldMemoryGraphMeta.hasMore)),
    ...(worldMemoryGraphMeta.loadedQuery?{query:worldMemoryGraphMeta.loadedQuery}:{}),
    ...(activeWorkspace.selections?.length?{selectionLabels:activeWorkspace.selections.map(value=>value.label)}:{}),
  }),[focusedCluster,focusedStoryNodes,focusedStoryLinkCount,filteredGraphData.nodes,clusters,worldMemoryGraphMeta.graphRevision,worldMemoryGraphMeta.hasMore,worldMemoryGraphMeta.loadedQuery,activeWorkspace.selections]);
  const graphNodeCount = filteredGraphData.nodes.length;
  const graphLinkCount = filteredGraphData.links.length;
  const analysisPanelOpen = isAnalysisOpen && !isMapOnly;
  // Owner, 26 Nov 2026: "when a story is active, it pushes build and ... everything to the left. It even pushes the
  // camera controls to the left." Opening a record no longer moves the map, Build or the camera controls. The record
  // and connection inspectors float over the map, flush with its right edge (owner, 30 Nov 2026: "the card is not
  // aligned on the right"): they end above the camera row, the Build bar and the story timeline, measured from the
  // drawing itself. During a story on a wide screen the story reserves
  // the inspector's column for as long as it is open (neuralClusterStory.css), so choosing records never reflows it.
  const inspectorOpen = Boolean(transferMode || ((selectedNode || selectedConnection) && !analysisPanelOpen));
  // Map Only is the map and nothing else: its story inspector floats instead of reserving a column.
  const storyColumnReserved = Boolean(focusedCluster && !analysisPanelOpen && !isMapOnly);
  // At narrow sizes and in Map Only, preserve the full drawing and Build
  // controls. A story needs room for a readable source even before selection.
  const floatingReaderWidth = focusedCluster && !analysisPanelOpen && dimensions.width >= 660 &&
    (isMapOnly || ownerWindow.innerWidth < 1200)
    ? Math.max(300,Math.min(460,Math.round(dimensions.width * .37))) : 0;
  useLayoutEffect(() => {
    const drawing = graphContainerElement, host = drawing?.closest('.neural-map-stage')?.parentElement as HTMLElement | null | undefined;
    if (!drawing || !host || !inspectorOpen) return;
    const place = () => {
      const area = drawing.getBoundingClientRect(), frame = host.getBoundingClientRect();
      const camera = drawing.querySelector('.neural-camera-controls')?.getBoundingClientRect();
      const ceiling=area.top+480;
      const limit=camera?.height ? camera.top - 10 : area.bottom - 12;
      // A compact transfer temporarily occupies the stage, including
      // Build. Leave its geometry intact so closing restores the camera.
      const review=!!transferMode&&limit<ceiling;
      host.toggleAttribute('data-graph-review',review);
      const stage=drawing.closest<HTMLElement>('.neural-map-stage');
      if(stage)stage.inert=review;
      const floor=review?frame.bottom-12:limit;
      host.style.setProperty('--neural-overlay-bottom', Math.max(12, Math.round(frame.bottom - floor)) + 'px');
      host.style.setProperty('--neural-overlay-right', Math.max(12, Math.round(frame.right - area.right) + 12) + 'px');
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(drawing); observer.observe(host);
    return () => {
      observer.disconnect();
      host.removeAttribute('data-graph-review');
      const stage=drawing.closest<HTMLElement>('.neural-map-stage');
      if(stage)stage.inert=false;
      host.style.removeProperty('--neural-overlay-bottom');
      host.style.removeProperty('--neural-overlay-right');
    };
  }, [graphContainerElement, inspectorOpen, storyColumnReserved, transferMode]);
  // With labels on, the chosen record and what it connects to are named first.
  const canGroupRecords=!buildStats.nodes&&!wholeMemory&&!focusedCluster&&!comparisonAnchorIds?.length;
  const pairCanFit=canGroupRecords&&graphNodeCount>DETAILED_BATCH_NODE_LIMIT&&selectedConnection&&selectedConnection.source!==selectedConnection.target;
  const minimizedLink=pairCanFit&&dimensions.width<660&&fittedLink===selectedConnection.id;
  const closeConnection=()=>{
    setSelectedConnection(null);
    graphContainerElement?.querySelector<HTMLButtonElement>('.neural-area-return:not(:disabled):not(.neural-connection-restore)')?.focus({preventScroll:true});
  };
  const chosenCaptionIds=useMemo(()=>{
    if(!showNodeNames)return NO_CAPTIONS;
    if(selectedConnection)return [String(selectedConnection.source),String(selectedConnection.target)];
    if(!chosenId)return NO_CAPTIONS;
    const ids=new Set([chosenId]);
    for(const link of selectedGraphConnections){
      const source=normalizeGraphEndpoint(link.source);
      ids.add(source===chosenId?normalizeGraphEndpoint(link.target):source);
      if(ids.size===20)break;
    }
    return [...ids];
  },[chosenId,showNodeNames,selectedGraphConnections,selectedConnection]);
  // The legend names the kinds this map holds, not every kind there is.
  const legendTypes=useMemo(()=>{const held=new Set(filteredGraphData.nodes.map(node=>memoryGraphRecordType(String(node.entity?.type||node.type||''),node.entity?.metadata?.worldMemoryRecordType)));return (Object.keys(MEMORY_RECORD_TYPES) as MemoryRecordType[]).filter(type=>type!=='other'&&held.has(type));},[filteredGraphData.nodes]);
  const visibleCaptionNodeIds=useMemo(()=>showNodeNames?neuralCaptionNodeIds(filteredGraphData.nodes,filteredGraphData.links,[...(comparisonAnchorIds||NO_CAPTIONS),...chosenCaptionIds]):comparisonAnchorIds,[showNodeNames,filteredGraphData.nodes,filteredGraphData.links,comparisonAnchorIds,chosenCaptionIds]);
  // Analysis reads the scene the map draws, as Build does (F-316): any loaded map scopes it to its drawn records; an empty map reads all of Memory.
  const analysisMapObjectIds=useMemo(()=>activeWorkspace.cleared?[]:filteredGraphData.nodes.length?filteredGraphData.nodes.slice(0,200).map(node=>String(node.entity?.metadata?.canonicalObjectId||node.entity?.metadata?.worldMemoryNodeId||node.id)):undefined,[activeWorkspace.cleared,activeWorkspace.rootObjectIds,activeWorkspace.selections,activeWorkspace.excludedRecordIds,filteredGraphData.nodes]);
  const analysisProjection=useMemo(()=>analysisPanelOpen?analysisSourceProjection(filteredGraphData.nodes,filteredGraphData.links,legacyAnalysisRequested):{entities:EMPTY_ANALYSIS_ENTITIES,connections:EMPTY_ANALYSIS_CONNECTIONS},[analysisPanelOpen,filteredGraphData.nodes,filteredGraphData.links,legacyAnalysisRequested]);
  const analysisEntitiesOverride=analysisProjection.entities,analysisConnectionsOverride=analysisProjection.connections;
  // Analytical tabs are views over one loaded graph, not separate WebGL
  // documents. Keeping scope/tab out of the renderer identity preserves the
  // canvas, controls, and stable node coordinates while filters change.
  const graphPrivate=useAppStore(s=>s.privacyBlur);
  const rendererGraphIdentity = `${activeWorkspaceId}:${graphSource}`;
  const rendererDataRevision = `${worldMemoryGraphMeta.graphRevision ?? 0}:${worldMemoryGraphMeta.queryFingerprint ?? 'none'}:${worldMemoryGraphMeta.policyFingerprint ?? 'none'}`;
  const areaScopeKey=JSON.stringify([rendererGraphIdentity,rendererDataRevision,presentationRequestKey,neuralScope,graphVisibilityMode]);
  useLayoutEffect(()=>{setFittedLink(undefined);},[selectedConnection?.id,!!pairCanFit,areaScopeKey]);
  const transferViewKey=JSON.stringify([rendererGraphIdentity,rendererDataRevision,presentationRequestKey,graphVisibilityMode,
    focusedClusterId,neuralScope,memoryView,graphLoadGenerationRef.current]);
  const liveTransferView=useRef('');
  useLayoutEffect(()=>{
    liveTransferView.current=graphPrivate?'':transferViewKey;
    return ()=>{liveTransferView.current='';};
  },[transferViewKey,graphPrivate]);
  useEffect(()=>{
    if(memoryView!=='graph'||graphPrivate||!screenShown||!nativeWindowVisible||isMapOnly)setTransferMode(null);
  },[memoryView,graphPrivate,screenShown,nativeWindowVisible,isMapOnly]);
  const rendererLifecycle = useNeuralRendererLifecycle({
    element: graphContainerElement,
    size: dimensions,
    dataNodeCount: graphNodeCount+buildStats.nodes,
    dataLinkCount: graphLinkCount+buildStats.links,
    active: memoryView === 'graph',
    graphIdentity: rendererGraphIdentity,
    dataRevision: rendererDataRevision,
    graphRef: fgRef,
    disposeSceneObjects,
  });
  const onRendererEngineStop = rendererLifecycle.onEngineStop;
  const draftMergeConflicts = useMemo(() => {
    if (!draftEntities.length) return [];
    const committedByName = new Map(
      entities.map((entity) => [entity.name.trim().toLowerCase(), entity]),
    );
    return draftEntities
      .map((draft) => {
        const committed = committedByName.get(draft.name.trim().toLowerCase());
        return committed ? { draft, committed } : null;
      })
      .filter((entry): entry is { draft: typeof draftEntities[number]; committed: typeof entities[number] } => Boolean(entry));
  }, [draftEntities, entities]);
  const handleFocusCluster = (selected: NeuralCluster & {entities:Entity[]}) => {
    if(!focusedClusterId&&fgRef.current){const position=fgRef.current.cameraPosition(),target=(fgRef.current.controls?.() as {target?:unknown})?.target;if(finiteVector3(position)&&finiteVector3(target)){const pose={position:{x:position.x,y:position.y,z:position.z},target:{x:target.x,y:target.y,z:target.z}};storyOverviewCamera.current=pose;rememberNeuralViewState(activeWorkspaceId,{requestKey:presentationRequestKey,overviewCamera:pose});}}
    setFocusedClusterId(selected.id);
    setShowClusters(false);
    setActiveScopeTabs(current=>({...current,entity:'graph'}));

    const memberIds = new Set(selected.nodeIds);
    const lead = storyLead(filteredGraphData.nodes.filter(node => memberIds.has(String(node.id))), selected.representativeNodeIds);
    setSelectedNode(lead?.entity || null);
    hoverPreview.clear();
  };

  const handleResetView = useCallback(() => {
    pendingSelection.current = undefined; restoredCamera.current = undefined;
    setSelectedNode(null);
    setFocusedClusterId(null);
    if (fgRef.current&&!cameraLocked) {
      const overview = focusedClusterId ? storyOverviewCamera.current : undefined;
      const frame = neuralPresentationFrame(fgRef.current,filteredGraphData.nodes,dimensions.width,dimensions.height) || overview || neuralOverviewFrame(filteredGraphData.nodes, filteredGraphData.links, dimensions.width, dimensions.height,showNodeNames?fitNameRoom(dimensions.width):0,fitTopInset(graphContainerElement));
      if (frame) fgRef.current.cameraPosition(frame.position, frame.target, 500);
    }
  }, [cameraLocked, focusedClusterId, filteredGraphData.nodes, filteredGraphData.links, dimensions.width, dimensions.height,showNodeNames,graphContainerElement]);

  useEffect(() => {
    if (!cameraLocked || !fgRef.current) return;
    const pose = readNeuralMapCameraPose();
    if (!pose?.pos || !pose?.target) return;
    fgRef.current.cameraPosition(pose.pos, pose.target, 0);
  }, [cameraLocked, filteredGraphData.nodes.length]);

  useEffect(() => {
    // Migrate users out of the old persisted lock. A stale `1` previously made
    // rotate, pan, and zoom appear broken on every subsequent visit.
    try {
      window.localStorage.removeItem(NEURAL_MAP_CAMERA_LOCK_KEY);
    } catch {
      // Storage may be unavailable in privacy-restricted browser contexts.
    }
    setCameraLocked(false);
  }, []);

  const syncCameraControls = useCallback((locked = cameraLocked) => {
    const controls = fgRef.current?.controls?.();
    if (!controls) return false;
    if (!locked && controls.enabled === false) alignControlsTargetWithView(fgRef.current);

    // `enableNavigationControls` is applied by react-force-graph, but the
    // library can create or replace its internal control object after React's
    // first effect has already run. Synchronize every relevant flag together
    // so rotate, pan, and zoom cannot disagree with the visible lock state.
    controls.enabled = !locked;
    if ('enableRotate' in controls) controls.enableRotate = !locked;
    if ('enablePan' in controls) controls.enablePan = !locked;
    if ('enableZoom' in controls) controls.enableZoom = !locked;
    // OrbitControls handles pointer dragging more consistently than the
    // package's default TrackballControls (notably after a ForceGraph remount).
    // Keep movement smooth without changing the expected mouse bindings:
    // left-drag rotates, right-drag pans, and the wheel zooms.
    if ('enableDamping' in controls) controls.enableDamping = true;
    if ('dampingFactor' in controls) controls.dampingFactor = 0.08;
    if ('screenSpacePanning' in controls) controls.screenSpacePanning = true;
    controls.update?.();
    return true;
  }, [cameraLocked]);

  useEffect(() => {
    let retryTimer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      if (!syncCameraControls(cameraLocked)) {
        // ForceGraph initializes controls asynchronously on some browsers.
        // One bounded retry avoids both a frozen canvas and a polling loop.
        retryTimer = window.setTimeout(() => syncCameraControls(cameraLocked), 120);
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [cameraLocked, filteredGraphData.nodes.length, syncCameraControls]);

  const handleNodeHover = hoverPreview.hover;

  const toggleCameraLock = useCallback(() => {
    // Unlock: align the orbit target with the current view now, before React re-enables the
    // controls (the vendor does that when the prop changes, ahead of the frame below).
    if (cameraLocked) alignControlsTargetWithView(fgRef.current);
    setCameraLocked((current) => {
      const next = !current;
      if (next && fgRef.current) {
        const pos = fgRef.current.cameraPosition();
        const target = (fgRef.current.controls?.() as { target?: unknown } | null)?.target;
        if (finiteVector3(pos)) persistNeuralMapCameraPose(pos, finiteVector3(target) ? { x: target.x, y: target.y, z: target.z } : { x: 0, y: 0, z: 0 });
      }
      window.requestAnimationFrame(() => syncCameraControls(next));
      return next;
    });
  }, [syncCameraControls, cameraLocked]);

  // Once per loaded map: a saved camera left absurdly far from the records (owner, 11 Nov: maps
  // opened as a dot with no way to zoom back) is replaced by the normal overview frame.
  const lostCameraChecked = useRef('');
  const corpusReadSettled = loadAllRun?.phase === 'done' && !isLoadingConnections && !isLoadingWorldMemory
    && (!worldMemoryGraphMeta.hasMore || worldMemoryGraph.nodes.length >= graphNodeLimit);
  const handleGraphEngineStop = useCallback(() => {
    // The graph can replace its control instance while the layout engine warms
    // up. Re-apply the visible lock state once the final instance settles.
    syncCameraControls(cameraLocked);
    if (lostCameraChecked.current !== presentationRequestKey && fgRef.current && !cameraLocked && !focusedClusterId && filteredGraphData.nodes.length > 1) {
      lostCameraChecked.current = presentationRequestKey;
      // A saved layout that was laid out anew (neuralLayoutState.ts): the camera belonged to the old places.
      const replaced = neuralLayoutReplaced(restoredLayout.current) && restoredLayout.current?.requestKey === presentationRequestKey;
      if (replaced || cameraLostFromGraph(fgRef.current.cameraPosition(), filteredGraphData.nodes)) {
        const frame = replaced ? neuralSearchFrame(filteredGraphData.nodes,dimensions.width,dimensions.height,showNodeNames?fitNameRoom(dimensions.width)*.6:0,fitTopInset(graphContainerElement)) : neuralOverviewFrame(filteredGraphData.nodes, filteredGraphData.links, dimensions.width, dimensions.height);
        if (frame) fgRef.current.cameraPosition(frame.position, frame.target, 0);
      }
    }
    if(corpusReadSettled&&fitFirstCorpus.current===activeWorkspaceId&&filteredGraphData.nodes.length>5000){
      if(!cameraLocked&&!focusedClusterId&&fgRef.current&&!fgRef.current.arrangement?.active){
        if(fgRef.current.fitCorpus?.(0))fitFirstCorpus.current=undefined;
      }
    }
    const pending=pendingSearchFrame.current;
    if(pending&&pending.generation===graphLoadGenerationRef.current&&pending.workspaceId===activeWorkspaceId&&pending.requestKey===worldMemoryGraphMeta.requestKey&&!focusedClusterId&&fgRef.current){
      // The first view keeps the same clear room as Fit: names at the sides, the arrangement and type rows on top.
      const frame=neuralSearchFrame(filteredGraphData.nodes,dimensions.width,dimensions.height,showNodeNames?fitNameRoom(dimensions.width)*.6:0,fitTopInset(graphContainerElement),readerInset(graphContainerElement));
      if(frame){pendingSearchFrame.current=null;fgRef.current.cameraPosition(frame.position,frame.target,500);}
    }
    saveLayout();
    onRendererEngineStop();
  }, [corpusReadSettled,cameraLocked, onRendererEngineStop, syncCameraControls, saveLayout,activeWorkspaceId,worldMemoryGraphMeta.hasMore,worldMemoryGraph.nodes.length,graphNodeLimit,worldMemoryGraphMeta.requestKey,focusedClusterId,filteredGraphData.nodes,filteredGraphData.links,dimensions,presentationRequestKey,showNodeNames,graphContainerElement]);

  const lastNodeClick = useRef<{ id: string; at: number } | null>(null);
  const selectionNavigator=useMemo(()=>createSelectionNavigator(filteredGraphData),[filteredGraphData]);
  // A delayed single-click translation belongs to its graph and unlocked view.
  // Refresh, workspace/Story changes, locking or closing the inspector retire it.
  useLayoutEffect(()=>cancelSelectionPan,[selectionNavigator,activeWorkspaceId,cameraLocked,focusedClusterId,buildSceneActive,cancelSelectionPan]);
  const translateSelection=useCallback((id:string, fromList:boolean)=>{
    if(cameraLocked||focusedClusterId||!selectedNode||!fgRef.current||buildSceneActive)return;
    const engine=fgRef.current;
    const readPose=()=>{
      const position=engine.cameraPosition(),target=(engine.controls?.() as {target?:unknown})?.target;
      return finiteVector3(position)&&finiteVector3(target)?{position:{x:position.x,y:position.y,z:position.z},target:{x:target.x,y:target.y,z:target.z}}:undefined;
    };
    const pose=readPose();if(!pose)return;
    const from=selectedNode.id;
    const move=()=>{
      pendingSelectionPan.current=undefined;
      const current=readPose();
      if(fgRef.current!==engine||hoverPreview.moving()||!current||!sameSelectionPose(pose,current))return;
      const translated=selectionNavigator(from,id,current);
      if(translated)engine.cameraPosition(translated.position,translated.target,ownerWindow.matchMedia('(prefers-reduced-motion: reduce)').matches?0:520);
    };
    // Wait out the established double-click window only on the drawing. A
    // list/inspector selection is already unambiguous.
    if(fromList)move();else pendingSelectionPan.current=setTimeout(move,450);
  },[cameraLocked,focusedClusterId,selectedNode,fgRef,buildSceneActive,hoverPreview.moving,selectionNavigator,ownerWindow]);
  const handleNodeClick = useCallback((node: any, origin?: 'area'|'inspector') => {
    // A click that lands while the camera moves (a drag, a wheel turn, the glide after them) only stops the camera.
    // A button in the area list chooses an explicit record even just after a wheel turn.
    // It never counts towards a double click on the drawing.
    const fromList = origin === 'area' || origin === 'inspector';
    if (!fromList && hoverPreview.moving()) return;
    if (fromList) fitFirstCorpus.current = undefined;
    const id = String(node.id), now = performance.now();
    const again = !fromList && lastNodeClick.current?.id === id && now - lastNodeClick.current.at < 450;
    lastNodeClick.current = fromList ? null : { id, at: now };
    setSelectedNode(node.entity);
    if(focusedCluster?.nodeIds.includes(id))return;
    if(focusedClusterId)setFocusedClusterId(null);
    // Only an intentional selection across distant disconnected parts of this
    // map translates its view. A double click keeps its explicit close-up.
    if (!again) {translateSelection(id,fromList);return;}
    // Aim at node from outside it
    const distance = 40;
    const x = Number(node.x) || 0;
    const y = Number(node.y) || 0;
    const z = Number(node.z) || 0;
    const radius = Math.hypot(x, y, z);
    const camera = radius > 0.001
      ? { x: x * (1 + distance / radius), y: y * (1 + distance / radius), z: z * (1 + distance / radius) }
      : { x: distance, y: distance * 0.35, z: distance };

    // A locked camera stays where the operator locked it; the node is still selected.
    if (fgRef.current && !cameraLocked) {
      fgRef.current.cameraPosition(
        camera,
        { x, y, z },
        ownerWindow.matchMedia('(prefers-reduced-motion: reduce)').matches?0:900
      );
    }
  }, [fgRef,focusedClusterId,focusedCluster,cameraLocked,hoverPreview.moving,translateSelection,setSelectedNode,ownerWindow]);

  const inspectNodeById=(id:string)=>{
    const node=graphNodeById.get(id);
    if(node){
      // Related records can be inspected during a Story without leaving its layout.
      if(focusedClusterId)setSelectedNode(node.entity);else handleNodeClick(node,'inspector');
      return;
    }
    const entity=entities.find(entity=>entity.id===id);
    if(entity)setSelectedNode(entity);
  };

  useEffect(() => () => disposeSceneObjects(), [disposeSceneObjects]);

  const handleRecoveryNeeded = useCallback(() => rendererLifecycle.requestRecovery('scene-empty'), [rendererLifecycle.requestRecovery]);
  const inspectConnection = useCallback((connection:Connection) => {
    cancelSelectionPan();
    pendingSelection.current = undefined;
    lastNodeClick.current = null;
    hoverPreview.clear();
    setCurrentNode(null);
    setSelectedConnection(connection);
  }, [hoverPreview.clear,cancelSelectionPan]);
  const handleLinkClick = useCallback((link: unknown) => {
    const connection = (link as {connection?:Connection})?.connection;
    if (connection) inspectConnection(connection);
  }, [inspectConnection]);
  const fitWholeMap = ()=>{if(fgRef.current?.fitCorpus?.(400))return;const frame=(graphNodeCount>5000&&!fgRef.current?.arrangement?.active
    ?neuralCorpusFrame(filteredGraphData.nodes,dimensions.width,dimensions.height,fitTopInset(graphContainerElement),
      dimensions.width<1080?60:0,readerInset(graphContainerElement)):undefined)||neuralPresentationFrame(fgRef.current,filteredGraphData.nodes,dimensions.width,dimensions.height,showNodeNames?fitNameRoom(dimensions.width):0,fitTopInset(graphContainerElement),readerInset(graphContainerElement))||neuralSearchFrame(filteredGraphData.nodes,dimensions.width,dimensions.height);if(frame)fgRef.current?.cameraPosition(frame.position,frame.target,400);};

  // An arrangement the operator chose stays readable: the camera goes along with the records when some would land outside
  // the part of the stage that is free, or the map would end up small. A locked camera, and a view that shows it all, stay.
  const frameArrangement = (places:readonly {x:number;y:number;z:number}[])=>{
    if(cameraLocked)return;
    const frame=neuralArrangementFrame(fgRef.current?.camera?.(),places,dimensions.width,dimensions.height,Math.max(48,showNodeNames?fitNameRoom(dimensions.width):0),fitTopInset(graphContainerElement)+20);
    if(frame)fgRef.current?.cameraPosition(frame.position,frame.target,GLIDE_MS);
  };

  const handleZoom = useCallback((inOut: 'in' | 'out') => {
    if (!fgRef.current) return;
    const currentPos = fgRef.current.cameraPosition();
    if (!finiteVector3(currentPos)) {
      handleRecoveryNeeded();
      return;
    }
    if(cameraLocked)return;
    const target=(fgRef.current.controls?.() as {target?:{x:number;y:number;z:number}})?.target;
    const center=finiteVector3(target)?target:{x:0,y:0,z:0};
    const factor = inOut === 'in' ? 0.7 : 1/0.7;
    fgRef.current.cameraPosition(
      { x: center.x+(currentPos.x-center.x)*factor, y: center.y+(currentPos.y-center.y)*factor, z: center.z+(currentPos.z-center.z)*factor },
      center,
      250
    );
  }, [handleRecoveryNeeded,cameraLocked]);

  useEffect(() => () => {
    importControllerRef.current?.abort();
    fileReadGenerationRef.current += 1;
    fileReadControllerRef.current?.abort();
  }, []);

  const closeImportModal = () => {
    importControllerRef.current?.abort();
    importControllerRef.current = null;
    fileReadGenerationRef.current += 1;
    fileReadControllerRef.current?.abort();
    fileReadControllerRef.current = null;
    setIsImporting(false);
    setIsReadingImportFiles(false);
    setShowImportModal(false);
    if (neuralScope === 'entity' && activeScopeTabs.entity === 'staging') {
      setActiveScopeTabs((current) => ({ ...current, entity: 'graph' }));
      setShowClusters(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    fileReadGenerationRef.current += 1;
    const generation = fileReadGenerationRef.current;
    fileReadControllerRef.current?.abort();
    const controller = new AbortController();
    fileReadControllerRef.current = controller;
    const ownsRead = () => fileReadGenerationRef.current === generation && !controller.signal.aborted;
    setIsReadingImportFiles(true);
    setImportError('');
    try {
      const hasBinaryFiles = files.some((file) => !isNeuralImportTextFile(file));
      const uploadLimits = hasBinaryFiles
        ? await fetchUploadLimits(controller.signal)
        : { jsonBodyLimitBytes: Number.MAX_SAFE_INTEGER };
      const result = await readNeuralImportSelection({
        files,
        currentText: importText,
        existingFiles: uploadedFiles,
        jsonBodyLimitBytes: uploadLimits.jsonBodyLimitBytes,
        signal: controller.signal,
      });
      if (!ownsRead()) return;
      setImportText(result.text);
      setUploadedFiles(result.files);
      if (result.errors.length > 0) {
        setImportError(`Skipped ${result.errors.length} file(s): ${result.errors.join('; ')}`);
      }
    } catch (error) {
      if (!ownsRead()) return;
      setImportError(error instanceof Error ? error.message : 'The selected files could not be read.');
    } finally {
      if (ownsRead()) {
        if (fileReadControllerRef.current === controller) fileReadControllerRef.current = null;
        setIsReadingImportFiles(false);
      }
    }
  };

  const handleImport = async () => {
    if (!importText.trim() && uploadedFiles.length === 0) return;
    if (isImporting || isReadingImportFiles) return;
    setIsImporting(true);
    setImportError('');
    importControllerRef.current?.abort();
    const importController = new AbortController();
    importControllerRef.current = importController;
    const importWasCancelled = () => importController.signal.aborted || importControllerRef.current !== importController;
    if (importText.trim().startsWith('{')) {
      try {
        const workspaceBundle = JSON.parse(importText);
        if (workspaceBundle?.kind === 'neural-map-workspace') {
          const setup = readNeuralSetup(workspaceBundle);
          const imported: NeuralWorkspace = { ...createNeuralWorkspace(), ...setup.workspace, graphSource: 'world-memory' };
          const workspaces = [...neuralWorkspaces, imported];
          if (buildWorkspaceHandle.current?.prepareLeave() === false) { setIsImporting(false); return; }
          invalidateNeuralGraphAsyncWork('Imported workspace requires current evidence.');
          rememberActiveWorkspaceGraph();
          rememberNeuralViewState(imported.id, { ...setup.view, requestKey: neuralWorkspaceGraphRequestKey(imported) });
          setNeuralWorkspaces(workspaces);
          setActiveWorkspaceId(imported.id);
          restoreWorkspacePresentation(imported);
          setWorkspaceNameDraft(imported.name);
          setNeuralScope(imported.scope);
          setActiveScopeTabs(imported.tabs);
          setGraphSource('world-memory');
          setSearchQuery(imported.searchQuery);
          setWorldMemoryGraph({ nodes: [], edges: [] });
          setWorldMemoryGraphMeta({ totalEligible: null, hasMore: false });
          setHasLoadedWorldMemory(false);
          if (!imported.cleared) setSourceFilterVersion(value => value + 1);
          persistNeuralWorkspaces(workspaces, imported.id);
          setImportText('');
          setUploadedFiles([]);
          setIsImporting(false);
          const entityDatabase = workspaceBundle.version === 1 ? workspaceBundle.entityDatabase : undefined;
          if (entityDatabase && Array.isArray(entityDatabase.entities)) {
            useEntityStore.getState().stageDrafts(entityDatabase.entities, Array.isArray(entityDatabase.connections) ? entityDatabase.connections : []);
            setActiveScopeTabs(current => ({ ...current, entity: 'staging' }));
            setNeuralScope('entity');
            setImportError('Imported legacy Entity DB records are staged for review. Approve the drafts to add them to Unified Memory.');
          } else setShowImportModal(false);
          return;
        }
        if (workspaceBundle?.version === 1 && Array.isArray(workspaceBundle.sources) && Array.isArray(workspaceBundle.nodes) && Array.isArray(workspaceBundle.edges)) {
          const importedSourceIds = retainedBundleSources(workspaceBundle.sources);
          if (buildWorkspaceHandle.current?.prepareLeave() === false) { setIsImporting(false); return; }
          const result = await intelRuntimeClient.importWorldMemoryBundle(workspaceBundle, {
            replace: false,
            defaultDatasetId: `neural-import-${Date.now()}`,
          });
          if (importWasCancelled()) return;
          invalidateNeuralGraphAsyncWork('Imported sources require current evidence.');
          rememberActiveWorkspaceGraph();
          const imported = createNeuralWorkspace(`Imported Memory ${neuralWorkspaces.length + 1}`, true);
          imported.sourceIds = importedSourceIds;
          imported.searchQuery = '';
          const workspaces = [...neuralWorkspaces, imported];
          restoreWorkspacePresentation(imported);
          setNeuralWorkspaces(workspaces);
          setActiveWorkspaceId(imported.id);
          setWorkspaceNameDraft(imported.name);
          setNeuralScope('entity');
          setActiveScopeTabs(imported.tabs);
          setGraphSource('world-memory');
          setSearchQuery('');
          setWorldMemoryGraph({ nodes: [], edges: [] });
          setWorldMemoryGraphMeta({ totalEligible: null, hasMore: false });
          setHasLoadedWorldMemory(false);
          setSourceFilterVersion(value => value + 1);
          persistNeuralWorkspaces(workspaces, imported.id);
          setImportText('');
          setUploadedFiles([]);
          setImportError(`Imported ${result.imported.sources} Unified Memory source${result.imported.sources === 1 ? '' : 's'} into an isolated map.`);
          setIsImporting(false);
          setShowImportModal(false);
          return;
        }
      } catch (error) {
        const parsed = (() => {
          try { return JSON.parse(importText); } catch { return null; }
        })();
        if (parsed?.kind === 'neural-map-workspace' || (parsed?.version === 1 && Array.isArray(parsed?.sources))) {
          setImportError(error instanceof Error ? error.message : 'The Neural Map or Unified Memory bundle could not be imported.');
          setIsImporting(false);
          return;
        }
      }
    }
    try {
      if (importText.trim().startsWith('{')) {
        const data = JSON.parse(importText);
        if (data.osintMappingProject || data.pins || data.locations || data.markers || data.places) {
          try {
            const { normalizeOsintMappingProject, osintMappingProjectToWorldMemoryPackets } = await import('../runtime/analysis/osintMappingLayer');
            if (importWasCancelled()) return;
            const project = normalizeOsintMappingProject(data.osintMappingProject || data);
            const packets = osintMappingProjectToWorldMemoryPackets(project);
            for (const packet of packets) {
              if (importWasCancelled()) return;
              await intelRuntimeClient.ingestWorldMemory(packet);
            }
            if (importWasCancelled()) return;
            setImportText('');
            setUploadedFiles([]);
            setIsImporting(false);
            setGraphSource('world-memory');
            await loadWorldMemoryGraph({ query: project.title || searchQuery || undefined });
            return;
          } catch (osintError) {
            if (importWasCancelled()) return;
            const message = osintError instanceof Error ? osintError.message : 'OSINT mapping import failed';
            console.error('OSINT mapping import failed:', osintError);
            setImportError(`OSINT mapping import failed: ${message}`);
            setIsImporting(false);
            return;
          }
        }
        if (data.entities && Array.isArray(data.entities)) {
          if (importWasCancelled()) return;
          useEntityStore.getState().stageDrafts(data.entities, data.connections || []);
          void import('../../unified-memory/runtime/worldMemoryIngestBridge').then(({ queueWorldMemoryIngest }) => {
            if (importWasCancelled()) return;
            queueWorldMemoryIngest({
              title: 'Neural Map import staging batch',
              sourceApp: 'neural-map',
              sourceKind: 'file_import',
              scopeKey: neuralScope,
              text: JSON.stringify({
                entityCount: data.entities.length,
                connectionCount: Array.isArray(data.connections) ? data.connections.length : 0,
                scope: neuralScope,
                tab: activeNeuralTabConfig.id,
              }, null, 2),
              tags: ['neural-map', 'import', neuralScope],
              metadata: { importKind: 'json', stagedAt: Date.now() },
            });
          });
        } else {
          throw Error('A recognized Neural map JSON bundle is required.');
        }
        setImportText('');
        setUploadedFiles([]);
        setIsImporting(false);
        void loadWorldMemoryGraph({ query: searchQuery || undefined, silent: true });
        return;
      }
    } catch {
      // Map bundles stay a local structured import. Arbitrary files and model
      // parsing belong to Analytics, with retained originals and reviewed evidence.
    }
    setImportError('External files and AI parsing now live in Analytics. Inputs and existing drafts are retained.');
    setIsImporting(false);

  };


  const graphUpdate=buildSceneActive&&!hasLoadedWorldMemory?'':lastGraphUpdate;

  // Record counts sit beside Load in the first row; a map-only popout has no first row, so there
  // they stay in the view row. One element, rendered in one place.
  // A Build scene with no map records (a capture or an object build on an empty map) is drawn by the Build renderer;
  // the graph engine has nothing to lay out, so its "initializing" state must not read as "building layout".
  const shortStage = dimensions.height < 430;
  const buildOnlyScene = buildSceneActive && filteredGraphData.nodes.length === 0;
  const loadedNodes = focusedCluster && !buildSceneActive ? focusedStoryNodes.length : graphNodeCount;
  const loadedLinks = buildSceneActive ? graphLinkCount : focusedStoryLinkCount;
  const mapCount = (count:number) => count >= 10_000 ? count.toLocaleString() : String(count);
  const linksLimited = limitedLinks !== undefined && limitedLinks < loadedLinks;
  const headerStats = (
    <div className="neural-header-stats" hidden={memoryView!=='graph'} title={graphUpdate||undefined}>
            <div>
              {/* 4 Dec 2026: map records and Build's generated nodes are counted apart (the header showed 96 + 93 = 189). */}
              <div><span>{loadedNodes===1?'Node':'Nodes'}</span><b>{mapCount(loadedNodes)}</b></div>
              {linksLimited ? <div role="status" title="Some loaded links are outside the current drawing. Narrow the map to inspect them.">
                <span>links drawn</span><b>{limitedLinks.toLocaleString()} of {loadedLinks.toLocaleString()}</b>
              </div> : <div><span>{loadedLinks===1?'Link':'Links'}</span><b>{mapCount(loadedLinks)}</b></div>}
              {buildSceneActive&&<div data-testid="neural-build-count" hidden={!buildStats.nodes} title="Nodes and links the Build construct drew. Records on the map are counted above."><span>Build</span><b>{buildStats.nodes.toLocaleString()} · {buildStats.links.toLocaleString()}</b></div>}
              <div data-testid="neural-renderer-status" data-quiet={buildOnlyScene||(filteredGraphData.nodes.length===0&&!isLoadingWorldMemory)||rendererLifecycle.health.status==='ready'?'true':undefined}><span>{rendererLifecycle.health.status==='initializing'?'':'Renderer'}</span><b>{buildOnlyScene ? 'Build scene' : filteredGraphData.nodes.length === 0 && !buildStats.nodes && !isLoadingWorldMemory
              ? 'idle'
              : rendererLifecycle.health.status === 'waiting-for-data'
                ? 'waiting for data'
                // Data arrival and renderer readiness are separate milestones.
                // A bare "initializing" next to a populated node count reads as
                // a stall; naming the phase shows the graph already has data.
                : rendererLifecycle.health.status === 'initializing'
                  ? 'building layout'
                  : rendererLifecycle.health.status}</b></div>
              {visualAffinityLinkCount > 0 && <div><span>Mesh</span><b>{visualAffinityLinkCount}</b></div>}
              {graphSource === 'entity-db' && <div><span>Staged</span><b>{draftEntities.length}</b></div>}
              {inferredLinksCapped && graphSource === 'entity-db' && <div><span>Links</span><b>Capped</b></div>}
            </div>
          </div>
  );
  return (
    <div data-neural-layout={tacticalLayout} className="neural-map-shell liquid-app-scope flex h-full flex-col font-sans text-(--ge-ink)">
      {layerEdit&&layerEditOpen&&<Suspense fallback={null}><LayerEditWorkspace launch={layerEdit} onClose={()=>{
        setLayerEditOpen(false);
        // The window opened for this edit becomes an ordinary Neural Map window: its title and data no longer name the layer.
        const app=useAppStore.getState(),same=(data:any)=>data?.layerEdit?.layer===layerEdit.layer&&JSON.stringify(data.layerEdit.bbox)===JSON.stringify(layerEdit.bbox);
        const owner=app.windows.find(window=>window.type==='neural-map'&&same(window.data));
        if(owner){const {layerEdit:_closed,...data}=owner.data||{};app.updateWindow(owner.id,{title:'Neural Map',data});}
      }}/></Suspense>}
      {multiSearch&&<Suspense fallback={null}><NeuralComparePanel initial={visibleWorkspaceSelections} sourceIds={activeWorkspace.isIsolated&&activeWorkspace.sourceIds.length?activeWorkspace.sourceIds:undefined} provenance={activeWorkspace.provenance} busy={isLoadingWorldMemory} error={worldMemoryError} onClose={()=>setMultiSearch(false)} onReviewIdentity={query=>{setPersonReviewQuery(query);setMultiSearch(false);setMemoryView('catalog');}} onApply={selections=>{setSearchQuery('');setSelectedNode(null);setIsNeuralSearchFocused(false);void loadWorldMemoryGraph({selections,frame:true}).then(loaded=>{if(loaded)setMultiSearch(false);});}}/></Suspense>}

      <div className={`neural-map-header ge-side-surface shrink-0 z-10 ${isMapOnly ? 'is-map-only' : isControlsOnly ? 'hidden' : ''}`}>
        {/* One row (owner, 18 Dec 2026: "minimal headers/menus"): the map, its search, what opens beside it, and three menus.
            Counts and loading sit on the map itself; how the map is drawn is in View; occasional actions are in Map tools. */}
        <div className="neural-bar">
          {!isMapOnly&&memoryView!=='graph'&&<button type="button" className="ge-side-button neural-bar-button" onClick={openMapView}><ArrowLeft size={14} aria-hidden="true"/><span>Back to map</span></button>}
          {!isMapOnly&&<div className="neural-workspace-control">
            {isRenamingWorkspace ? (
              <form className="flex items-center gap-1" onSubmit={(event) => { event.preventDefault(); saveWorkspaceName(); }}>
                    <input
                      autoFocus
                      aria-label="Neural Map workspace name"
                      value={workspaceNameDraft}
                      maxLength={80}
                      onChange={(event) => setWorkspaceNameDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          setWorkspaceNameDraft(activeWorkspace?.name || 'Investigation');
                          setIsRenamingWorkspace(false);
                        }
                      }}
                      className="ge-field"
                    />
                    <button type="submit" className="rounded-lg p-1.5 text-[#9fc3e0] hover:[background:var(--ge-inset)]" title="Save workspace name">
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </form>
            ) : (
              <MapPicker maps={neuralWorkspaces.map(workspace=>({id:workspace.id,name:workspace.name,shown:workspaceLabels.get(workspace.id)||workspace.name}))} activeId={activeWorkspaceId} onSwitch={id=>switchNeuralWorkspace(id)} onRename={renameWorkspace} onDelete={deleteWorkspace}/>
            )}
            <button type="button" onClick={createWorkspace} className="ge-side-button neural-bar-button is-icon" title="Create a separate analytical map" aria-label="Create a separate analytical map"><Plus size={14} aria-hidden="true"/></button>
            {workspaceDeleteArmed===activeWorkspaceId&&<WorkspaceDeleteDialog name={activeWorkspace?.name||'Untitled map'} onCancel={()=>setWorkspaceDeleteArmed(null)} onDelete={deleteActiveWorkspace}/>}
          </div>}
          {!isMapOnly&&<div className="neural-bar-search">
            <div className="neural-search-entry"><div className="neural-search-box" onFocus={()=>setIsNeuralSearchFocused(true)} onBlur={(event)=>{if(!(isNode(event.relatedTarget)&&event.currentTarget.contains(event.relatedTarget)))setIsNeuralSearchFocused(false);}}>
              <UnifiedSearch
                host="neural-map"
                className="neural-unified-search"
                ariaLabel="Search Neural Map entities, relationships, and evidence"
                placeholder="People or topics"
                inputTestId="neural-map-search-input"
                listId="neural-map-search-suggestions"
                listLabel="Topics and retained records"
                maxLength={200}
                value={neuralQueryLabel(searchQuery)}
                onChange={(next)=>{setNeuralSearchActiveIndex(-1);if(!next.trim())clearNeuralSearch();else{setSearchQuery(next);setIsNeuralSearchFocused(true);}}}
                leading={<><button type="button" className="neural-search-compare" aria-label="Select multiple records and topics" aria-pressed={multiSearch} title="Select up to eight records, locations, topics or text filters, then show their recorded connections" onMouseDown={event=>event.preventDefault()} id="neural-compare-toggle" aria-haspopup="dialog" onClick={()=>{setShowSourceFilter(false);setIsNeuralSearchFocused(false);setMultiSearch(value=>!value);}}><GitCompareArrows size={15} aria-hidden="true"/><span className="sr-only">Compare</span></button>{topicSearch&&<span className="neural-search-mode">{isPlaceQuery(searchQuery)?'Place':searchQuery.startsWith('topic:')?'Topic':'Text'}</span>}</>}
                memoryResults={false}
                submitRow={false}
                showClear={false}
                closeOnBlur
                hostBusy={discovery.loading}
                footerNote={isPlaceQuery(searchQuery)?'Use place:Cuba to include cities or place-exact:Cuba for country-level references only.':discovery.failed?'Full Memory search is unavailable. Showing loaded-map matches.':discovery.data.hasMore?'Showing a bounded preview. Choose a topic or refine your search.':'Enter shows all text matches. For reporting by area, try place:Cuba.'}
                groups={()=>[{id:'discovery',label:discovery.loading?'People, topics & articles · searching Memory…':'People, topics & articles',items:discoveryOptions.map((option,index)=>({
                  id:option.key,
                  label:option.text?`Show all matches for “${option.text}”`:option.topic?.label||option.record?.label||option.node!.name,
                  detail:isPlaceQuery(option.text)?'Press Enter to show articles by reported place':option.text?'Press Enter · keep your exact search words':option.topic?('Recorded classifications'+(option.topic.related.length?' · includes '+option.topic.related.slice(0,3).join(', ')+(option.topic.related.length>3?` and ${option.topic.related.length-3} more`:''):'')):option.record?neuralMatchBasis(option.record.basis,option.record.kind):neuralNodeSearchContext(option.node,debouncedSearchQuery)||'Loaded-map match',
                  badge:option.text?'All matches':option.topic?'Topic':option.record?(option.record.kind==='evidence'?'Article':memoryRecordFallbackLabel(option.record)):option.node?.entity?.type||'Record',
                  icon:option.topic?<Filter size={16}/>:<Database size={16}/>,
                  memoryId:option.record?.id||(option.node?.id.startsWith('object:')?option.node.id.slice(7):undefined),
                  onSelect:()=>selectNeuralSearchSuggestion(index),
                }))}]}
                onSubmit={()=>{const textIndex=discoveryOptions.findIndex(option=>option.key==='text-query');if(textIndex>=0)selectNeuralSearchSuggestion(textIndex);}}
              />
            </div>
            {Boolean(searchQuery || worldMemoryGraphMeta.loadedQuery || activeWorkspace.loadedGraphQuery || activeWorkspace.selections?.length || activeWorkspace.rootObjectIds?.length) && <button type="button" className="neural-search-clear" aria-label="Clear Neural Map search" title="Clear search and person selections; keep explicit source filters" onClick={clearNeuralSearch}><X size={14}/></button>}</div>
          </div>}
          <div className="neural-bar-actions" role="group" aria-label="Map panels">
            {memoryView==='graph'&&<button type="button" className="ge-side-button neural-bar-button" aria-label="Filter records" title={`Filter: choose which apps, sources, topics and keywords the map reads${activeWorkspace.excludedRecordIds?.length?` (${activeWorkspace.excludedRecordIds.length} records hidden)`:''}`} ref={filterButtonRef} onClick={()=>{setMultiSearch(false);setSelectedNode(null);setShowSourceFilter(true);setNodeStudioOpen(false);}}><Filter size={14} aria-hidden="true"/><span>Filter</span></button>}
            {/* The hidden records are said once, with their way back, in the toolbar's own row. */}
            {memoryView==='graph'&&Boolean(activeWorkspace.excludedRecordIds?.length)&&<button type="button" className="ge-side-button neural-bar-button neural-show-hidden" aria-label="Show all hidden records" title="Show the hidden records again" onClick={()=>updateRecordExclusions([])}><span>{activeWorkspace.excludedRecordIds!.length.toLocaleString()} hidden</span><X size={12} aria-hidden="true"/></button>}
            {!isMapOnly&&<button type="button" onClick={openAppDataBrowser} aria-label="Browse library" aria-pressed={memoryView==='catalog'} title="Library: browse and search every record in Unified Memory" className="ge-side-button neural-bar-button"><LibraryIcon size={14} aria-hidden="true"/><span>Library</span></button>}
            {!isMapOnly&&memoryView==='graph'&&<button type="button" onClick={() => {
              activateNeuralScope('entity');
              if(!clusterInspectorOpen)lastSidePanel.current='story';
              setActiveScopeTabs(current=>({...current,entity:clusterInspectorOpen?'graph':'clusters'}));
              setShowClusters(!clusterInspectorOpen);
            }} aria-expanded={clusterInspectorOpen} aria-controls="neural-map-cluster-inspector" title="Story: read the map's clusters as stories, with each story's publications in date order" className="ge-side-button neural-bar-button"><GitBranch size={14} aria-hidden="true"/><span>Story</span></button>}
            {!isMapOnly&&memoryView==='graph'&&<button type="button" onClick={toggleAnalysis} aria-expanded={isAnalysisOpen} aria-controls="neural-map-analysis-panel" title="Analysis: ask questions about the records on this map" className="ge-side-button neural-bar-button"><Brain size={14} aria-hidden="true"/><span>Analysis</span></button>}
            {memoryView==='graph'&&<NeuralViewPanel>{closeView=><>
              <label className="neural-view-field"><span>Show</span><select aria-label="Records shown on the map" className="ge-field" value={graphVisibilityMode} title="Search still checks the whole loaded map." onChange={event=>setGraphVisibilityMode(event.target.value as NeuralGraphVisibilityMode)}>{GRAPH_VISIBILITY_OPTIONS.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
              <p className="neural-view-note">{GRAPH_VISIBILITY_OPTIONS.find(option=>option.id===graphVisibilityMode)?.description}</p>
              <label className="neural-view-field"><span>Up to</span><select
                aria-label="Neural Map node load limit"
                title="Maximum visible nodes. Raising the cap automatically loads more matching records; smaller views reuse loaded records."
                value={graphNodeLimit}
                onChange={(event) => {
                  const nextLimit = Math.min(MAX_GRAPH_NODE_LIMIT, Math.max(1, Number(event.target.value) || DEFAULT_GRAPH_NODE_LIMIT));
                  // A cap chosen by hand ends a Load all run; it keeps what loaded.
                  if(loadAllActive)stopGraphLoading();
                  applyGraphNodeLimit(nextLimit);
                  if ((!hasLoadedWorldMemory && !isLoadingWorldMemory) || nextLimit<=worldMemoryGraph.nodes.length) return;
                  // A replacement read returns at most 1,200 records. For a
                  // larger loaded set, continue its cursor or reuse all of it.
                  if (hasLoadedWorldMemory && worldMemoryGraph.nodes.length>=1200) {
                    if ((!isLoadingWorldMemory || loadAllActive) && worldMemoryGraphMeta.nextCursor)
                      void loadWorldMemoryGraph({append:true,cursor:worldMemoryGraphMeta.nextCursor,nodeLimit:nextLimit,frame:false});
                    return;
                  }
                  void loadWorldMemoryGraph({nodeLimit:nextLimit,frame:false,query:worldMemoryGraphMeta.loadedQuery,selections:activeWorkspace.selections});
                }}
                className="ge-field"
              >
                {GRAPH_NODE_LIMIT_OPTIONS.map((limit) => <option key={limit} value={limit}>{limit.toLocaleString()}</option>)}
              </select></label>
              {visualAffinityLinkCount > 0 && (neuralScope === 'entity' || neuralScope === 'appdata') && (
              <button
                type="button"
                aria-pressed={showVisualAffinities}
                onClick={() => setShowVisualAffinities((value) => !value)}
                className="ge-btn ge-btn-small"
                title="Visual affinities are exploratory hints, never factual relationships"
              >
                Affinities {showVisualAffinities ? 'On' : 'Off'}
              </button>
            )}
              <div className="neural-view-list" role="group" aria-label="Map display">
                <NeuralViewToggle label="Labels" on={showNodeNames} icon={<Tag aria-hidden="true"/>} title="Labels: show record names where they fit. Larger maps prioritize up to 140 visible records." onChange={()=>setShowNodeNames(value=>!value)}/>
                <NeuralViewToggle label="Clusters" on={showHalos} icon={<CircleDashed aria-hidden="true"/>} title="Clusters: shade groups of closely linked records, coloured by their most common type" onChange={()=>setShowHalos(value=>!value)}/>
                <NeuralViewToggle label="Legend" on={showLegend} icon={<Shapes aria-hidden="true"/>} title={`Legend: ${showLegend?'hide':'show'} which colour and mark each record type uses`} onChange={()=>setShowLegend(value=>!value)}/>
                <NeuralViewToggle label="Whole Memory" on={wholeMemory} icon={<MapIcon aria-hidden="true"/>} title="Whole Memory: explore every record in Unified Memory, placed by meaning and streamed as you move. The loaded map returns when you switch it off." onChange={()=>setWholeMemory(value=>!value)}/>
                <NeuralViewToggle label="Build bar" on={buildVisible} icon={<Boxes aria-hidden="true"/>} title="Build: show or hide the Build bar, which arranges these records or builds constructs from them" onChange={()=>{setBuildVisible(value=>!value);setNodeStudioOpen(true);}}/>
              </div>
              <div className="neural-view-list" role="group" aria-label="Map actions">
                {!isMapOnly&&<button type="button" className="ge-side-item" title="Data flows: which apps and sources wrote to Memory, and what they wrote" onClick={()=>{closeView();setMemoryView('flows');}}><Workflow aria-hidden="true"/><span><b>Data flows</b></span></button>}
                {!isMapOnly&&<button type="button" className="ge-side-item" title="The same catalog as Library, as a full page with identity review" onClick={()=>{closeView();setMemoryView('catalog');}}><LibraryIcon aria-hidden="true"/><span><b>Library as a page</b></span></button>}
                <button type="button" className="ge-side-item" aria-label="Clear graph" title="Clear the map from this view (Unified Memory is not changed)" onClick={()=>{closeView();clearGraph();}} disabled={!buildSceneActive&&!hasLoadedWorldMemory&&!isLoadingWorldMemory}><Eraser aria-hidden="true"/><span><b>Clear this map</b></span></button>
              </div>
              <p className="neural-view-note">Drag turns the map, right-drag moves it, scroll zooms. Double-click a record to go to it.</p>
            </>}</NeuralViewPanel>}
            {!isMapOnly&&<NeuralHeaderMenu label="Map tools" shown="Tools" icon={<Wrench size={14} aria-hidden="true"/>} title="Import, export or rename this map, open it in its own window, or send it to World Map" items={[
              { id: 'new-entity', label: 'New entity', description: 'Create a record in Unified Memory and connect it to others.', icon: <Plus aria-hidden="true"/>, onSelect: () => launchEntityEditor({from:'neural-map'}) },
              { id: 'import-files', label: 'Import files', description: 'Add documents, images or data through Analytics. They join Unified Memory.', icon: <Upload aria-hidden="true"/>, onSelect: () => openWindow('analytics','Analytics') },
              { id: 'import-json', label: 'Import map JSON', description: 'Load a structured Neural Map bundle. You review it before it joins the map.', icon: <FileJson aria-hidden="true"/>, onSelect: () => setShowImportModal(true) },
              ...(memoryView === 'graph' ? [{ id: 'map-only', label: 'Open map in its own window', description: 'A lightweight map-only window, for example on a second screen.', icon: <MonitorUp aria-hidden="true"/>,
                onSelect: () => openWindow('neural-map', 'NEURAL MAP / MAP ONLY', { tacticalLayout: 'map' }, { width: 1400, height: 850 }) }] : []),
              ...(memoryView==='graph'?[
                {id:'send-graph',label:'Send graph',description:'Open records and links in World Map, Intel Search, Report Studio or a spreadsheet.',icon:<MonitorUp aria-hidden="true"/>,onSelect:()=>setTransferMode('share')},
                {id:'export-graph',label:'Export graph',description:'Preview a selection, branch or filtered map in eight formats.',icon:<Download aria-hidden="true"/>,onSelect:()=>setTransferMode('export')},
              ]:[]),
              { id: 'world-map', label: 'Send to World Map as a layer', description: 'Adds the records whose sources record a location. Records without one are skipped.', icon: <Globe2 aria-hidden="true"/>,
                disabled: !filteredGraphData.nodes.length || mapLayerBusy, onSelect: () => void sendMapLayer() },
              { id: 'rename', label: 'Rename this map', description: 'Give this map a name you will recognize.', icon: <Pencil aria-hidden="true"/>, onSelect: () => { setWorkspaceNameDraft(activeWorkspace?.name || 'Investigation'); setIsRenamingWorkspace(true); } },
              { id: 'export', label: 'Export this map setup', description: 'Save filters, view and record IDs. Reopening fetches current records from Memory.', icon: <Download aria-hidden="true"/>, onSelect: exportActiveWorkspace },
              ...(neuralWorkspaces.length > 1 ? [{ id: 'delete', label: 'Delete this map', description: 'Removes the map. Its records stay in Unified Memory.', icon: <Trash2 aria-hidden="true"/>, onSelect: () => setWorkspaceDeleteArmed(activeWorkspaceId) }] : []),
            ]}/>}
            {!isMapOnly&&<MemoryControl featureId="neural-map" />}
            {!isMapOnly&&<button
              type="button"
              onClick={refreshLoaded}
              disabled={graphLoadBusy || memoryView === 'catalog'}
              className="neural-bar-button ge-side-button is-icon"
              aria-label={graphLoadBusy?'Loading':hasLoadedWorldMemory?'Reload map':'Load map'}
              title={hasLoadedWorldMemory?'Read this map again from Unified Memory, up to the current limit':'Load records from Unified Memory, up to the current limit'}
            >
              <RefreshCw size={14} aria-hidden="true" className={graphLoadBusy?'animate-spin':undefined}/>
            </button>}
            {/* Stop sits beside the load it stops (owner, 25 Nov 2026: it was on the second toolbar row). */}
            {graphLoadBusy && <button type="button" className="ge-side-button neural-bar-button" onClick={stopGraphLoading}>Stop loading</button>}
          </div>
        </div>
        {/* What narrows this map, and notices about it. The row has no height while there is nothing to say. */}
        <div className="neural-bar-notes">
              {workspaceOpenNotice&&neuralWorkspaces.some(workspace=>workspace.id===workspaceOpenNotice.fromId)&&(
                <div role="status" className="neural-workspace-notice">
                  <span>{workspaceOpenNotice.reused?'Back on the map already open for these records.':'Opened in a new map.'}</span>
                  <button type="button" onClick={()=>switchNeuralWorkspace(workspaceOpenNotice.fromId)}>Back to {workspaceOpenNotice.fromName}</button>
                  <button type="button" className="neural-workspace-notice-close" aria-label="Dismiss" title="Dismiss" onClick={()=>setWorkspaceOpenNotice(null)}><X className="h-3 w-3" /></button>
                </div>
              )}
              {tabsMemoryNotice&&(
                <div aria-live="polite" className="neural-workspace-notice" data-neural-tabs-notice>
                  <span>{tabsMemoryNotice}</span>
                  <button type="button" className="neural-workspace-notice-close" aria-label="Dismiss" title="Dismiss" onClick={()=>setTabsMemoryNotice('')}><X className="h-3 w-3" /></button>
                </div>
              )}
            {visibleWorkspaceSelections.length>0&&<div className="neural-search-selections" aria-label="Map comparison selection">{visibleWorkspaceSelections.map(value=><span key={value.key}><b title={value.label}>{value.label}</b><button type="button" aria-label={'Remove '+value.label+' from comparison'} onClick={()=>{setSelectedNode(null);setSearchQuery('');void loadWorldMemoryGraph({selections:visibleWorkspaceSelections.filter(item=>item.key!==value.key),frame:true});}}><X size={12}/></button></span>)}</div>}
            {activeWorkspace.provenance&&<div className="neural-search-selections" aria-label="Active evidence filters">{activeWorkspace.provenance.apps?.length===0&&<span>No apps selected</span>}{Object.entries(activeWorkspace.provenance).flatMap(([key,value])=>(Array.isArray(value)?value:[value]).map(item=><span key={key+item}><b title={key+': '+item}>{key==='containsAll'?'Contains':key==='excludes'?'Exclude':key==='publishers'?'Publisher':key==='topics'?'Topic':key==='app'||key==='apps'?'App':key}: {key==='app'||key==='apps'?memoryOriginLabel(String(item)):item}</b><button type="button" aria-label={'Remove '+key+' filter '+item} onClick={()=>{const next={...activeWorkspace.provenance};if(Array.isArray(value)){const remaining=value.filter(term=>term!==item);if(remaining.length)(next as any)[key]=remaining;else delete (next as any)[key];}else delete (next as any)[key];applySourceFilter(Object.keys(next).length?next:undefined);}}><X size={12}/></button></span>))}<button type="button" onClick={()=>setShowSourceFilter(true)}>Edit filters</button><button type="button" onClick={()=>applySourceFilter(undefined)}>Clear filters</button></div>}
          {enrichmentRevisionIds?.length?<NeuralEnrichmentStatus revisionIds={enrichmentRevisionIds} onResults={()=>void loadWorldMemoryGraph({ query: searchQuery || undefined, silent: true })}/>:null}
            {/* Staged import candidates stay visible until reviewed (F-101). */}
            {draftEntities.length>0&&<button type="button" onClick={()=>setShowImportModal(true)} title="Imported candidates waiting for your review before they join the map">Review {draftEntities.length.toLocaleString()} draft{draftEntities.length===1?'':'s'}</button>}
            {activeWorkspace.isIsolated&&activeWorkspace.sourceIds.length>0?<><span>{activeWorkspace.sourceIds.length} saved sources</span><button type="button" onClick={useAllSources}>Use all sources</button></>:null}
            {!isLoadingWorldMemory&&<span role="status" className={!graphUpdate||graphUpdate==='Graph cleared'||graphUpdate.startsWith('Updated ')?'sr-only':undefined}>{graphUpdate}</span>}
        </div>
      </div>

      {mapLayerNotice && memoryView === 'graph' && <div role="status" className="neural-map-layer-notice"><span>{mapLayerNotice}</span><button type="button" className="neural-map-layer-notice-close" aria-label="Dismiss this message" disabled={mapLayerBusy} onClick={()=>setMapLayerNotice('')}><X size={13} aria-hidden="true"/></button></div>}
      {worldMemoryError&&graphSource==='world-memory'&&<p className="neural-header-error" role="alert"><span>{worldMemoryError}</span>{failedGraphLoad?.notice===worldMemoryError&&<button type="button" className="ge-btn ge-btn-small" disabled={isLoadingWorldMemory} onClick={()=>void loadWorldMemoryGraph(failedGraphLoad.options)}>Try again</button>}</p>}
      {focusedCluster&&<div className="neural-active-story-bar"><NeuralClusterHeading compact cluster={focusedCluster} nodes={focusedStoryNodes} onClear={handleResetView}/></div>}
      {memoryView === 'flows' && !isControlsOnly ? (
        <div className="min-h-0 flex-1 overflow-hidden p-2">
          <Suspense fallback={<div className="grid h-full place-items-center p-6"><LoadingSkeleton label="Reading what Memory holds" shape="graph" height={300} className="max-w-[640px]" /></div>}>
            <NeuralDataFlows filter={activeWorkspace?.provenance} onFilter={provenance=>{applySourceFilter(provenance);setMemoryView('graph');}}/>
          </Suspense>
        </div>
      ) : memoryView === 'catalog' && !isControlsOnly ? (
        <div className="min-h-0 flex-1 overflow-hidden p-5">
          <Suspense fallback={<LoadingSkeleton label="Reading your library" count={7} height={52} />}>
            <CanonicalLibrary initialIdentityReview={personReviewQuery!==undefined} initialQuery={personReviewQuery || (!hasLoadedWorldMemory?searchQuery:undefined)} onOpenMap={openLibraryRecord} onOpenMaps={openLibraryRecords}/>
          </Suspense>
        </div>
      ) : isControlsOnly ? (
        <div className="flex-1 min-h-0 overflow-y-auto [background:var(--ge-inset)] p-3 custom-scrollbar">
          <div className="ge-card min-h-full p-3">
            <div className="mb-3 flex flex-col gap-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-(--ge-accent)">
                  <Network className="h-4 w-4" />
                  Neural Control Deck
                </div>
                <div className="mt-1 break-words text-[11px] font-semibold text-(--ge-ink-3)">
                  {neuralScopes.find((scope) => scope.id === neuralScope)?.label} / {activeNeuralTabConfig.label}
                </div>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  ['Nodes', graphNodeCount, 'text-cyan-200'],
                  ['Links', graphLinkCount, 'text-slate-200'],
                  ['Drafts', draftEntities.length, 'text-amber-300'],
                ].map(([label, value, tone]) => (
                  <div key={label as string} className="min-w-14 rounded-lg border border-(--ge-hair) [background:var(--ge-inset)] px-2 py-1.5 text-center">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3)">{label}</div>
                    <div className={`mt-0.5 text-sm font-semibold ${tone}`}>{value}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid gap-3 xl:grid-cols-[240px_minmax(0,1fr)]">
              <aside className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-2">
                <div className="mb-2 px-1 text-[11px] font-semibold text-(--ge-ink-3)">Scope</div>
                <div className="grid gap-1.5">
                  {neuralScopes.map((scope) => {
                    const Icon = scope.icon;
                    return (
                      <button
                        key={scope.id}
                        onClick={() => {
                          setNeuralScope(scope.id);
                          setShowScopeGuide(true);
                        }}
                        className={`grid grid-cols-[auto_1fr_auto] items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${neuralScope === scope.id ? 'border-(--ge-sel-border) [background:var(--ge-sidebar-selection)] text-(--ge-accent)' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-3) hover:text-(--ge-accent)'}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span className="break-words text-[11px] font-semibold">{scope.label}</span>
                        <span className={`h-1.5 w-1.5 rounded-full ${neuralScope === scope.id ? '[background:var(--ge-sidebar-selection)] ' : '[background:var(--ge-inset)]'}`} />
                      </button>
                    );
                  })}
                </div>
              </aside>

              <main className="grid min-h-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(230px,0.72fr)]">
                <section className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3)">Active View</div>
                    <button onClick={toggleAnalysis} className="ge-btn ge-btn-small">
                      Analysis
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {NEURAL_SCOPE_TABS[neuralScope].map((tab) => (
                      <button
                        key={tab.id}
                        onClick={() => activateNeuralTab(neuralScope, tab.id)}
                        className={`rounded-xl border p-3 text-left transition-colors ${activeNeuralTab === tab.id ? 'border-(--ge-sel-border) [background:var(--ge-sidebar-selection)] text-(--ge-accent)' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-3) hover:text-(--ge-ink-2)'}`}
                      >
                        <span className="block text-[11px] font-semibold">{tab.label}</span>
                        <span className="mt-1 block text-[11px] leading-relaxed text-(--ge-ink-3)">{tab.goal}</span>
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                    <div className="text-[11px] font-semibold text-(--ge-accent)">Current Objective</div>
                    <p className="mt-1 text-xs leading-relaxed text-(--ge-ink-3)">{activeNeuralTabConfig.goal}</p>
                  </div>

                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {[
                      { label: 'Browse library', icon: Sparkles, tone: 'cyan', onClick: openAppDataBrowser },
                      { label: 'Import Evidence', icon: Upload, tone: 'emerald', onClick: () => setShowImportModal(true) },
                      {
                        label: 'Merge Review',
                        icon: Merge,
                        tone: 'amber',
                        onClick: async () => {
                          setShowMergeModal(true);
                          await calculateSuggestedMerges();
                        },
                      },
                      { label: isFrozen ? 'Unfreeze Database' : 'Freeze Database', icon: isFrozen ? Lock : Unlock, tone: 'slate', onClick: () => setFrozen(!isFrozen) },
                    ].map((action) => {
                      const Icon = action.icon;
                      const toneClasses = action.tone === 'cyan'
                        ? 'border-cyan-500/25 bg-cyan-500/10 text-cyan-200 hover:border-cyan-400/60'
                        : action.tone === 'emerald'
                          ? 'border-[rgba(130,170,210,.22)] bg-[rgba(60,110,150,.18)] text-[#cfe2f3] hover:border-[rgba(130,170,210,.4)]'
                          : action.tone === 'amber'
                            ? 'border-amber-500/25 bg-amber-500/10 text-amber-200 hover:border-amber-400/60'
                            : 'border-white/10 bg-black/20 text-slate-300 hover:text-white';
                      return (
                        <button key={action.label} onClick={action.onClick} className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[11px] font-semibold transition-colors ${toneClasses}`}>
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="break-words">{action.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="min-h-0 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3)">Recent Nodes</div>
                    <span className="rounded border border-(--ge-hair) px-1.5 py-0.5 text-[11px] text-(--ge-ink-3)">{entities.length}</span>
                  </div>
                  <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
                    {entities.slice(-10).reverse().map((entity) => (
                      <button
                        key={entity.id}
                        onClick={() => setSelectedNode(entity)}
                        className="grid w-full grid-cols-[auto_1fr] gap-2 rounded-lg border border-(--ge-hair) [background:var(--ge-inset)] p-2 text-left hover:border-(--ge-hair)"
                      >
                        <span className="mt-1 h-2.5 w-2.5 rounded-full" style={{ backgroundColor: getNodeColor(entity.type) }} />
                        <span className="min-w-0">
                          <span className="block break-words text-xs font-semibold text-(--ge-ink)">{entity.name}</span>
                          <span className="mt-0.5 block break-words text-[11px] text-(--ge-ink-3)">{entity.type} {entity.source ? ` / ${entity.source}` : ''}</span>
                        </span>
                      </button>
                    ))}
                    {entities.length === 0 && <div className="rounded-xl border border-dashed border-(--ge-hair) p-6 text-center text-xs text-(--ge-ink-3)">No entities in the neural database yet.</div>}
                  </div>
                </section>
              </main>
            </div>
          </div>

          {(showAppDataBrowser || showImportModal || showMergeModal || selectedNode || showAddLinkModal) && (
            <div className="mt-4 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-xs text-(--ge-accent)">
              Open the full Neural Map view for modal-heavy editing workflows.
            </div>
          )}
        </div>
      ) : (
      <div className="neural-map-body relative flex min-h-0 flex-1 overflow-hidden"
        style={floatingReaderWidth ? {'--neural-reader-width': floatingReaderWidth+'px'} as React.CSSProperties : undefined}>
        {showAppDataBrowser && <div className="absolute inset-0 z-50 p-3 bg-black/60" role="dialog" aria-modal="true" aria-label="Choose from your library"><Suspense fallback={<p role="status" className="m-0 p-6 text-xs text-[color:var(--ge-sidebar-muted,#8ca4b5)]">Reading your library…</p>}><CanonicalLibrary onClose={()=>setShowAppDataBrowser(false)} onOpenMap={openLibraryRecord} onOpenMaps={openLibraryRecords}/></Suspense></div>}

        {showImportModal && (
          <div className="absolute inset-0 z-50 bg-black/80 flex items-center justify-center p-6">
            <div className="ge-card p-8 max-w-4xl w-full max-h-[90vh] flex flex-col">
              <div className="flex items-center justify-between mb-6 shrink-0">
                <div className="flex items-center gap-3 text-(--ge-ink-2)">
                  <Upload className="w-6 h-6" />
                  <h3 className="text-lg font-semibold">
                    {draftEntities.length > 0
                      ? 'Staging Area: Review Drafts'
                      : neuralScope === 'entity' && activeScopeTabs.entity === 'staging'
                          ? 'Staging Area'
                          : 'Import map JSON'}
                  </h3>
                </div>
                <button onClick={closeImportModal} className="text-(--ge-ink-3) hover:text-(--ge-ink)" aria-label="Close import dataset">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              {importError && <div role="alert" className="mb-4 shrink-0 rounded-xl border border-amber-300/25 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-100">{importError}</div>}
              {draftEntities.length > 0 ? (
                <div className="flex-1 overflow-y-auto min-h-0 flex flex-col gap-6">
                  {draftMergeConflicts.length > 0 && (
                    <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4">
                      <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold mb-2">
                        <AlertTriangle className="w-4 h-4" />
                        Staging merge conflicts ({draftMergeConflicts.length})
                      </div>
                      <p className="text-xs text-amber-100/80 leading-relaxed mb-3">
                        These drafts match committed entity names. Review before commit or use Merge Duplicates to reconcile.
                      </p>
                      <div className="space-y-2">
                        {draftMergeConflicts.slice(0, 6).map(({ draft, committed }) => (
                          <div key={`${draft.id}-${committed.id}`} className="rounded-lg border border-amber-300/20 [background:var(--ge-inset)] px-3 py-2 text-xs text-(--ge-ink-2)">
                            <span className="font-semibold text-(--ge-ink)">{draft.name}</span>
                            <span className="text-(--ge-ink-3)"> — draft vs committed </span>
                            <span className="text-amber-200">{committed.type}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <h4 className="text-sm font-semibold text-(--ge-ink-2) mb-3">Extracted Entities ({draftEntities.length})</h4>
                    <div className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#1A1F2E] text-(--ge-ink-3)">
                          <tr>
                            <th className="p-3 font-semibold">Name</th>
                            <th className="p-3 font-semibold">Type</th>
                            <th className="p-3 font-semibold">Description</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-(--ge-hair)">
                          {draftEntities.map((e, i) => (
                            <tr key={i} className="hover:bg-white/[0.06]">
                              <td className="p-3 font-semibold text-(--ge-ink)">{e.name}</td>
                              <td className="p-3 text-(--ge-ink-3)">{e.type}</td>
                              <td className="p-3 text-(--ge-ink-3) break-words max-w-xs">{e.description}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-sm font-semibold text-(--ge-ink-2) mb-3">Extracted Connections ({draftConnections.length})</h4>
                    <div className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#1A1F2E] text-(--ge-ink-3)">
                          <tr>
                            <th className="p-3 font-semibold">Source</th>
                            <th className="p-3 font-semibold">Label</th>
                            <th className="p-3 font-semibold">Target</th>
                            <th className="p-3 font-semibold">Confidence</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-(--ge-hair)">
                          {draftConnections.map((c, i) => {
                            const s = draftEntities.find(e => e.id === c.source)?.name || c.source;
                            const t = draftEntities.find(e => e.id === c.target)?.name || c.target;
                            return (
                              <tr key={i} className="hover:bg-white/[0.06]">
                                <td className="p-3 text-(--ge-ink-2)">{s}</td>
                                <td className="p-3 text-(--ge-accent) font-mono">{c.label}</td>
                                <td className="p-3 text-(--ge-ink-2)">{t}</td>
                                <td className="p-3">
                                  <span className={`px-2 py-1 rounded text-[11px] font-semibold ${recordedScore(c.confidence) !== undefined && c.confidence! < 0.7 ? 'bg-amber-500/20 text-amber-400' : recordedScore(c.confidence) === undefined ? '[background:var(--ge-inset)] text-(--ge-ink-3)' : '[background:var(--ge-inset)] text-(--ge-accent)'}`}>
                                    {recordedScore(c.confidence) === undefined ? 'Not assessed' : c.confidence!.toFixed(2)}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="flex justify-end gap-4 mt-4 shrink-0">
                    <button
                      onClick={clearDrafts}
                      className="ge-btn ge-btn-small"
                    >
                      Discard
                    </button>
                    <button 
                      onClick={() => {
                        commitDrafts();
                        setShowImportModal(false);
                        setActiveScopeTabs((current) => ({ ...current, entity: 'graph' }));
                        setShowClusters(false);
                      }}
                      className="ge-btn ge-btn-primary"
                    >
                      Commit to Unified Memory
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col min-h-0">
                  {/* Staging promises draft review, so an empty staging area has
                      to say so before offering import as the way to fill it. */}
                  {neuralScope === 'entity' && activeScopeTabs.entity === 'staging' && (
                    <div className="mb-4 shrink-0 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] px-4 py-3" data-testid="staging-empty-state">
                      <h4 className="text-xs font-semibold text-(--ge-ink-2)">No drafts staged</h4>
                      <p className="mt-1 text-xs leading-relaxed text-(--ge-ink-3)">
                        Nothing is waiting for review. Drafts appear here after an extraction or import, and stay uncommitted until you approve them.
                      </p>
                    </div>
                  )}
                  <div className="mb-4 shrink-0">
                    <label className="block text-xs font-semibold text-(--ge-ink-3) mb-2">1. Upload Files (Optional)</label>
                    <div className="flex items-center gap-4">
                      <input 
                        type="file" 
                        ref={fileInputRef}
                        onChange={handleFileUpload}
                        className="hidden" 
                        accept=".json"
                        multiple
                      />
                      <button 
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isImporting || isReadingImportFiles}
                        className="ge-btn ge-btn-small"
                      >
                        <Upload className="w-4 h-4" />
                        {isReadingImportFiles ? 'Reading Files…' : 'Select Files'}
                      </button>
                    </div>
                    
                    {uploadedFiles.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {uploadedFiles.map((file, idx) => (
                          <div key={idx} className="flex items-center gap-2 px-2 py-1 [background:var(--ge-inset)] border border-(--ge-hair) rounded text-[11px] text-[#9fc3e0]">
                            <span className="break-words max-w-[150px]">{file.name}</span>
                            <button 
                              onClick={() => setUploadedFiles(prev => prev.filter((_, i) => i !== idx))}
                              className="hover:text-(--ge-ink)"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  
                  <label className="block text-xs font-semibold text-(--ge-ink-3) mb-2 shrink-0">2. Add Context or JSON (Optional)</label>
                  <textarea
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    disabled={isImporting}
                    className="w-full flex-1 min-h-[200px] bg-(--ge-field) border border-(--ge-hair) rounded-xl p-4 text-sm text-(--ge-ink-2) font-mono focus:outline-none mb-6 disabled:opacity-50"
                    placeholder={'Paste text or JSON here...'}
                  />
                  <div className="flex justify-end gap-4 shrink-0">
                    <button 
                      onClick={closeImportModal}
                      className="ge-btn ge-btn-small"
                    >
                      Cancel
                    </button>
                    <button 
                      onClick={handleImport}
                      disabled={isImporting || isReadingImportFiles || (!importText.trim() && uploadedFiles.length === 0)}
                      className="ge-btn ge-btn-primary shadow-lg disabled:opacity-50 flex items-center gap-2"
                    >
                      {isImporting ? (
                        <><Activity className="w-4 h-4 animate-spin" /> Parsing…</>
                      ) : (
                        'Extract Data'
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {showMergeModal && (
          <div className="absolute inset-0 z-50 bg-black/80 flex items-center justify-center p-6">
            <div className="ge-card p-8 max-w-2xl w-full max-h-[80vh] flex flex-col">
              <div className="flex items-center justify-between mb-6 shrink-0">
                <div className="flex items-center gap-3 text-amber-400">
                  <Merge className="w-6 h-6" />
                  <h3 className="text-lg font-semibold">Suggested Merges</h3>
                </div>
                <button onClick={() => setShowMergeModal(false)} className="text-(--ge-ink-3) hover:text-(--ge-ink)">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto min-h-0 space-y-4 pr-2 custom-scrollbar">
                <div className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl p-5 flex flex-col gap-5 mb-6 relative overflow-hidden">
                  <div className="absolute top-0 left-0 w-1 h-full bg-amber-500/50"></div>
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-amber-500/80 flex items-center gap-2">
                      <Merge className="w-4 h-4" />
                      Manual Merge
                    </h4>
                  </div>
                  
                  <div className="flex flex-col md:flex-row items-center gap-4">
                    <div className="flex-1 w-full relative">
                      <select
                        value={manualMergeEntity1}
                        onChange={(e) => setManualMergeEntity1(e.target.value)}
                        className="w-full bg-[#1A1F2E] border border-(--ge-hair) hover:border-(--ge-hair) rounded-lg px-4 py-3 text-sm text-(--ge-ink) focus:outline-none appearance-none transition-colors cursor-pointer"
                      >
                        <option value="" disabled>Select Primary Entity...</option>
                        {entities.map(e => (
                          <option key={e.id} value={e.id}>{e.name} ({e.type})</option>
                        ))}
                      </select>
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-(--ge-ink-3)">
                        <ChevronDown className="w-4 h-4" />
                      </div>
                    </div>
                    
                    <div className="flex items-center justify-center w-8 h-8 rounded-full bg-[#1A1F2E] border border-(--ge-hair) text-amber-500 shrink-0">
                      <Merge className="w-4 h-4" />
                    </div>
                    
                    <div className="flex-1 w-full relative">
                      <select
                        value={manualMergeEntity2}
                        onChange={(e) => setManualMergeEntity2(e.target.value)}
                        className="w-full bg-[#1A1F2E] border border-(--ge-hair) hover:border-(--ge-hair) rounded-lg px-4 py-3 text-sm text-(--ge-ink) focus:outline-none appearance-none transition-colors cursor-pointer"
                      >
                        <option value="" disabled>Select Secondary Entity...</option>
                        {entities.filter(e => e.id !== manualMergeEntity1).map(e => (
                          <option key={e.id} value={e.id}>{e.name} ({e.type})</option>
                        ))}
                      </select>
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-(--ge-ink-3)">
                        <ChevronDown className="w-4 h-4" />
                      </div>
                    </div>
                  </div>
                  
                  <div className="flex justify-end pt-2 border-t border-(--ge-hair)">
                    <div className="mr-auto text-xs text-rose-300">{manualMergeError}</div>
                    <button
                      onClick={async () => {
                        if (!manualMergeEntity1 || !manualMergeEntity2) return;
                        setManualMergeLoading(true);
                        setManualMergeError('');
                        const merged = await approveMerge(manualMergeEntity1, manualMergeEntity2);
                        setManualMergeLoading(false);
                        if (merged) {
                          setManualMergeEntity1('');
                          setManualMergeEntity2('');
                        } else {
                          setManualMergeError('Merge was not committed. The original records were preserved.');
                        }
                      }}
                      disabled={!manualMergeEntity1 || !manualMergeEntity2 || manualMergeLoading}
                      className="ge-btn ge-btn-small"
                    >
                      {manualMergeLoading ? 'Merging…' : 'Execute Merge'}
                    </button>
                  </div>
                </div>

                <h4 className="text-xs font-semibold text-(--ge-ink-3) mb-2">Possible duplicates</h4>
                <Suspense fallback={<p className="text-xs text-(--ge-ink-3)">Reading possible duplicates…</p>}><IdentityReviewQueue onChanged={()=>void calculateSuggestedMerges()}/></Suspense>
              </div>
            </div>
          </div>
        )}

        {clusterInspectorOpen&&!isMapOnly&&<motion.div
          id="neural-map-cluster-inspector"
          initial={false}
          animate={{ width: clusterInspectorOpen && !isMapOnly ? 288 : 0 }}
          className="neural-analysis-panel relative z-10 flex h-full shrink-0 flex-col overflow-hidden"
        >
          {clusterInspectorOpen&&<NeuralStoryPicker rail clusters={clusters} nodes={filteredGraphData.nodes} links={filteredGraphData.links}
            onSelect={cluster=>{const actual=clusters.find(value=>value.id===cluster.id);if(actual)handleFocusCluster(actual);}}
            onClose={()=>{setShowClusters(false);setActiveScopeTabs(current=>({...current,entity:'graph'}));}}/>}
        </motion.div>}

        {neuralScope !== 'entity' && showScopeGuide && (
          <div className="absolute left-5 top-5 z-20 max-w-md rounded-3xl border border-(--ge-hair) [background:var(--ge-inset)] p-4 shadow-[0_20px_70px_rgba(0,0,0,0.35)]">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-(--ge-accent)">
                <Brain className="h-4 w-4" />
                {neuralScopes.find((scope) => scope.id === neuralScope)?.label} / {activeNeuralTabConfig.label}
              </div>
              <button onClick={() => setShowScopeGuide(false)} className="ge-btn ge-btn-icon" title="Close mode guide">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-sm leading-relaxed text-(--ge-ink-3)">
              {activeNeuralTabConfig.goal}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={openAppDataBrowser} className="ge-btn ge-btn-small">
                Browse library
              </button>
              <button onClick={() => setShowImportModal(true)} className="ge-btn ge-btn-small">
                Import Evidence
              </button>
            </div>
          </div>
        )}

        <div className={`neural-map-stage neural-story-stage min-w-0 flex-1 ${storyColumnReserved ? 'has-story-column' : ''}`}>
        {nativeWindowVisible && activeWorkspace?.provenance?.connector==='gmail' && (!activeWorkspace.provenance.app||activeWorkspace.provenance.app==='connector-evidence') && <Suspense fallback={null}><PrivateGmailEvidence filter={activeWorkspace.provenance}/></Suspense>}

        <div
          onPointerMoveCapture={hoverPreview.recordPointer}
          onKeyDownCapture={event=>{if(['Enter',' ','+','-','=','Home'].includes(event.key))fitFirstCorpus.current=undefined;}}
          onPointerDownCapture={event=>{fitFirstCorpus.current=undefined;hoverPreview.pressDown(event);}}
          onPointerUpCapture={hoverPreview.pressUp}
          onPointerCancelCapture={hoverPreview.pressUp}
          onWheelCapture={event=>{fitFirstCorpus.current=undefined;if(!(event.target as Element).closest?.('[data-neural-areas]'))hoverPreview.wheel();}}
          onPointerLeave={hoverPreview.leave}
          data-neural-workspace className={`neural-graph-viewport relative min-w-0 flex-1 ${cameraLocked ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'}`}
        >
          <div className="neural-map-drawing" data-neural-stage data-whole-memory={wholeMemory?'true':undefined} ref={containerRef} style={{position:'absolute',inset:`0 0 ${buildClearance}px`,overflow:'hidden'}}>

          {wholeMemory&&<Suspense fallback={<div className="absolute inset-0 bg-[#010813]" />}><NeuralTileMap/></Suspense>}
          {/* The record map stays mounted (paused) under Whole Memory, so its Build scene and camera survive the switch. */}
          {rendererLifecycle.canRender && (canPaintPresentation||buildSceneActive) && (
            <Suspense fallback={<div className="absolute inset-0 bg-[#010813]" />}>
              <NeuralGraphCanvas
                key={rendererGraphIdentity}
                ref={fgRef}
                initialCameraPose={restoredCamera.current}
                layoutRestored={layoutRestored}
                onSaveLayout={saveLayout}
                onCameraSettled={saveCamera}
                compactSelectedLabel={Boolean(selectedNode)}
                rendererKey={rendererLifecycle.rendererKey}
                width={dimensions.width}
                height={dimensions.height}
                graphData={filteredGraphData}
                isLargeGraph={isLargeGraph}
                useCompactNodeObjects={useCompactNodeObjects}
                useDetailedNodeObjects={useDetailedNodeObjects}
                neuralScope={neuralScope}
                cameraLocked={cameraLocked}
                paused={!nativeWindowVisible || analysisPanelOpen && researchWorkspaceExpanded || wholeMemory}
                corpusReadSettled={corpusReadSettled}
                corpusIncomplete={!!worldMemoryGraphMeta.hasMore || !!worldMemoryGraphMeta.connectionsIncomplete || isLoadingConnections || isLoadingWorldMemory}
                onLimitedLinks={setLimitedLinks}
                mayArrangeCorpus={()=>fitFirstCorpus.current===activeWorkspaceId && !worldMemoryGraphMeta.connectionsIncomplete
                  && !worldMemoryGraphMeta.hasMore && !layoutRestored && !cameraLocked && !focusedClusterId && !buildStats.nodes
                  && !comparisonAnchorIds?.length && !wholeMemory && !selectedConnection && !selectedNode}
                densityOverview={canGroupRecords}
                inspectingConnection={selectedConnection??undefined}
                onReopenConnection={minimizedLink?()=>setFittedLink(undefined):undefined}
                onDismissConnection={closeConnection}
                onAreaCount={setAreaCount}
                densityAnchorIds={chosenCaptionIds}
                areaScopeKey={areaScopeKey}
                onAreaRecord={node=>handleNodeClick(node,'area')}
                onReturnToAreas={()=>{setSelectedNode(null);hoverPreview.clear();}}
                focusedNodeIds={focusedCluster?.nodeIds}
                captionNodeIds={visibleCaptionNodeIds}
                compactCaptions={showNodeNames&&!focusedCluster}
                storyLeadId={activeStoryLead?.id}
                storyReaderInset={floatingReaderWidth ? floatingReaderWidth + 24 : 0}
                initialStoryCamera={restoredStory.current.id===focusedClusterId?restoredStory.current.camera:undefined}
                initialStoryDistance={restoredStory.current.id===focusedClusterId?restoredStory.current.distance:undefined}
                selectedNodeId={selectedNode?.id}
                onEngineStop={handleGraphEngineStop}
                onNodeClick={handleNodeClick}
                onLinkClick={handleLinkClick}
                onNodeHover={handleNodeHover}
                onResetView={handleResetView}
                onToggleCameraLock={toggleCameraLock}
                onZoom={handleZoom}
                onFitMap={fitWholeMap}
                onArranged={frameArrangement}
                fitDisabled={cameraLocked||(!filteredGraphData.nodes.length&&!buildSceneActive)}
                onRecoveryNeeded={handleRecoveryNeeded}
              />
            </Suspense>
          )}

          {!wholeMemory && !buildSceneActive && (filteredGraphData.nodes.length === 0 || !rendererLifecycle.canRender || !canPaintPresentation) && (
            <div className="neural-map-empty" data-compact={shortStage?'true':undefined} style={{paddingTop:shortStage&&filteredGraphData.nodes.length===0?'16px':'44px',paddingBottom:'12px',justifyContent:'safe center'}}>
              <LightArt className="neural-empty-art" x={0.5} y={0.06} tilt={-0.12} strength={0.9} />
              {/* Clear the type legend at the top and centre only while the message fits. This box is inside the drawing
                  stage, which already ends above the Build panel, so the panel's height is not reserved twice (22 Nov). */}
              {/* A short drawing (Build opened over a small window): one line and the action, no large icon or explanation (owner, 22 Nov). */}
              {/* An empty map has no legend to clear, so the short band starts near the top; no line or button shrinks (F-320). */}
              {!shortStage&&((!presentationGraphReady || isLoadingWorldMemory || (chosenRoots > 0 && !hasLoadedWorldMemory)) && graphSource === 'world-memory'
                ? <Activity className="neural-empty-sign animate-pulse" />
                : <Network className="neural-empty-sign" strokeWidth={1.1} />)}
              <p>{(!presentationGraphReady || isLoadingWorldMemory) && graphSource === 'world-memory'
                ? !presentationGraphReady ? 'Restoring map view…' : 'Loading Unified Memory…'
                : graphSource === 'world-memory'
                ? chosenRoots && !hasLoadedWorldMemory
                  ? 'Opening the chosen records…'
                  : chosenRoots && worldMemoryGraph.nodes.length === 0
                  ? 'The chosen records were not found.'
                  : activeWorkspace?.isIsolated && activeWorkspace.sourceIds.length === 0 && !searchQuery
                  ? 'This investigation map is empty and isolated.'
                  : !hasLoadedWorldMemory
                    ? 'Unified Memory is ready to load.'
                  : neuralScope === 'logistics' || neuralScope === 'causality'
                    ? `No evidence matches ${activeNeuralTabConfig.label}.`
                    : worldMemoryGraph.nodes.length > 0
                      ? 'Loaded records are not visible in this analytical view.'
                      : activeWorkspace?.provenance || activeWorkspace?.loadedGraphQuery
                        ? 'No records match this filter or search.'
                        : 'Unified Memory is empty.'
                : 'No entities found in the neural database.'}</p>
              {!shortStage&&<p className="mt-2 max-w-md text-center text-sm">
                {!presentationGraphReady ? 'Restoring your saved filter, story and camera.' : isLoadingWorldMemory && graphSource === 'world-memory'
                  ? 'Retrieving the first bounded graph page. Diagnostics continue in the background.'
                  : graphSource === 'world-memory'
                  ? chosenRoots && !hasLoadedWorldMemory
                    ? `Reading ${chosenRoots.toLocaleString()} chosen record${chosenRoots === 1 ? '' : 's'} and their links from Unified Memory.`
                    : chosenRoots && worldMemoryGraph.nodes.length === 0
                    ? 'They may have been withdrawn or deleted. Search for the topic or open records from your library.'
                    : activeWorkspace?.isIsolated && activeWorkspace.sourceIds.length === 0 && !searchQuery
                    ? 'Search for an investigation topic, import a Neural Map or Unified Memory bundle, or open existing records from your library.'
                    : !hasLoadedWorldMemory
                      ? `Nothing is loaded automatically. Load up to ${graphNodeLimit.toLocaleString()} records when you are ready.`
                    : neuralScope === 'logistics' || neuralScope === 'causality'
                      ? 'Switch analytical tabs or import evidence with explicit relationship labels for this mode. The map will not invent unsupported links.'
                      : worldMemoryGraph.nodes.length > 0
                        ? 'Switch to All records or another analytical scope. Your loaded records remain available.'
                        : activeWorkspace?.provenance || activeWorkspace?.loadedGraphQuery
                          ? 'Change or clear the filter to see records again. Nothing was removed from Memory.'
                          : 'Import files, write in Notepad or ask Intel Search. What they keep appears here, joined by its people, places and topics.'
                  : 'Add entities via Quick Actions or other apps.'}
              </p>}
              {graphSource === 'world-memory' && !isLoadingWorldMemory && !loadAllActive && (!hasLoadedWorldMemory || (Boolean(worldMemoryGraphMeta.nextCursor) && worldMemoryGraph.nodes.length < graphNodeLimit)) && (
                <button
                  type="button"
                  onClick={() => void loadWorldMemoryGraph(hasLoadedWorldMemory ? {
                    query: debouncedSearchQuery || undefined,
                    cursor: worldMemoryGraphMeta.nextCursor,
                    append: true,
                  } : { query: debouncedSearchQuery || undefined })}
                  className={`ge-btn ge-btn-primary ${shortStage?'mt-3':'mt-5'}`}
                >
                  {hasLoadedWorldMemory ? 'Load next records' : `Load up to ${graphNodeLimit.toLocaleString()} nodes`}
                </button>
              )}
              {/* Two more ways in for new users (owner, 26 Nov 2026). Select opens the header Library's catalog. */}
              {/* Hidden while a run is paging, so its buttons cannot flash back between pages or restart the run. */}
              {graphSource === 'world-memory' && !isLoadingWorldMemory && loadAllRun?.phase !== 'loading' && (!hasLoadedWorldMemory || (Boolean(worldMemoryGraphMeta.nextCursor) && worldMemoryGraph.nodes.length < graphNodeLimit)) && (
                loadAllRun?.phase === 'counting'
                  ? <p role="status" className="neural-load-all-note">Counting records in Unified Memory…</p>
                  : loadAllRun?.phase === 'confirm'
                    ? <div className="neural-load-all-confirm" role="group" aria-label="Load all of Unified Memory">
                      <p>{loadAllRun.total === null ? 'The record count is not available.' : `Unified Memory holds ${loadAllRun.total.toLocaleString()} records.`} The map shows up to {loadAllRun.cap.toLocaleString()} at once.</p>
                      <div>
                        <button type="button" className="ge-btn ge-btn-small" onClick={() => beginLoadAll(loadAllRun.cap, loadAllRun.total)}>Load {loadAllRun.cap.toLocaleString()} records</button>
                        <button type="button" className="ge-btn ge-btn-small" onClick={() => setLoadAllRun(null)}>Cancel</button>
                      </div>
                    </div>
                    : <div className="neural-load-alternatives" role="group" aria-label="Other ways to load">
                      {!(activeWorkspace?.isIsolated && activeWorkspace.sourceIds.length > 0) && <button type="button" className="ge-btn ge-btn-small" title="Load every record in Unified Memory, page by page, up to the map's limit of 100,000" onClick={() => void startLoadAll()}>Load all of Unified Memory</button>}
                      <button type="button" className="ge-btn ge-btn-small" title="Choose records from your library, the same catalog as the Library button" onClick={openAppDataBrowser}>Select from Unified Memory</button>
                    </div>
              )}
            </div>
          )}

          {showHalos&&haloCommunities.length>0&&<Suspense fallback={null}><NeuralCommunityHalos engine={fgRef} communities={haloCommunities} nodes={filteredGraphData.nodes} visible={!focusedClusterId}/></Suspense>}
          {/* The legend explains a drawn map; on an empty map it covered the load message (F-320). */}
          {showLegend&&legendTypes.length>0&&!wholeMemory&&<div data-neural-occlusion className="neural-type-legend" aria-label="Node type colors">{legendTypes.map(key=><span key={key}><TokenSign type={key} color={MEMORY_RECORD_TYPES[key].color}/>{MEMORY_RECORD_TYPES[key].label.split(' / ')[0]}</span>)}</div>}
          {hoverNode && !selectedNode && <NeuralNodePreview entity={hoverNode} color={getNodeColor(hoverNode.type)} story={Boolean(focusedCluster)} viewportHeight={dimensions.height} anchor={hoverPreview.preview?.anchor} onEnter={hoverPreview.enter} onLeave={hoverPreview.leave} onDismiss={hoverPreview.clear} onInspect={()=>{setSelectedNode(hoverNode);hoverPreview.clear();}}/>}
          </div>
          {/* What is drawn, and the state of the read: on the map, bottom left, so the header keeps one row. */}
          <div className="neural-stage-status" data-neural-occlusion>
            {headerStats}
            {areaCount!=null&&areaCount<graphNodeCount&&<span className="neural-area-total">{areaCount.toLocaleString()} in view</span>}
            {graphSource === 'world-memory' && hasLoadedWorldMemory && (
            <div className="neural-graph-status">
              {worldMemoryGraphFreshness !== 'fresh' && (
                <button
                  type="button"
                  disabled={graphLoadBusy}
                  onClick={refreshLoaded}
                  title={worldMemoryGraphFreshness === 'stale-revision'
                    ? 'Unified Memory changed after this graph was loaded. The current graph remains visible until you refresh it.'
                    : 'The current graph remains visible, but its freshness could not be verified. Refresh when the runtime is available.'}
                >
                  {worldMemoryGraphFreshness === 'stale-revision' ? (refreshCorpus ? 'Refresh map' : worldMemoryGraph.nodes.length>1200 ? 'Refresh first page' : 'Refresh') : 'Freshness unverified'}
                </button>
              )}
              {worldMemoryGraphMeta.connectionsIncomplete && isLoadingConnections && <span role="status">Loading connections…</span>}
              {worldMemoryGraphMeta.connectionsIncomplete && !loadAllActive && !isLoadingConnections && typeof worldMemoryGraphMeta.graphRevision === 'number' && (
                <button type="button" disabled={isLoadingWorldMemory} onClick={() => {
                  setWorldMemoryError('');
                  reconcileWorldMemoryConnections({ nodes: worldMemoryGraph.nodes, edges: worldMemoryGraph.edges, graphRevision: worldMemoryGraphMeta.graphRevision!,
                    generation: graphLoadGenerationRef.current, workspaceId: activeWorkspaceId,
                    provenance:activeWorkspace?.provenance,
                    sourceIds: activeWorkspace?.isIsolated&&activeWorkspace.sourceIds.length ? activeWorkspace.sourceIds : undefined });
                }}
                  title="Retry the unfinished connection read while preserving this map and its filters">Retry connections</button>
              )}
              {loadAllRun && loadAllRun.phase !== 'counting' && loadAllRun.phase !== 'confirm' && (
                <span className="neural-load-all-status" data-phase={loadAllRun.phase} title={loadAllRun.notice}>
                  {/* Stop is the header's Stop loading beside the Loading button: one action, not two. */}
                  <span role="status">{neuralLoadAllStatus(loadAllRun, worldMemoryGraph.nodes.length, graphNodeCount)}</span>
                </span>
              )}
              {!loadAllActive && hasLoadedWorldMemory && Boolean(worldMemoryGraphMeta.nextCursor) && worldMemoryGraph.nodes.length < graphNodeLimit && (
                <button
                  type="button"
                  disabled={isLoadingWorldMemory || !worldMemoryGraphMeta.nextCursor}
                  onClick={() => void loadWorldMemoryGraph({
                    query: debouncedSearchQuery || undefined,
                    cursor: worldMemoryGraphMeta.nextCursor,
                    append: true,
                  })}
                >
                  Load next
                </button>
              )}
              {!loadAllActive && hasLoadedWorldMemory && (Boolean(worldMemoryGraphMeta.nextCursor) || worldMemoryGraphMeta.hasMore) && worldMemoryGraph.nodes.length >= graphNodeLimit && (
                <span title="The map shows as many records as the limit allows. Raise the limit to load more.">
                  Limit reached
                </span>
              )}
            </div>
          )}
          </div>
          <Suspense fallback={null}><NodeStudio showNames={showNodeNames} onNamedScene={showBuildNames} onClearanceChange={setBuildClearance} engine={fgRef} cameraLocked={cameraLocked} mapReady={rendererLifecycle.health.status==='ready'} visible={buildVisible&&!wholeMemory} key={activeWorkspaceId} workspaceId={activeWorkspaceId} drafts={buildDrafts.current} workspaceHandle={buildWorkspaceHandle} onSaved={rememberConstruct} onSceneSummaryChange={setBuildSceneSummary} selectedEntity={selectedNode} nodeConstruct={nodeConstruct&&activeWorkspaceId===constructLaunchWorkspace.current?nodeConstruct:activeWorkspace.nodeConstruct} initialRefinePrompt={initialBuildRefinePrompt} launchPicture={buildPicture} open={nodeStudioOpen} onOpen={()=>{setBuildVisible(true);setNodeStudioOpen(true);}} onClose={()=>setNodeStudioOpen(false)} onSceneActive={(active,nodes=0,links=0)=>{setBuildSceneActive(active);setBuildStats({nodes,links});}} mapNodes={filteredGraphData.nodes} mapLinks={filteredGraphData.links} memoryScope={{provenance:activeWorkspace.provenance,...(activeWorkspace.sourceIds?.length?{sourceIds:activeWorkspace.sourceIds}:{}),...(analysisMapObjectIds?{objectIds:analysisMapObjectIds}:{})}}/></Suspense>
      {showSourceFilter&&<Suspense fallback={null}><MemorySourceFilter returnFocus={filterButtonRef} value={activeWorkspace?.provenance} nodes={worldMemoryGraph.nodes} excluded={activeWorkspace.excludedRecordIds||[]} onApply={(provenance,excluded)=>{if(JSON.stringify(normalizeMemoryProvenance(provenance))===JSON.stringify(activeWorkspace.provenance))updateRecordExclusions(excluded||[]);else applySourceFilter(provenance,excluded);}} onClose={()=>setShowSourceFilter(false)}/></Suspense>}
        </div>
          {focusedCluster&&<NeuralClusterStory showHeading={false} cluster={focusedCluster} nodes={focusedStoryNodes} selectedNodeId={selectedNode?.id} onSelect={handleNodeClick} onClear={handleResetView}/>}
        </div>

        {transferMode && memoryView==='graph' && !graphPrivate && !isMapOnly && <Suspense fallback={null}>
          <NeuralGraphTransfer key={JSON.stringify([activeWorkspaceId,transferMode])} mode={transferMode} viewKey={transferViewKey} liveView={liveTransferView}
            graph={filteredGraphData} selectedNode={selectedNode?.id} selectedLink={!selectedNode?selectedConnection?.id:undefined}
            busy={graphLoadBusy||isLoadingConnections||!presentationGraphReady}
            incomplete={!!worldMemoryGraphMeta.hasMore||!!worldMemoryGraphMeta.nextCursor||!!worldMemoryGraphMeta.connectionsIncomplete}
            focusedIds={focusedCluster?.nodeIds}
            onClose={()=>setTransferMode(null)}
            returnFocus={()=>graphContainerElement?.closest('.neural-map-shell')?.querySelector<HTMLElement>('button[aria-label="Map tools"]')?.focus({preventScroll:true})}/>
        </Suspense>}
        {!transferMode && selectedConnection && !minimizedLink && !selectedNode && !analysisPanelOpen && <NeuralConnectionDetails key={selectedConnection.id} connection={selectedConnection}
          locked={cameraLocked}
          onFit={pairCanFit?()=>{
            const ok=fgRef.current?.fitConnection?.(graphContainerElement?.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches?0:380)??false;
            if(ok)setFittedLink(selectedConnection.id);
            return ok;
          }:undefined}
          onTransfer={isMapOnly?undefined:()=>setTransferMode('share')}
          source={graphNodeById.get(String(selectedConnection.source))?.entity || entities.find(entity=>entity.id===selectedConnection.source)}
          target={graphNodeById.get(String(selectedConnection.target))?.entity || entities.find(entity=>entity.id===selectedConnection.target)}
          onClose={closeConnection} onInspectNode={inspectNodeById}/>}

        {!transferMode && selectedNode && !analysisPanelOpen && <NeuralNodeDetails key={JSON.stringify([activeWorkspaceId,selectedNode.id])} entity={selectedNode}
          onRecordRefused={retireRefusedRecord} sourceExport={!ticketForView&&!pendingEdit&&!inspectEdit}
          onTransfer={isMapOnly?undefined:()=>setTransferMode('share')}
          onHide={()=>updateRecordExclusions([...new Set([...(activeWorkspace.excludedRecordIds||[]),String(selectedNode.metadata?.worldMemoryNodeId||selectedNode.id)])])}
          storyReason={focusedCluster?storyMembershipReason(selectedNode.id,activeStoryLead?.id,focusedCluster,focusedStoryNodes,filteredGraphData.links):undefined}
          onOpenArticle={neuralSourceArticle(selectedNode) ? () => openWindow('reader', 'Article Reader', neuralSourceArticle(selectedNode, Object.values(useNewsStore.getState().globalNews).flat()), {width:1000,height:700}) : undefined}
          onOpenImportedSource={typeof selectedNode.metadata?.analyticsSourceId==='string'?()=>openWindow('analytics','Analytics',{sourceId:selectedNode.metadata.analyticsSourceId,unitId:typeof selectedNode.metadata.sourceUnitId==='string'?selectedNode.metadata.sourceUnitId:undefined,quote:typeof selectedNode.metadata.quote==='string'?selectedNode.metadata.quote:undefined}):undefined}
          relations={readRelations} totalConnections={selectedGraphConnections.length}
          onClose={()=>setSelectedNode(null)}
          onInspectNode={inspectNodeById}
          onInspectConnection={inspectConnection}
          onAddLink={graphSource==='entity-db'?()=>{setLinkTargetId('');setLinkLabel('');setShowAddLinkModal(true);}:undefined}/>}

        {storyColumnReserved && !selectedNode && !selectedConnection && <p className="neural-story-reading-hint" role="note">Choose a publication on the map or in the timeline to read it here.</p>}

        {showAddLinkModal && selectedNode && (
          <div className="absolute inset-0 z-50 bg-black/80 flex items-center justify-center p-6">
            <div className="ge-card p-8 max-w-md w-full">
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3 text-(--ge-accent)">
                  <Plus className="w-6 h-6" />
                  <h3 className="text-lg font-semibold">Add Connection</h3>
                </div>
                <button onClick={() => setShowAddLinkModal(false)} className="text-(--ge-ink-3) hover:text-(--ge-ink)">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="space-y-4 mb-6">
                <div>
                  <label className="block text-xs font-semibold text-(--ge-ink-3) mb-2">Source Entity</label>
                  <div className="p-3 bg-[#1A1F2E] rounded-lg border border-(--ge-hair) text-(--ge-ink-2) font-semibold">
                    {selectedNode.name}
                  </div>
                </div>
                
                <div>
                  <label className="block text-xs font-semibold text-(--ge-ink-3) mb-2">Target Entity</label>
                  <select 
                    value={linkTargetId}
                    onChange={(e) => setLinkTargetId(e.target.value)}
                    className="w-full bg-(--ge-field) border border-(--ge-hair) rounded-lg p-3 text-sm text-(--ge-ink-2) focus:outline-none"
                  >
                    <option value="">Select an entity...</option>
                    {entities.filter(e => e.id !== selectedNode.id).map(e => (
                      <option key={e.id} value={e.id}>{e.name} ({e.type})</option>
                    ))}
                  </select>
                </div>
                
                <div>
                  <label className="block text-xs font-semibold text-(--ge-ink-3) mb-2">Relationship Label</label>
                  <input 
                    type="text"
                    value={linkLabel}
                    onChange={(e) => setLinkLabel(e.target.value)}
                    placeholder="e.g., works for, located in, knows..."
                    className="w-full bg-(--ge-field) border border-(--ge-hair) rounded-lg p-3 text-sm text-(--ge-ink-2) focus:outline-none"
                  />
                </div>
              </div>
              
              <div className="flex justify-end gap-4">
                <button 
                  onClick={() => setShowAddLinkModal(false)}
                  className="ge-btn ge-btn-small"
                >
                  Cancel
                </button>
                <button 
                  onClick={() => {
                    if (linkTargetId && linkLabel.trim()) {
                      // An operator-asserted link: the relation type comes from the shared
                      // ontology (free text stays the label) and its support is recorded as an
                      // operator review, not source evidence or calibrated confidence.
                      const requestedType = normalizeWorldMemoryRelationType(linkLabel.trim());
                      useEntityStore.getState().addConnection({
                        source: selectedNode.id,
                        target: linkTargetId,
                        label: linkLabel.trim(),
                        relationType: WORLD_MEMORY_RELATION_ONTOLOGY[requestedType] ? requestedType : 'linked_to',
                        strength: 0.8,
                        status: 'verified',
                        metadata: { basis: 'operator_assertion', supportClass: 'operator_review', assertedIn: 'neural-map', assertedAt: new Date().toISOString() },
                      }, { bypassFreeze: true });
                      setShowAddLinkModal(false);
                      setLinkTargetId('');
                      setLinkLabel('');
                    }
                  }}
                  disabled={!linkTargetId || !linkLabel.trim()}
                  className="ge-btn ge-btn-primary"
                >
                  Create Link
                </button>
              </div>
            </div>
          </div>
        )}

        {analysisPanelOpen ? (
          <Suspense fallback={null}>
            <AnalysisPanel
              isOpen={analysisPanelOpen}
              onExpandedChange={setResearchWorkspaceExpanded}
              onToggle={() => setIsAnalysisOpen(!isAnalysisOpen)}
              workspaceId={activeWorkspaceId}
              sourceIds={activeWorkspace?.isIsolated && activeWorkspace.sourceIds?.length ? activeWorkspace.sourceIds : activeWorkspace.cleared?[]:undefined}
              provenance={activeWorkspace?.provenance}
              objectIds={analysisMapObjectIds}
              viewSnapshot={analysisViewSnapshot}
              onMemoryCitation={id => {
                const node = graphData.nodes.find(node => node.id === id || node.entity?.id === id || node.entity?.metadata?.canonicalObjectId === id);
                if (node?.entity) setSelectedNode(node.entity);
              }}
              onMemoryMap={(id,label)=>{
                // Source inspection is not an app-wide graph load. This
                // separate operator click creates one bounded exact-ID map.
                if(activeWorkspace.cleared)return;
                createEntityWorkspace({id,name:label},{includeNeighbours:true,nodeLimit:100,...(activeWorkspace?.sourceIds?.length?{sourceIds:activeWorkspace.sourceIds}:{})});
                setIsAnalysisOpen(false);
              }}
              clusters={analysisClusters}
              focusedClusterId={focusedClusterId}
              storyLeadId={activeStoryLead?.entity?.metadata?.canonicalObjectId as string||activeStoryLead?.entity?.id}
              graphRevision={worldMemoryGraphMeta.graphRevision ?? worldMemoryRevision ?? 0}
              policyFingerprint={worldMemoryGraphMeta.policyFingerprint}
              selectedNode={selectedNode}
              buildSceneSummary={buildSceneSummary}
              entitiesOverride={analysisEntitiesOverride}
              connectionsOverride={analysisConnectionsOverride}
              onLegacyReportsModeChange={setLegacyAnalysisRequested}
              analysisContext={{
                scope: neuralScopes.find((scope) => scope.id === neuralScope)?.label || neuralScope,
                view: activeNeuralTabConfig.label,
                objective: activeNeuralTabConfig.goal,
              }}
              graphHealth={graphSource === 'world-memory' ? {
                integrity: worldMemoryGraphMeta.diagnostics?.integrity || (graphNodeCount ? 'sparse' : 'empty'),
                truncated: worldMemoryGraphMeta.hasMore,
                returnedNodes: graphNodeCount,
                totalEligible: worldMemoryGraphMeta.totalEligible,
                rejectedInvalidLabelCount: worldMemoryGraphMeta.diagnostics?.rejectedInvalidLabelCount || 0,
                orphanNodeCount: worldMemoryGraphMeta.diagnostics?.orphanNodeCount || 0,
              } : undefined}
            />
          </Suspense>
        ) : null}
      </div>
      )}
    </div>
  );
}
