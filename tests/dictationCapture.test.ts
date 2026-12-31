import assert from 'node:assert/strict';
import { DictationCapture } from '../src/components/ai/dictationCapture';
import { DICTATION_RATE } from '../src/shared/dictation';
import { speechSamples } from '../src/platform/speech/shared/speech';

// These stand-ins model permission, worklet loading and audio graph teardown without touching a device or playing sound.
const events: string[] = [];
let waitForModule: Promise<void> = Promise.resolve(), getStream: () => Promise<unknown>;
let failRate = false, failSource = false, failResume = false, stopCount = 0;
const stream = { getTracks: () => [{ stop: () => { stopCount++; } }] };
class Context {
  readonly sampleRate: number;
  readonly destination = {};
  readonly audioWorklet = { addModule: async () => { events.push('module'); await waitForModule; } };
  constructor(options?: AudioContextOptions) {
    this.sampleRate = options?.sampleRate ?? 48000;
    events.push(`context:${this.sampleRate}`);
    if (failRate && options) throw new DOMException('Unsupported context rate', 'NotSupportedError');
  }
  createGain() { return { gain: { value: 1 }, connect: () => events.push('muted'), disconnect: () => events.push('sink-disconnected') }; }
  createMediaStreamSource() {
    events.push(`source:${this.sampleRate}`);
    if (failSource && this.sampleRate === DICTATION_RATE) throw new DOMException('Unsupported stream rate', 'NotSupportedError');
    return { connect: () => events.push('source-connected'), disconnect: () => events.push('source-disconnected') };
  }
  async resume() { events.push('resumed'); if (failResume) throw Error('resume failed'); }
  async close() { events.push(`closed:${this.sampleRate}`); }
}
let worklet: Worklet;
class Worklet {
  constructor() { worklet = this; events.push('worklet'); }
  connect(sink: { gain: { value: number } }) { assert.equal(sink.gain.value, 0); }
  disconnect() { events.push('worklet-disconnected'); }
  port = { onmessage: null as ((event: { data: unknown }) => void) | null,
    close: () => events.push('port-closed'), postMessage: () => this.port.onmessage?.({ data: { flushed: true } }) };
}
Object.defineProperties(globalThis, {
  AudioContext: { value: Context, configurable: true },
  AudioWorkletNode: { value: Worklet, configurable: true },
  navigator: { value: { mediaDevices: { getUserMedia: () => { events.push('permission'); return getStream(); } } }, configurable: true },
});
function reset() {
  events.length = 0; waitForModule = Promise.resolve(); getStream = async () => stream;
  failRate = failSource = failResume = false; stopCount = 0;
}
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

reset();
const loading = pending<void>(); waitForModule = loading.promise;
let capture = new DictationCapture(); let starting = capture.start(() => undefined);
assert.deepEqual(events, ['context:16000', 'module']);
loading.resolve(); await starting;
assert.deepEqual(events.slice(0, 8), ['context:16000', 'module', 'worklet', 'muted', 'permission', 'source:16000', 'source-connected', 'resumed']);
worklet!.port.onmessage?.({ data: { samples: new Int16Array([200, -600]), level: .5 } });
const wave = await capture.finish();
assert.deepEqual([...speechSamples(new Uint8Array(wave))!], [200, -600]);
assert.equal(stopCount, 1); assert.ok(events.includes('closed:16000')); assert.ok(events.includes('port-closed'));

reset(); failRate = true;
capture = new DictationCapture(); await capture.start(() => undefined); capture.dispose();
assert.ok(events.includes('source:48000')); assert.ok(events.includes('closed:48000')); assert.equal(stopCount, 1);

reset(); failSource = true;
capture = new DictationCapture(); await capture.start(() => undefined); capture.dispose();
assert.equal(events.filter(event => event === 'permission').length, 1);
assert.ok(events.indexOf('closed:16000') < events.indexOf('context:48000'));
assert.ok(events.includes('source:48000')); assert.ok(events.includes('closed:48000')); assert.equal(stopCount, 1);

reset();
const cancelledModule = pending<void>(); waitForModule = cancelledModule.promise;
capture = new DictationCapture(); starting = capture.start(() => undefined); capture.dispose(); cancelledModule.resolve(); await starting;
assert.ok(!events.includes('permission')); assert.ok(events.includes('closed:16000')); assert.equal(stopCount, 0);

reset();
const permission = pending<unknown>(); getStream = () => permission.promise;
capture = new DictationCapture(); starting = capture.start(() => undefined); await tick();
assert.ok(events.includes('permission')); capture.dispose(); permission.resolve(stream); await starting;
assert.ok(!events.includes('source:16000')); assert.ok(events.includes('closed:16000')); assert.equal(stopCount, 1);

reset(); getStream = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
capture = new DictationCapture(); await assert.rejects(capture.start(() => undefined), { name: 'NotAllowedError' });
assert.ok(events.includes('closed:16000')); assert.ok(events.includes('port-closed')); assert.equal(stopCount, 0);

reset(); failResume = true;
capture = new DictationCapture(); await assert.rejects(capture.start(() => undefined), /resume failed/);
assert.ok(events.includes('closed:16000')); assert.ok(events.includes('port-closed')); assert.equal(stopCount, 1);
console.log('Dictation capture: muted graph first, model-rate and default-rate fallback, permission and shutdown paths passed.');
