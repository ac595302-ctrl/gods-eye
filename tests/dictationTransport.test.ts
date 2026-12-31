import assert from 'node:assert/strict';
import { dictationTransport } from '../src/components/ai/dictationTransport';
import { needsSpeechModel } from '../src/platform/speech/client/speechClient';
import { SPEECH_RATE, speechWave, type SpeechState } from '../src/platform/speech/shared/speech';

// Where a recording is written: a Mac's own dictation for short recordings, the app's speech model for every other case.
// Fake bridge, fake server: no microphone, no model.
const originalFetch = globalThis.fetch, originalWindow = globalThis.window;
const calls: string[] = [], sent: number[] = [];
const state: SpeechState = { model: 'missing', received: 0, total: 79_664_191, language: 'auto', decoder: false };
let refusal = '';
const native = {
  platform: 'darwin', used: 0,
  prepare: async () => { if (refusal) throw Error(refusal); return { provider: 'macOS on-device speech' }; },
  transcribe: async () => { native.used += 1; return { text: 'from the system', provider: 'macOS on-device speech' }; }, cancel: async () => { },
};
globalThis.window = { desktopDictation: native } as unknown as Window & typeof globalThis;
globalThis.fetch = (async (input, init) => {
  calls.push(String(input)); assert.equal(init?.credentials, 'same-origin');
  if (String(input) === '/api/speech/state') return Response.json(state);
  assert.equal(init?.method, 'POST'); assert.equal((init!.headers as Record<string, string>)['Content-Type'], 'application/octet-stream');
  sent.push((init!.body as ArrayBuffer).byteLength);
  return Response.json({ text: 'from the model', provider: 'Speech model on this computer' });
}) as typeof fetch;
const sound = (seconds: number) => speechWave([new Int16Array(SPEECH_RATE * seconds).fill(900)]);
const signal = new AbortController().signal, open = (options = {}) => dictationTransport(signal, options);
try {
  // A Mac with its own dictation and no model: a minute at a time, nothing sent anywhere.
  let transport = open();
  assert.deepEqual(await transport.prepare('a'), { provider: 'macOS on-device speech', seconds: 60 });
  assert.equal((await transport.transcribe('a', sound(5))).text, 'from the system'); assert.deepEqual(sent, []);
  // Its language is missing: the setup is offered, with the reason.
  refusal = 'The local speech language assets are not installed. Enable your language …';
  await assert.rejects(open().prepare('a'), (error: Error) => needsSpeechModel(error) && /no on-device speech for your language/.test(error.message));
  // Any other refusal keeps the system's own words.
  refusal = 'Dictation is turned off in your system settings.';
  await assert.rejects(open().prepare('a'), (error: Error) => !needsSpeechModel(error) && error.message === refusal);
  // With the model here, the same Mac writes anyway.
  state.model = 'ready';
  assert.deepEqual(await open().prepare('a'), { provider: 'Speech model on this computer', seconds: 180 });
  refusal = ''; transport = open();
  assert.deepEqual(await transport.prepare('a'), { provider: 'macOS on-device speech', seconds: 180 });
  assert.equal((await transport.transcribe('a', sound(20))).text, 'from the system');
  assert.equal((await transport.transcribe('a', sound(90))).text, 'from the model', 'a long recording goes to the model');
  assert.equal(calls.at(-1), '/api/speech/text'); assert.equal(sent.at(-1), 44 + 90 * SPEECH_RATE * 2);
  // A language chosen by hand is the model's: the system only writes its own language.
  state.language = 'de'; const used = native.used; transport = open({ recording: true });
  assert.equal((await transport.prepare('a')).provider, 'Speech model on this computer');
  assert.equal((await transport.transcribe('a', sound(5))).text, 'from the model'); assert.equal(native.used, used);
  assert.equal(calls.at(-1), '/api/speech/text?for=recording', 'a recording does not go before somebody who waits');
  await assert.rejects(transport.transcribe('a', speechWave([new Int16Array(SPEECH_RATE)])), /No microphone sound arrived/);
  // Windows, Linux and a browser: the model only.
  state.language = 'auto';
  for (const platform of ['win32', 'linux']) { native.platform = platform; assert.equal((await open().prepare('a')).provider, 'Speech model on this computer'); }
  (globalThis.window as { desktopDictation?: unknown }).desktopDictation = undefined;
  state.model = 'missing';
  await assert.rejects(open().prepare('a'), (error: Error) => needsSpeechModel(error) && /needs a model on this computer/.test(error.message));
  await assert.rejects(open().useModel(), needsSpeechModel);
  assert.ok(calls.every((url) => url.startsWith('/api/speech/')), 'no outside service');
} finally { globalThis.fetch = originalFetch; globalThis.window = originalWindow; }
console.log('Dictation: the system’s own speech for short recordings on a Mac, the app’s speech model everywhere else, and a plain setup when it is missing.');
