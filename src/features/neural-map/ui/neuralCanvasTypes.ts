import type { NeuralCameraPose } from './neuralViewState';
import type {NeuralStoryLayout,StoryLabelSize} from './neuralStoryLayout';
/** Side-effect-free contract shared by the independently loaded renderers. */
export type NeuralGraphCanvasProps = {
  rendererKey: string;
  width: number;
  height: number;
  graphData: { nodes: unknown[]; links: unknown[] };
  isLargeGraph: boolean;
  useCompactNodeObjects: boolean;
  useDetailedNodeObjects: boolean;
  neuralScope: string;
  /** Exact source-scoped links keep their recorded arrows without claiming a causality view. */
  showRecordedDirections?: boolean;
  cameraLocked: boolean;
  /** Retain camera/layout/GPU ownership while a covering AI workspace is active. */
  paused?: boolean;
  /** Selection dims context; it never removes records or adds relationships. */
  focusedNodeIds?: readonly string[];
  captionNodeIds?: readonly string[];
  /** Suppress area controls in other presentations, and keep explicit selections labelled. */
  densityOverview?: boolean;
  /** Suppress summaries while inspecting a connection, keeping the area return pose. */
  onReopenConnection?: () => void;
  onDismissConnection?: () => void;
  inspectingConnection?: {id:string; source:string; target:string};
  /** A finished read can organize a previously blank map once. Recheck for
   * pointer/camera intervention before applying an asynchronous layout. */
  corpusReadSettled?: boolean;
  /** A partial read cannot support claims about disconnected components. */
  corpusIncomplete?: boolean;
  /** Only set when the renderer omitted loaded edges, cleared on recovery. */
  onLimitedLinks?: (shown: number | undefined) => void;
  mayArrangeCorpus?: () => boolean;
  densityAnchorIds?: readonly string[];
  /** Scope for ephemeral area navigation, including policy and graph revision. */
  areaScopeKey?: string;
  onAreaRecord?: (node: unknown) => void;
  onReturnToAreas?: () => void;
  /** Settled on-screen point count while area summaries are shown. */
  onAreaCount?: (visible: number | undefined) => void;
  /** A Story has a stable lead independent of the currently inspected member. */
  storyLeadId?: string;
  /** Space for the floating reader in a story, independent of which record is selected. */
  storyReaderInset?: number;
  initialStoryCamera?: NeuralCameraPose;
  initialStoryDistance?: number;
  /** Internal presentation contract; canonical/overview nodes stay untouched. */
  storyLayout?: NeuralStoryLayout;
  onStoryLabelSizes?: (sizes:Record<string,StoryLabelSize>)=>void;
  selectedNodeId?: string;
  initialCameraPose?: {position:{x:number;y:number;z:number};target:{x:number;y:number;z:number}};
  layoutRestored?: boolean;
  compactSelectedLabel?: boolean;
  compactCaptions?: boolean;
  onSaveLayout?: () => void;
  onCameraSettled?: (pose: NeuralCameraPose, storyDistance?:number) => void;
  onEngineStop: () => void;
  onNodeClick: (node: unknown) => void;
  onLinkClick: (link: unknown) => void;
  onNodeHover: (node: unknown) => void;
  onResetView: () => void;
  onToggleCameraLock: () => void;
  /** Frame every record; absent where the host has no whole-map frame. */
  onFitMap?: () => void;
  /** The places an arrangement the operator just pressed gives the records. */
  onArranged?: (places: readonly { x: number; y: number; z: number }[]) => void;
  fitDisabled?: boolean;
  onZoom: (direction: 'in' | 'out') => void;
  onRecoveryNeeded: () => void;
};

// Rendering policy, not a data limit. Exactly 2,000 still uses ForceGraph.
export function neuralRendererMode(nodeCount: number): 'force' | 'overview' {
  return nodeCount > 2000 ? 'overview' : 'force';
}
