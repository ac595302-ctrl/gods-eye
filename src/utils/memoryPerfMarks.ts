export const MEMORY_PERF_REQUEST_ID_KEY = 'gods-eye-memory-request-id';

export const MEMORY_PERF_MARKS = {
  click: 'memory:click',
  shellMounted: 'memory:shell-mounted',
  chunkStart: 'memory:chunk-start',
  chunkReady: 'memory:chunk-ready',
  routeRequest: 'memory:route-request',
  catalogObjectsRequest: 'memory:catalog-objects-request',
  catalogObjectsReady: 'memory:catalog-objects-ready',
  catalogRelationsRequest: 'memory:catalog-relations-request',
  catalogRelationsReady: 'memory:catalog-relations-ready',
  firstRows: 'memory:first-rows',
  hydrationComplete: 'memory:hydration-complete',
  graphRequest: 'memory:graph-request',
  graphResponseComplete: 'memory:graph-response-complete',
  graphStateCommitted: 'memory:graph-state-committed',
  neuralRouteMounted: 'memory:neural-route-mounted',
  neuralCachePainted: 'memory:neural-cache-painted',
  neuralDataReady: 'memory:neural-data-ready',
  neuralLayoutReady: 'memory:neural-layout-ready',
  neuralRouteInteractive: 'memory:neural-route-interactive',
  canvasAttached: 'memory:canvas-attached',
  rendererInit: 'memory:renderer-init',
  firstRenderedFrame: 'memory:first-rendered-frame',
  graphUpdateRendered: 'memory:graph-update-rendered',
  controlsInteractive: 'memory:controls-interactive',
  engineReady: 'memory:engine-ready',
  engineStop: 'memory:engine-stop',
  cameraRestored: 'memory:camera-restored',
} as const;

export type MemoryPerfMarkName = (typeof MEMORY_PERF_MARKS)[keyof typeof MEMORY_PERF_MARKS];

export type MemoryPerfDetail = {
  position?: {x:number;y:number;z:number};
  target?: {x:number;y:number;z:number};
  renderer?: 'batched-overview';
  drawCalls?: number;
  bufferBytes?: number;
  requestId?: string;
  route?: string;
  view?: string;
  endpoint?: string;
  limit?: number;
  cursor?: string;
  offset?: number;
  durationMs?: number;
  byteSize?: number;
  rowCount?: number;
  nodeCount?: number;
  linkCount?: number;
  graphRevision?: number;
  workspaceId?: string;
  freshness?: 'fresh' | 'stale-revision' | 'unverified';
  attempt?: number;
  retried?: boolean;
  aborted?: boolean;
  coalesced?: boolean;
  cold?: boolean;
  policyProfile?: string;
  fromCache?: boolean;
  cache?: 'hit' | 'miss' | 'bypass';
  errorCode?: string;
  constructorMs?: number;
  dbOpenMs?: number;
  countMs?: number;
  pageMs?: number;
};

function canUsePerformance() {
  return typeof performance !== 'undefined' && typeof performance.mark === 'function';
}

const MAX_RETAINED_ENTRIES_PER_MARK = 64;
const retainedMarkCounts = new Map<string, number>();

export function createMemoryRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `memory-${Date.now().toString(36)}`;
}

export function rememberMemoryRequestId(requestId: string) {
  try {
    sessionStorage.setItem(MEMORY_PERF_REQUEST_ID_KEY, requestId);
  } catch {
    // Telemetry must never block window launch.
  }
}

export function currentMemoryRequestId() {
  try {
    return sessionStorage.getItem(MEMORY_PERF_REQUEST_ID_KEY) || undefined;
  } catch {
    return undefined;
  }
}

export function markMemory(name: MemoryPerfMarkName, detail: MemoryPerfDetail = {}) {
  if (!canUsePerformance()) return;
  try {
    const retained = retainedMarkCounts.get(name) || 0;
    if (retained >= MAX_RETAINED_ENTRIES_PER_MARK && typeof performance.clearMarks === 'function') {
      performance.clearMarks(name);
      retainedMarkCounts.set(name, 0);
    }
    performance.mark(name, { detail });
    retainedMarkCounts.set(name, (retainedMarkCounts.get(name) || 0) + 1);
  } catch {
    // Older engines may reject the detail option. The fallback must remain
    // bounded and telemetry must never turn into a route-breaking exception.
    try {
      const retained = retainedMarkCounts.get(name) || 0;
      if (retained >= MAX_RETAINED_ENTRIES_PER_MARK && typeof performance.clearMarks === 'function') {
        performance.clearMarks(name);
        retainedMarkCounts.set(name, 0);
      }
      performance.mark(name);
      retainedMarkCounts.set(name, (retainedMarkCounts.get(name) || 0) + 1);
    } catch {
      // Instrumentation is best-effort only.
    }
  }
}

export function memoryPerfEnabled() {
  if (typeof window === 'undefined') {
    return process.env.GODS_EYE_MEMORY_PERF === '1';
  }
  try {
    return window.localStorage.getItem('gods-eye-memory-perf') === '1';
  } catch {
    return false;
  }
}

export function logMemoryPerf(event: string, detail: MemoryPerfDetail & { durationMs?: number } = {}) {
  if (!memoryPerfEnabled()) return;
  console.info(JSON.stringify({ event, ...detail }));
}
