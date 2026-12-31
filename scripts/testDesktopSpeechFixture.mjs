import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { _electron } from 'playwright';

// Explicit local diagnostic: generated speech only, no microphone, model, cloud
// transcription or operator DB. Complements, never replaces, a real spoken test.
if (process.platform !== 'darwin') throw Error('The macOS speech fixture requires macOS.');
const executable = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
if (!executable || !path.isAbsolute(executable)) throw Error('Specify the tested absolute desktop executable.');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-speech-fixture-'));
const audio = path.join(root, 'fixture.wav');
const run = promisify(execFile);
let app;
try {
  await run('/usr/bin/say', ['--output-file', audio, '--file-format=WAVE', '--data-format=LEI16@16000', '--channels=1',
    "God's Eye microphone test, one two three."], { timeout: 15000 });
  const wav = await fs.readFile(audio);
  // say can insert extra WAV chunks. Transcode only its synthetic PCM through
  // our exact bounded transport, without accepting arbitrary recordings here.
  let offset = 12, samples;
  while (offset + 8 <= wav.length) {
    const size = wav.readUInt32LE(offset + 4);
    if (offset + 8 + size > wav.length) throw Error('Invalid synthetic WAV chunk.');
    if (wav.toString('ascii', offset, offset + 4) === 'data') samples = wav.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + size % 2;
  }
  assert(samples?.length && samples.length < 16000 * 60 * 2 && samples.length % 2 === 0);
  const output = Buffer.alloc(44 + samples.length);
  output.write('RIFF', 0); output.writeUInt32LE(output.length - 8, 4); output.write('WAVEfmt ', 8);
  output.writeUInt32LE(16, 16); output.writeUInt16LE(1, 20); output.writeUInt16LE(1, 22);
  output.writeUInt32LE(16000, 24); output.writeUInt32LE(32000, 28); output.writeUInt16LE(2, 32); output.writeUInt16LE(16, 34);
  output.write('data', 36); output.writeUInt32LE(samples.length, 40); samples.copy(output, 44);
  const env = Object.fromEntries(['PATH', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  // Source-independent app profile and unavailable native-engine path prevent
  // account discovery. The diagnostic itself never enters an Ask AI surface.
  Object.assign(env, { GODS_EYE_DESKTOP_PROFILE: path.join(root, 'profile'), GODS_EYE_DESKTOP_PORT: '3484',
    GODS_EYE_DESKTOP_SKIP_SETUP: '1', GODS_EYE_CODEX_PATH: path.join(root, 'no-codex') });
  app = await _electron.launch({ executablePath: executable, args: [], env, timeout: 45000 });
  const page = await app.firstWindow();
  await page.getByRole('button', { name: /INITIATE|NEW SESSION/ }).waitFor();
  const prepared = await page.evaluate(() => window.desktopDictation.prepare(crypto.randomUUID()));
  assert.equal(prepared.provider, 'macOS on-device speech');
  const result = await page.evaluate(async bytes => {
    const audio = Uint8Array.from(bytes).buffer;
    return window.desktopDictation.transcribe(crypto.randomUUID(), audio);
  }, [...output]);
  assert.equal(result.provider, 'macOS on-device speech');
  assert.match(result.text, /one.*two.*three|1.*2.*3/i);
  console.log(JSON.stringify({ syntheticSpeechRecognized: true, provider: result.provider,
    note: 'Generated sentence, exact packaged IPC + helper, no microphone. Real acoustic/capture qualification remains separate.' }));
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
