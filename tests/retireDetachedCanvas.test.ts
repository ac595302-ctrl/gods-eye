import assert from 'node:assert/strict';
import { retireDetachedCanvas } from '../src/features/neural-map/ui/retireDetachedCanvas';
const keys = ['document', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] as const;
const before = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const frames = new Map<number, () => void>(), timers = new Map<number, () => void>(); let id = 0, calls = 0;
try {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { hidden: false } });
  globalThis.requestAnimationFrame = callback => { frames.set(++id, () => callback(0)); return id; };
  globalThis.cancelAnimationFrame = handle => { frames.delete(handle); };
  globalThis.setTimeout = ((callback: () => void) => { timers.set(++id, callback); return id; }) as any;
  globalThis.clearTimeout = ((handle: number) => { timers.delete(handle); }) as any;
  retireDetachedCanvas(() => calls++); assert.equal(calls, 0);
  const first = [...frames.values()][0]; frames.clear(); first(); assert.equal(calls, 0);
  [...frames.values()][0](); assert.equal(calls, 1); assert.equal(timers.size, 0);
  retireDetachedCanvas(() => calls++); [...timers.values()][0](); assert.equal(calls, 2); assert.equal(frames.size, 0);
  (document as any).hidden = true; retireDetachedCanvas(() => calls++); assert.equal(calls, 3);
} finally { for (const [key, descriptor] of before) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } }
console.log('Detached GPU owners retire after compositor frames, exactly once, with a bounded hidden fallback.');
