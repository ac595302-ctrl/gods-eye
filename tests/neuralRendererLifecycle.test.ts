import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { finiteVector3, isCanvasHealthy, type NeuralRendererStatus } from '../src/features/neural-map/ui/neuralRendererLifecycle';

// 1. Vector finiteness checks
assert.equal(finiteVector3({ x: 0, y: 1, z: 2 }), true);
assert.equal(finiteVector3({ x: Number.NaN, y: 1, z: 2 }), false);
assert.equal(finiteVector3({ x: 0, y: Infinity, z: 2 }), false);
assert.equal(finiteVector3(null), false);

// 2. Canvas health checks
assert.equal(isCanvasHealthy({ isConnected: true, width: 800, height: 600, clientWidth: 800, clientHeight: 600 }, false), true);
assert.equal(isCanvasHealthy(null, false), false);
assert.equal(isCanvasHealthy(undefined, false), false);
assert.equal(isCanvasHealthy({ isConnected: false, width: 800, height: 600, clientWidth: 800, clientHeight: 600 }, false), false, 'disconnected canvas must be unhealthy');
assert.equal(isCanvasHealthy({ isConnected: true, width: 1, height: 1, clientWidth: 1, clientHeight: 1 }, false), false, '<=1px backing buffer must be unhealthy');
assert.equal(isCanvasHealthy({ isConnected: true, width: 800, height: 600, clientWidth: 0, clientHeight: 600 }, false), false, '0 clientWidth must be unhealthy');
assert.equal(isCanvasHealthy({ isConnected: true, width: 800, height: 600, clientWidth: 800, clientHeight: 0 }, false), false, '0 clientHeight must be unhealthy');
assert.equal(isCanvasHealthy({ isConnected: true, width: 800, height: 600, clientWidth: 800, clientHeight: 600 }, true), false, 'context lost canvas must be unhealthy');

// 3. Static contract assertions on component sources
const source = readFileSync(new URL('../src/features/neural-map/ui/index.tsx', import.meta.url), 'utf8');
const canvas = readFileSync(new URL('../src/features/neural-map/ui/NeuralGraphCanvas.tsx', import.meta.url), 'utf8');
const lifecycle = readFileSync(new URL('../src/features/neural-map/ui/neuralRendererLifecycle.ts', import.meta.url), 'utf8');
assert.match(source, /useObservedElementSize/);
assert.match(source, /useNeuralRendererLifecycle/);
assert.match(source, /rendererKey={rendererLifecycle.rendererKey}/);
assert.match(canvas, /key={rendererKey}/);
const forceCanvas = readFileSync(new URL('../src/features/neural-map/ui/NeuralForceCanvas.tsx', import.meta.url), 'utf8');
assert.match(forceCanvas, /key={rendererKey}/);
assert.match(source, /data-testid="neural-renderer-status"/);
assert.match(source, /waiting for data/);
assert.match(lifecycle, /'waiting-for-data'/);
assert.match(lifecycle, /setStatus\('waiting-for-data'\)/);
assert.doesNotMatch(lifecycle, /if \(dataNodeCount === 0\) \{\s*setStatus\('initializing'\)/);
assert.doesNotMatch(source, /resizeObserver.observe(containerRef.current)/, 'the graph must not retain the one-shot ref observer');
assert.match(source, /analysisEntitiesOverride/);
assert.match(source, /analysisPanelOpen\?analysisSourceProjection\([^\n]+:\{entities:EMPTY_ANALYSIS_ENTITIES,connections:EMPTY_ANALYSIS_CONNECTIONS\}/,'closed analysis retains shared empty projections; open previews are bounded before copying');
assert.doesNotMatch(source, /and graph diagnostics/);

// Watchdog invariants:
assert.match(lifecycle, /if \(statusRef\.current === 'ready'\) return;/);
assert.match(lifecycle, /if \(statusRef\.current !== 'initializing' && statusRef\.current !== 'recovering'\) return;/);
assert.match(lifecycle, /lifecycleIdentityRef\.current !== scheduledIdentity/);
assert.match(lifecycle, /generationRef\.current !== scheduledGeneration/);
assert.match(lifecycle, /recoveryAttemptsRef\.current\.clear\(\)/);
assert.doesNotMatch(lifecycle, /recoveryAttemptsRef\.current\.delete/);
assert.doesNotMatch(lifecycle, /sceneChildren === 0/);
assert.match(lifecycle, /statusRef\.current = 'ready';\s*setStatus\('ready'\);/);

// 4. Behavioral simulation of watchdog and lifecycle state machine with fake timers
class LifecycleSimulator {
  status: NeuralRendererStatus = 'initializing';
  statusRef = { current: 'initializing' as NeuralRendererStatus };
  lifecycleIdentity: string;
  lifecycleIdentityRef: { current: string };
  generation = 0;
  generationRef = { current: 0 };
  recoveryAttempts = new Map<string, number>();
  recoveryLog: Array<{ reason: string; generation: number }> = [];
  canvas: { isConnected: boolean; width: number; height: number; clientWidth: number; clientHeight: number } | null = {
    isConnected: true,
    width: 800,
    height: 600,
    clientWidth: 800,
    clientHeight: 600,
  };
  webglContextLost = false;

  constructor(graphIdentity = 'default-workspace', dataRevision = '1') {
    this.lifecycleIdentity = `${graphIdentity}:${dataRevision}`;
    this.lifecycleIdentityRef = { current: this.lifecycleIdentity };
  }

  commitStatus(next: NeuralRendererStatus) {
    this.statusRef.current = next;
    this.status = next;
  }

  requestRecovery(reason: NeuralRendererStatus = 'recovering') {
    const recoveryIdentity = `${this.lifecycleIdentity}:86:142`;
    const attempts = this.recoveryAttempts.get(recoveryIdentity) || 0;
    if (attempts >= 2) {
      this.commitStatus(reason === 'context-lost' ? 'context-lost' : 'scene-empty');
      return false;
    }
    this.recoveryAttempts.set(recoveryIdentity, attempts + 1);
    this.commitStatus('recovering');
    this.generation++;
    this.generationRef.current = this.generation;
    this.recoveryLog.push({ reason, generation: this.generation });
    return true;
  }

  startWatchdog() {
    this.commitStatus(this.statusRef.current === 'ready' ? 'ready' : 'initializing');
    const scheduledIdentity = this.lifecycleIdentity;
    const scheduledGeneration = this.generation;

    setTimeout(() => {
      if (this.lifecycleIdentityRef.current !== scheduledIdentity || this.generationRef.current !== scheduledGeneration) return;
      if (this.statusRef.current === 'ready') return;
      if (this.statusRef.current !== 'initializing' && this.statusRef.current !== 'recovering') return;
      if (this.webglContextLost) {
        this.requestRecovery('context-lost');
        return;
      }
      const canvasHealthy = isCanvasHealthy(this.canvas, this.webglContextLost);
      if (!canvasHealthy) this.requestRecovery('scene-empty');
    }, 4000);
  }

  onEngineStop() {
    this.webglContextLost = false;
    this.statusRef.current = 'ready';
    this.status = 'ready';
  }

  changeWorkspace(newIdentity: string) {
    this.lifecycleIdentity = newIdentity;
    this.lifecycleIdentityRef.current = newIdentity;
    this.recoveryAttempts.clear();
    this.generation++;
    this.generationRef.current = this.generation;
    this.commitStatus('initializing');
  }
}

mock.timers.enable({ apis: ['setTimeout'] });
try {
  // Test A: Normal render cycle: engine stops at 3.5s -> reaches 'ready' -> watchdog expires at 4.0s without re-layout
  {
    const sim = new LifecycleSimulator();
    sim.startWatchdog();
    assert.equal(sim.status, 'initializing');

    // D3 simulation progresses and finishes at 3500ms
    mock.timers.tick(3500);
    sim.onEngineStop();
    assert.equal(sim.status, 'ready');
    assert.equal(sim.statusRef.current, 'ready');

    // Watchdog fires at 4000ms: must NOT trigger recovery
    mock.timers.tick(500);
    assert.equal(sim.recoveryLog.length, 0, 'watchdog must not recover a scene that reached ready');
    assert.equal(sim.status, 'ready');

    // Advance 20 seconds: no 5-second recurring loop
    mock.timers.tick(20000);
    assert.equal(sim.recoveryLog.length, 0, 'scene must remain permanently stable in ready state');
    assert.equal(sim.status, 'ready');
  }

  // Test B: Engine stop does not reset recovery attempts, and budget is bounded to 2 attempts
  {
    const sim = new LifecycleSimulator();
    // Simulate failing canvas
    sim.canvas = null;

    // Attempt 1: watchdog triggers recovery at 4000ms
    sim.startWatchdog();
    mock.timers.tick(4000);
    assert.equal(sim.recoveryLog.length, 1);
    assert.equal(sim.status, 'recovering');

    // Suppose engine stopped during recovery
    sim.onEngineStop();
    assert.equal(sim.recoveryAttempts.get(`${sim.lifecycleIdentity}:86:142`), 1, 'engine stop must not delete recovery counter');

    // Attempt 2
    sim.commitStatus('initializing');
    sim.startWatchdog();
    mock.timers.tick(4000);
    assert.equal(sim.recoveryLog.length, 2);
    assert.equal(sim.recoveryAttempts.get(`${sim.lifecycleIdentity}:86:142`), 2);

    // Attempt 3: budget exhausted -> transitions to terminal 'scene-empty'
    sim.commitStatus('initializing');
    sim.startWatchdog();
    mock.timers.tick(4000);
    assert.equal(sim.recoveryLog.length, 2, 'must not trigger 3rd recovery');
    assert.equal(sim.status, 'scene-empty', 'must enter terminal failed state');
  }

  // Test C: Changing lifecycle identity resets recovery attempts
  {
    const sim = new LifecycleSimulator();
    sim.canvas = null;
    sim.startWatchdog();
    mock.timers.tick(4000);
    assert.equal(sim.recoveryAttempts.size, 1);

    // Switch workspace / graph revision
    sim.changeWorkspace('workspace-2:rev-2');
    assert.equal(sim.recoveryAttempts.size, 0, 'switching identity must clear previous recovery attempts');
  }

  // Test D: Stale watchdog timer from old lifecycle identity / generation is ignored
  {
    const sim = new LifecycleSimulator();
    sim.canvas = null;
    sim.startWatchdog(); // scheduled with generation 0 and workspace-1

    mock.timers.tick(2000);
    // User switches workspace before watchdog expires
    sim.changeWorkspace('workspace-2:rev-2');

    // Advance 2000ms more to expire the first timer
    mock.timers.tick(2000);
    assert.equal(sim.recoveryLog.length, 0, 'watchdog callback from stale identity must be ignored');
  }

  // Test E: Genuine WebGL context loss triggers context-lost recovery
  {
    const sim = new LifecycleSimulator();
    sim.webglContextLost = true;
    sim.startWatchdog();
    mock.timers.tick(4000);
    assert.equal(sim.recoveryLog.length, 1);
    assert.equal(sim.recoveryLog[0].reason, 'context-lost');
  }
} finally {
  mock.timers.reset();
}

console.log('Neural renderer lifecycle contract and regression tests passed.');
