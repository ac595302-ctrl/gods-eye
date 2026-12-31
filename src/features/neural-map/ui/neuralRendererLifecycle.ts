import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { observeNeuralViewportSize } from './neuralViewportSize';

export type NeuralRendererStatus =
  | 'waiting-for-data'
  | 'initializing'
  | 'ready'
  | 'zero-size'
  | 'context-lost'
  | 'scene-empty'
  | 'recovering'
  | 'paused';

export type NeuralRendererHealth = {
  status: NeuralRendererStatus;
  containerMounted: boolean;
  width: number;
  height: number;
  dataNodeCount: number;
  dataLinkCount: number;
  canvasMounted: boolean;
  canvasWidth: number;
  canvasHeight: number;
  cameraFinite: boolean;
  webglContextLost: boolean;
  recoveryAttempts: number;
  lastFrameAt?: number;
};

export function finiteVector3(value: unknown): value is { x: number; y: number; z: number } {
  if (!value || typeof value !== 'object') return false;
  const vector = value as { x?: unknown; y?: unknown; z?: unknown };
  return [vector.x, vector.y, vector.z].every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate));
}

export function isCanvasHealthy(
  canvas: { isConnected?: boolean; width: number; height: number; clientWidth?: number; clientHeight?: number } | null | undefined,
  webglContextLost: boolean
): boolean {
  return Boolean(
    canvas &&
    canvas.isConnected &&
    canvas.width > 1 &&
    canvas.height > 1 &&
    (canvas.clientWidth === undefined || canvas.clientWidth > 0) &&
    (canvas.clientHeight === undefined || canvas.clientHeight > 0) &&
    !webglContextLost
  );
}

export function useObservedElementSize<T extends HTMLElement>() {
  const [element, setElement] = useState<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((next: T | null) => setElement(next), []);

  useLayoutEffect(() => {
    if (!element) return undefined;
    const publish = (next: { width: number; height: number }) => setSize(current => current.width === next.width && current.height === next.height ? current : next);
    // The first size is known before the first paint; the observer's own first answer comes a frame later.
    const box = element.getBoundingClientRect();
    publish({ width: Math.round(box.width), height: Math.round(box.height) });
    return observeNeuralViewportSize(element, publish);
  }, [element]);

  return { ref, element, size };
}

type ForceGraphHandle = {
  cameraPosition?: (...args: unknown[]) => unknown;
  scene?: () => { children?: unknown[] } | null;
};

// A healthy first WebGL scene can take more than one second to attach on a
// cold browser/GPU process. Recover only after a meaningful startup grace
// period so the watchdog does not tear down legitimate initialization work.
const RENDERER_STARTUP_GRACE_MS = 4_000;

export function useNeuralRendererLifecycle(input: {
  element: HTMLElement | null;
  size: { width: number; height: number };
  dataNodeCount: number;
  dataLinkCount: number;
  active: boolean;
  graphIdentity: string;
  /**
   * Canonical graph revision/query identity. A logical workspace can keep the
   * same UI identity while its backing graph changes; recovery attempts from an
   * older dataset must not poison the new renderer generation.
   */
  dataRevision?: string | number;
  graphRef: MutableRefObject<ForceGraphHandle | null>;
  disposeSceneObjects: () => void;
}) {
  const { element, size, dataNodeCount, dataLinkCount, active, graphIdentity, dataRevision, graphRef, disposeSceneObjects } = input;
  const lifecycleIdentity = `${graphIdentity}:${String(dataRevision ?? 'unversioned')}`;
  const recoveryIdentity = `${lifecycleIdentity}:${dataNodeCount}:${dataLinkCount}`;
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState<NeuralRendererStatus>('waiting-for-data');
  const statusRef = useRef(status);
  statusRef.current = status;
  const lifecycleIdentityRef = useRef(lifecycleIdentity);
  lifecycleIdentityRef.current = lifecycleIdentity;
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [cameraFinite, setCameraFinite] = useState(true);
  // Other records, or a return to the map, take their new canvas in the same picture. Set after the picture (as until
  // 23 Dec 2026), each load first started a canvas and then built a second one in its place.
  const drawing = active ? lifecycleIdentity : '';
  const [drawn, setDrawn] = useState(drawing);
  if (drawn !== drawing) {
    setDrawn(drawing);
    if (active) { setGeneration((current) => current + 1); setWebglContextLost(false); setCameraFinite(true); }
  }
  const generationRef = useRef(generation);
  generationRef.current = generation;
  const [canvasState, setCanvasState] = useState({ mounted: false, width: 0, height: 0 });
  const [lastFrameAt, setLastFrameAt] = useState<number | undefined>(undefined);
  const recoveryAttemptsRef = useRef(new Map<string, number>());
  const previousActiveRef = useRef(active);
  const previousGraphIdentityRef = useRef(lifecycleIdentity);

  const commitStatus = useCallback((next: NeuralRendererStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const requestRecovery = useCallback((reason: NeuralRendererStatus = 'recovering') => {
    const attempts = recoveryAttemptsRef.current.get(recoveryIdentity) || 0;
    if (attempts >= 2) {
      commitStatus(reason === 'context-lost' ? 'context-lost' : 'scene-empty');
      return false;
    }
    recoveryAttemptsRef.current.set(recoveryIdentity, attempts + 1);
    commitStatus('recovering');
    disposeSceneObjects();
    graphRef.current = null;
    setGeneration((current) => current + 1);
    return true;
  }, [commitStatus, disposeSceneObjects, graphRef, recoveryIdentity]);

  useEffect(() => {
    recoveryAttemptsRef.current.clear();
  }, [lifecycleIdentity]);

  useEffect(() => {
    const wasActive = previousActiveRef.current;
    const identityChanged = previousGraphIdentityRef.current !== lifecycleIdentity;
    previousActiveRef.current = active;
    previousGraphIdentityRef.current = lifecycleIdentity;

    if (!active) {
      commitStatus('paused');
      setCanvasState({ mounted: false, width: 0, height: 0 });
      disposeSceneObjects();
      graphRef.current = null;
      return;
    }

    if (!wasActive || identityChanged) {
      // The canvas before this one put its own scene away when it left; graphRef holds the new one already.
      commitStatus(dataNodeCount === 0 ? 'waiting-for-data' : 'initializing');
    }
  }, [active, commitStatus, dataNodeCount, disposeSceneObjects, graphRef, lifecycleIdentity]);

  useEffect(() => {
    if (!active || !element) return undefined;
    let attachedCanvas: HTMLCanvasElement | null = null;
    let detachCanvas: (() => void) | undefined;

    const attach = () => {
      const canvas = element.querySelector('canvas');
      if (canvas === attachedCanvas) return;
      detachCanvas?.();
      detachCanvas = undefined;
      attachedCanvas = canvas;

      if (!canvas) {
        setCanvasState({ mounted: false, width: 0, height: 0 });
        return;
      }

      const refreshCanvas = () => setCanvasState({ mounted: true, width: canvas.width, height: canvas.height });
      const onContextLost = (event: Event) => {
        event.preventDefault();
        setWebglContextLost(true);
        commitStatus('context-lost');
      };
      const onContextRestored = () => {
        setWebglContextLost(false);
        requestRecovery('recovering');
      };
      canvas.addEventListener('webglcontextlost', onContextLost);
      canvas.addEventListener('webglcontextrestored', onContextRestored);
      refreshCanvas();
      detachCanvas = () => {
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
      };
    };

    attach();
    const observer = new MutationObserver(attach);
    observer.observe(element, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      detachCanvas?.();
    };
  }, [active, commitStatus, element, generation, requestRecovery]);

  useEffect(() => {
    if (!active) return;
    if (size.width <= 1 || size.height <= 1) {
      commitStatus('zero-size');
      return;
    }
    if (dataNodeCount === 0) {
      statusRef.current = 'waiting-for-data';
      setStatus('waiting-for-data');
      return;
    }
    commitStatus(statusRef.current === 'ready' ? 'ready' : 'initializing');
    const scheduledIdentity = lifecycleIdentity;
    const scheduledGeneration = generation;
    const timer = window.setTimeout(() => {
      if (lifecycleIdentityRef.current !== scheduledIdentity || generationRef.current !== scheduledGeneration) return;
      if (statusRef.current === 'ready') return;
      if (statusRef.current !== 'initializing' && statusRef.current !== 'recovering') return;
      if (webglContextLost) {
        requestRecovery('context-lost');
        return;
      }
      const canvas = element?.querySelector('canvas');
      const canvasHealthy = isCanvasHealthy(canvas, webglContextLost);
      if (!canvasHealthy) requestRecovery('scene-empty');
    }, RENDERER_STARTUP_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [active, commitStatus, dataNodeCount, element, generation, graphRef, lifecycleIdentity, requestRecovery, size.height, size.width, webglContextLost]);

  const onEngineStop = useCallback(() => {
    const currentCamera = graphRef.current?.cameraPosition?.();
    if (!finiteVector3(currentCamera)) {
      graphRef.current?.cameraPosition?.({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: 0 }, 0);
    }
    // three-forcegraph resumes its engine after every prop update, so this
    // callback can fire on consecutive ticks. Only commit state on a real
    // transition; unconditional updates re-render the map, which re-feeds
    // ForceGraph and loops the renderer at frame rate.
    setCameraFinite(true);
    setWebglContextLost(false);
    if (statusRef.current !== 'ready') setLastFrameAt(Date.now());
    statusRef.current = 'ready';
    setStatus('ready');
  }, [graphRef]);

  const health = useMemo<NeuralRendererHealth>(() => ({
    status,
    containerMounted: Boolean(element),
    width: size.width,
    height: size.height,
    dataNodeCount,
    dataLinkCount,
    canvasMounted: canvasState.mounted,
    canvasWidth: canvasState.width,
    canvasHeight: canvasState.height,
    cameraFinite,
    webglContextLost,
    recoveryAttempts: recoveryAttemptsRef.current.get(recoveryIdentity) || 0,
    lastFrameAt,
  }), [cameraFinite, canvasState.height, canvasState.mounted, canvasState.width, dataLinkCount, dataNodeCount, element, lastFrameAt, recoveryIdentity, size.height, size.width, status, webglContextLost]);

  return {
    rendererKey: `neural-renderer-${generation}`,
    canRender: active && dataNodeCount > 0 && size.width > 1 && size.height > 1,
    health,
    onEngineStop,
    requestRecovery,
  };
}
