import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { readFile, access } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { appendDictation, dictationWave, DICTATION_MAX_BYTES, DICTATION_RATE } from '../src/shared/dictation';
import { researchOutputUrl } from '../src/shared/researchOutputUrl';
import { researchMediaInstruction } from '../src/features/ask-ai/server/research/researchService';
import { speechSamples } from '../src/platform/speech/shared/speech';
const require = createRequire(import.meta.url);
const { createDictation, validateWave, assertAudibleWave, speechFailure } = require('../desktop/dictation.cjs');
assert.equal(appendDictation('Keep this draft.', ' More text '), 'Keep this draft. More text');
assert.equal(appendDictation('Keep ', ' next '), 'Keep next');
assert.equal(appendDictation('abcdef', 'more', 6), 'abcdef');
assert.throws(() => dictationWave([]));
assert.throws(() => dictationWave([new Int16Array(DICTATION_RATE * 61)]));
const audio = dictationWave([new Int16Array([32767, -32768, 0])]);
// Exercise the actual worklet at a typical device rate, with no real microphone.
let Processor: any; const chunks: any[] = [];
class Worklet { port = { onmessage: undefined as any, postMessage: (data: any) => chunks.push(data) }; }
runInNewContext(await readFile(new URL('../public/dictation-worklet.js', import.meta.url), 'utf8'), {
  AudioWorkletProcessor: Worklet, sampleRate: 48000, Int16Array,
  registerProcessor: (name: string, value: any) => { assert.equal(name, 'gods-eye-dictation'); Processor = value; },
});
const capture = new Processor();
for (let offset = 0; offset < 48000; offset += 128) capture.process([[new Float32Array(Math.min(128, 48000 - offset)).fill(.5)]]);
capture.port.onmessage({ data: 'flush' });
assert.equal(chunks.filter(item => item.samples).reduce((sum, item) => sum + item.samples.length, 0), 16000);
assert.equal(chunks.find(item => item.samples).samples[0], 16384); assert.equal(chunks.at(-1).flushed, true);
assert.equal(new DataView(audio).getInt16(46, true), -32768);
assert.equal(validateWave(audio).length, 50);
assertAudibleWave(validateWave(audio));
assert.throws(() => assertAudibleWave(validateWave(dictationWave([new Int16Array(1600)]))), /No microphone audio detected/);
assertAudibleWave(validateWave(dictationWave([new Int16Array([20, -20])])));
assert.match(speechFailure({ errorDomain:'kAFAssistantErrorDomain', errorCode:1110 }), /No speech was recognized/);
assert.match(speechFailure({ errorDomain:'kLSRErrorDomain', errorCode:102 }), /assets are not installed/);
assert.match(speechFailure({ errorDomain:'kAFAssistantErrorDomain', errorCode:1700 }), /Allow Speech Recognition/);
assert.equal(speechFailure({ errorDomain:'untrusted', errorCode:1110, error:'Generic failure' }), 'Generic failure');
for (const invalid of [new ArrayBuffer(44), new ArrayBuffer(DICTATION_MAX_BYTES + 2), Buffer.from(audio), audio.slice(0, 48)]) assert.throws(() => validateWave(invalid));
const wrongRate = audio.slice(0); new DataView(wrongRate).setUint32(24, 48000, true); assert.throws(() => validateWave(wrongRate));
assert.equal(speechSamples(Buffer.from(wrongRate)), null, 'the server refuses the same recordings');
assert.deepEqual([...speechSamples(Buffer.from(audio))!], [32767, -32768, 0]);
for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'https://localhost/path', 'http://127.0.0.1/', 'http://0x7f000001/', 'https://[::1]/', 'https://user:password@example.com/a', 'https://x.local/a']) assert.equal(researchOutputUrl(url), null);
assert.equal(researchOutputUrl('https://example.com/spec'), 'https://example.com/spec');
for (const mode of ['rich', 'standard'] as const) {
  const prompt = researchMediaInstruction(mode);
  assert.match(prompt, /fenced svg or html/); assert.match(prompt, /self-contained function body/);
  assert.match(prompt, /Native photorealistic image generation.*not connected/);
  assert.match(prompt, /operator explicitly runs/);
}
let child: any, args: string[] = [], audioPath = '', behavior = 'success';
const create = () => createDictation({ platform: 'darwin', helper: new URL('../desktop/dictation.cjs', import.meta.url).pathname,
  spawnProcess(_command: string, input: string[], options: any) {
    args = input; assert.deepEqual(options.stdio, ['ignore', 'pipe', 'ignore']);
    child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => { queueMicrotask(() => child.emit('close', null)); return true; };
    if (behavior === 'success') setTimeout(async () => {
      if (input[0] !== '--check') { audioPath = input[0]; assert.equal((await readFile(audioPath)).length, 50); }
      child.stdout.write(JSON.stringify({ text: input[0] === '--check' ? '' : 'Review this transcript.', provider: 'macOS on-device speech' })); child.emit('close', 0);
    }, 5);
    if (behavior === 'check-timeout') setTimeout(() => { child.stdout.write(JSON.stringify({ error: 'Local transcription timed out. Try a shorter recording.' })); child.emit('close', 1); }, 5);
    if (['null', 'array', 'speech-error', 'oversized', 'pipe-error'].includes(behavior)) setTimeout(() => {
      if (behavior === 'pipe-error') { child.stdout.emit('error', Error('Synthetic pipe failure')); return; }
      child.stdout.write(behavior === 'null' ? 'null' : behavior === 'array' ? '[]' : behavior === 'oversized' ? 'x'.repeat(25000)
        : JSON.stringify({error:'fixture-private-details',errorDomain:'kAFAssistantErrorDomain',errorCode:1101}));
      child.emit('close', behavior === 'speech-error' ? 1 : 0);
    }, 5);
    return child;
  } });
const bridge = create();
const id = 'ef56c73d-69ee-4c1b-a2f6-ff264fa3a620';
await assert.rejects(bridge.prepare('path/../../escape'), /Invalid/);
assert.equal((await bridge.prepare(id)).provider, 'macOS on-device speech');
// A permission check that gets no answer from macOS names the permission, not a recording length (F-335).
behavior = 'check-timeout';
await assert.rejects(bridge.prepare(id), /did not answer the Speech Recognition request.*Privacy & Security/);
behavior = 'success';
for (const failing of ['null', 'array', 'speech-error', 'oversized', 'pipe-error']) {
  behavior = failing;
  await assert.rejects(bridge.prepare(id), /Invalid local transcript|speech service disconnected|Transcript exceeded|speech support stopped/);
  behavior = 'success';
  assert.equal((await bridge.prepare(id)).provider, 'macOS on-device speech', 'helper failure must permit a clean retry');
}
assert.deepEqual(args, ['--check']);
await assert.rejects(bridge.transcribe(id, dictationWave([new Int16Array(1600)])), /No microphone audio detected/);
assert.equal((await bridge.transcribe(id, audio)).text, 'Review this transcript.');
await assert.rejects(access(audioPath), /ENOENT/);
await assert.rejects(createDictation({ platform: 'linux' }).prepare(id), /not available on this computer/);
behavior = 'hold'; const pending = bridge.transcribe(id, audio); await new Promise(resolve => setTimeout(resolve, 20));
const cancelledFile = args[0];
await assert.rejects(bridge.prepare(id), /Another dictation/);
bridge.cancel('00000000-0000-0000-0000-000000000000'); assert.ok(child);
bridge.cancel(id); await assert.rejects(pending, /cancelled/); await assert.rejects(access(cancelledFile), /ENOENT/);
const retry = bridge.prepare(id); await new Promise(resolve => setTimeout(resolve, 10)); bridge.dispose(); await assert.rejects(retry, /cancelled/);
console.log('Dictation: bounded PCM, cancellation, local-only contracts, private temp cleanup and safe output links passed.');
