import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startFlashWirePoller } from '../src/features/external-apps/runtime/flashWireService';
import { useFlashWireStore } from '../src/store/useFlashWireStore';

const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const priorFetch = globalThis.fetch;
const priorState = useFlashWireStore.getState();
const priorClearTimeout = globalThis.clearTimeout;
const timeouts = new Map<number, () => void>();
const requests: { signal: AbortSignal; resolve: (value: Response) => void }[] = [];
let id = 0;
Object.defineProperty(globalThis, 'window', { configurable: true, value: {
  setTimeout: (callback: () => void) => { timeouts.set(++id, callback); return id; },
  clearTimeout: (handle: number) => { timeouts.delete(handle); },
} });
globalThis.clearTimeout = ((handle: number) => timeouts.delete(handle)) as unknown as typeof clearTimeout;
const documentTarget = new EventTarget();
Object.defineProperty(documentTarget, 'visibilityState', { configurable: true, value: 'visible' });
Object.defineProperty(globalThis, 'document', { configurable: true, value: documentTarget });
globalThis.fetch = ((_url: unknown, init: RequestInit) => new Promise<Response>((resolve) => {
  requests.push({ signal: init.signal as AbortSignal, resolve });
})) as typeof fetch;
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
};

try {
  useFlashWireStore.setState((state) => ({ connectedSources: {
    ...state.connectedSources, financial: false, opensecrets: false, email: true, twitter: true,
  } }));
  const first = startFlashWirePoller();
  const second = startFlashWirePoller();
  assert.equal(timeouts.size, 2, 'two subscribers share one recurring timer and one delayed public refresh');
  assert.equal(requests.length, 0, 'startup cannot silently inspect connected Gmail or X');
  first();
  first();
  assert.equal(timeouts.size, 2, 'repeated release cannot consume another subscriber');
  second();
  assert.equal(timeouts.size, 0);

  const replacement = startFlashWirePoller();
  assert.equal(requests.length, 0);
  await settle();
  assert.equal(timeouts.size, 2);
  assert.equal(requests.length, 0, 'replacement lifetime cannot resurrect OAuth polling');
  replacement();
  assert.equal(timeouts.size, 0);

  const app = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(app, /if \(cancelled\) return;\s*stopPoller = startFlashWirePoller\(\)/);
  assert.doesNotMatch(app, /stopFlashWirePoller/);
} finally {
  globalThis.fetch = priorFetch;
  useFlashWireStore.setState({ ...priorState, connectedSources: { ...priorState.connectedSources } });
  globalThis.clearTimeout = priorClearTimeout;
  if (priorDocument) Object.defineProperty(globalThis, 'document', priorDocument);
  else Reflect.deleteProperty(globalThis, 'document');
  if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
  else Reflect.deleteProperty(globalThis, 'window');
}
console.log('Flash Wire subscription lifetime contracts passed.');
