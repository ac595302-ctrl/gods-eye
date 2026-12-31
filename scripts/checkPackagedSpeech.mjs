import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright';
import { pcmReceipt, withMicrophonePreroll } from './packagedSpeechFixture.mjs';
import { packagedExecutable, qualificationEnvironment, qualificationArgs } from './packagedQualification.mjs';

/** Speech to text in the packaged app, with the real model: an empty profile, the download from its button, a synthetic
 * spoken sentence through a fake microphone and through the app's own route, and the words that come back. Run by hand in
 * the desktop-platforms workflow on Windows and Linux. It downloads 80 MB; it uses no account, no microphone and no
 * operator data. Usage: node scripts/checkPackagedSpeech.mjs [output directory] */
const SENTENCE = 'The weather in the harbor is cold today, and the train to the city leaves at seven.';
const WORDS = ['weather', 'harbor|harbour', 'cold', 'today', 'train', 'city', 'leaves', 'seven|7'];
const NEEDED = 5;
const executable = packagedExecutable();
const output = path.resolve(process.argv[2] || 'platform-report');
await fs.mkdir(output, { recursive: true });
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-speech-check-')), profile = path.join(work, 'profile');
await fs.mkdir(profile);
const report = { platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model, sentence: SENTENCE, failed: [] };

/** A WAV of any rate as 16 kHz mono 16-bit samples with half a second of silence around them. */
function sixteen(file) {
  const bytes = fsSync.readFileSync(file);
  let at = 12, rate = 0, channels = 1, data;
  while (at + 8 <= bytes.length) {
    const name = bytes.toString('ascii', at, at + 4), size = Math.min(bytes.readUInt32LE(at + 4), bytes.length - at - 8);
    if (name === 'fmt ') { channels = bytes.readUInt16LE(at + 10); rate = bytes.readUInt32LE(at + 12); if (bytes.readUInt16LE(at + 22) !== 16) throw Error('The speech tool did not write 16-bit sound.'); }
    if (name === 'data') { data = bytes.subarray(at + 8, at + 8 + size); break; }
    at += 8 + size + size % 2;
  }
  if (!data || !rate) throw Error('The speech tool did not write a WAV file.');
  const frames = Math.floor(data.length / 2 / channels), count = Math.floor(frames * 16000 / rate), pad = 8000, samples = new Int16Array(count + pad * 2);
  for (let index = 0; index < count; index += 1) {
    const from = index * rate / 16000, low = Math.floor(from), high = Math.min(frames - 1, low + 1), share = from - low;
    samples[pad + index] = Math.round(data.readInt16LE(low * channels * 2) * (1 - share) + data.readInt16LE(high * channels * 2) * share);
  }
  const wave = Buffer.alloc(44 + samples.byteLength);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples.byteLength, 40);
  Buffer.from(samples.buffer).copy(wave, 44);
  return wave;
}
/** The runner's own speech tool says the sentence into a file: nothing is played and nothing is recorded. */
function say(target) {
  const tries = process.platform === 'win32'
    ? [['powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $v = New-Object System.Speech.Synthesis.SpeechSynthesizer; $v.Rate = -1; $v.SetOutputToWaveFile('${target}'); $v.Speak('${SENTENCE}'); $v.Dispose()`]], ['espeak-ng', ['-s', '140', '-w', target, SENTENCE]]]
    : [['espeak-ng', ['-s', '140', '-w', target, SENTENCE]], ['espeak', ['-s', '140', '-w', target, SENTENCE]]];
  for (const [command, args] of tries) {
    try { execFileSync(command, args, { stdio: 'ignore', timeout: 60_000 }); if (fsSync.statSync(target).size > 20_000) return command; } catch { /* the next tool */ }
  }
  throw Error('This computer has no speech tool that can say the test sentence.');
}
const check = (name, text) => {
  const heard = WORDS.filter(word => new RegExp(`\\b(${word})\\b`, 'i').test(text));
  report[name] = { text, words: `${heard.length} of ${WORDS.length}` };
  if (heard.length < NEEDED) report.failed.push(`${name}: only ${heard.length} of ${WORDS.length} words were heard in “${text}”.`);
};

let desktop;
try {
  const spoken = path.join(work, 'spoken.wav'), sample = path.join(work, 'sample.wav');
  report.voice = say(spoken); const wave = sixteen(spoken); report.seconds = (wave.length - 44) / 32000;
  const microphoneWave = withMicrophonePreroll(wave);
  await fs.writeFile(sample, microphoneWave);
  report.microphoneFixture = pcmReceipt(microphoneWave);
  const PORT = '3492', BASE = `http://127.0.0.1:${PORT}`;
  desktop = await _electron.launch({ executablePath: executable, timeout: 90_000,
    args: [...qualificationArgs(), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${sample}%noloop`],
    env: qualificationEnvironment(profile, PORT) });
  const page = await desktop.firstWindow({ timeout: 90_000 });
  await page.getByText('Preview', { exact: true }).first().waitFor({ timeout: 90_000 });
  await page.goto(`${BASE}/dashboard/intel-search`);
  const mic = page.getByRole('button', { name: 'Dictate message', exact: true }).first();
  await mic.waitFor({ timeout: 60_000 });
  const state = () => page.evaluate(async () => (await fetch('/api/speech/state', { credentials: 'same-origin' })).json());
  report.before = await state();
  if (report.before.model !== 'missing') report.failed.push('An empty profile already has a speech model.');
  // The person's way: the microphone, the setup, the button that names the size.
  await mic.click();
  const setup = page.getByRole('dialog', { name: 'Speech setup' }), button = setup.getByRole('button', { name: /^Download speech model \(\d+ MB\)$/ });
  await button.waitFor({ timeout: 30_000 }); await page.screenshot({ path: path.join(output, 'speech-1-needed.png') });
  const started = performance.now(); await button.click();
  for (;;) {
    const now = await state();
    if (now.model === 'ready') break;
    if (now.model === 'missing' && now.problem) throw Error(`The download stopped: ${now.problem}`);
    if (performance.now() - started > 10 * 60_000) throw Error('The download took more than ten minutes.');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  report.downloadSeconds = Math.round((performance.now() - started) / 1000);
  await setup.getByText('Speech is ready on this computer.', { exact: false }).waitFor({ timeout: 15_000 }); await page.screenshot({ path: path.join(output, 'speech-2-ready.png') });
  // The app's own route with the same recording: a cold start of the speech process, then a warm one.
  const write = async () => page.evaluate(async encoded => {
    const from = performance.now(), response = await fetch('/api/speech/text', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: Uint8Array.from(atob(encoded), letter => letter.charCodeAt(0)) });
    return { status: response.status, ms: Math.round(performance.now() - from), ...await response.json() };
  }, wave.toString('base64'));
  const cold = await write(), warm = await write();
  if (cold.status !== 200) throw Error(`The speech route answered ${cold.status}: ${cold.error}`);
  report.firstMs = cold.ms; report.nextMs = warm.ms; report.language = cold.language;
  check('route', cold.text);
  if (cold.language !== 'en') report.failed.push(`The spoken language was heard as ${cold.language}, not English.`);
  // The same sentence through the microphone button. Chromium plays the fixture once then supplies silence. Allow the
  // full fixture to finish after Listening, including its setup preroll and trailing silence.
  await page.keyboard.press('Escape'); await mic.click();
  await page.getByText('Listening', { exact: true }).waitFor({ timeout: 30_000 });
  await page.waitForTimeout((report.microphoneFixture.seconds + 1) * 1000);
  const [captureRequest] = await Promise.all([
    page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/speech/text', { timeout: 120_000 }),
    page.getByRole('button', { name: 'Finish dictation' }).click(),
  ]);
  report.microphoneCapture = pcmReceipt(captureRequest.postDataBuffer());
  const field = page.getByLabel('Research question').first();
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(item => item.value.trim().length > 10), null, { timeout: 120_000 });
  check('microphone', await field.inputValue()); await page.screenshot({ path: path.join(output, 'speech-3-written.png') });
  // Idle: the speech process ends by itself; Settings can remove the model.
  report.removed = await page.evaluate(async () => (await (await fetch('/api/speech/model', { method: 'DELETE', credentials: 'same-origin' })).json()).model);
  if (report.removed !== 'missing') report.failed.push('The model was not removed.');
} catch (error) { report.failed.push(String(error?.message || error).slice(0, 600)); }
finally { await desktop?.close().catch(() => {}); await fs.writeFile(path.join(output, 'speech.json'), JSON.stringify(report, null, 1)); await fs.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {}); }
console.log(JSON.stringify(report, null, 1));
process.exit(report.failed.length ? 1 : 0);
