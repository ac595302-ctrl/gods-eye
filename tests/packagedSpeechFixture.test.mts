import assert from 'node:assert/strict';
import { pcmReceipt, withMicrophonePreroll } from '../scripts/packagedSpeechFixture.mjs';
import { speechSamples, speechWave } from '../src/platform/speech/shared/speech';

// Three 20 ms frames, with a silent frame on each side of the signal.
const pcm = new Int16Array(960); pcm.fill(-400, 320, 640);
const route = Buffer.from(speechWave([pcm]));
const fakeMicrophone = withMicrophonePreroll(route);
assert.equal(fakeMicrophone.length, route.length + 3 * 32000);
assert.equal(fakeMicrophone.readUInt32LE(4), fakeMicrophone.length - 8);
assert.equal(fakeMicrophone.readUInt32LE(40), fakeMicrophone.length - 44);
assert.ok(fakeMicrophone.subarray(44, 44 + 3 * 32000).every(byte => byte === 0));
assert.deepEqual(fakeMicrophone.subarray(44 + 3 * 32000), route.subarray(44), 'the exact route samples are kept once');
assert.equal(speechSamples(fakeMicrophone)?.length, 3 * 16000 + 960);
assert.deepEqual(pcmReceipt(route), { seconds: .06, firstSoundSeconds: .02, lastSoundSeconds: .04, peak: 400 });
assert.deepEqual(pcmReceipt(fakeMicrophone), { seconds: 3.06, firstSoundSeconds: 3.02, lastSoundSeconds: 3.04, peak: 400 });
assert.throws(() => pcmReceipt(null), /did not send/);
console.log('Packaged speech fixture: bounded one-copy PCM, neutral preroll and capture receipts passed.');
