const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const MAX_BYTES = 44 + 16000 * 60 * 2;
const idValid = id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id);
function validateWave(value) {
  if (!(value instanceof ArrayBuffer)) throw Error('Invalid recording.');
  const audio = Buffer.from(value);
  if (audio.length <= 44 || audio.length > MAX_BYTES || (audio.length - 44) % 2
    || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 16) !== 'WAVEfmt '
    || audio.readUInt32LE(4) !== audio.length - 8 || audio.readUInt32LE(16) !== 16
    || audio.readUInt16LE(20) !== 1 || audio.readUInt16LE(22) !== 1 || audio.readUInt32LE(24) !== 16000
    || audio.readUInt32LE(28) !== 32000 || audio.readUInt16LE(32) !== 2 || audio.readUInt16LE(34) !== 16
    || audio.toString('ascii', 36, 40) !== 'data' || audio.readUInt32LE(40) !== audio.length - 44) throw Error('Invalid recording.');
  return audio;
}
function assertAudibleWave(audio) {
  // Detect essentially digital silence, not whether quiet speech is meaningful.
  // Inspect ephemeral PCM only; no levels, samples or recording are logged.
  for (let offset = 44; offset < audio.length; offset += 2) {
    if (Math.abs(audio.readInt16LE(offset)) >= 16) return;
  }
  throw Error('No microphone audio detected. Check System Settings > Sound > Input and your selected microphone, then try again.');
}
function speechFailure(result) {
  const code = result?.errorCode, domain = result?.errorDomain;
  if (domain === 'kLSRErrorDomain') {
    if (code === 102) return 'The local speech language assets are not installed. Enable your language in System Settings > Keyboard > Dictation, then retry. No audio was sent online.';
    if (code === 201) return 'Dictation is turned off in your system settings. Turn it on in System Settings > Keyboard > Dictation, then retry.';
    if (code === 300) return 'Local speech recognition could not start. Check your Dictation language and try again.';
    if (code === 301) return 'Dictation cancelled.';
  }
  if (domain === 'kAFAssistantErrorDomain') {
    if (code === 1110) return 'No speech was recognized in the recording. Check Sound > Input, speak while Listening is visible, then stop and retry.';
    if (code === 1700) return "Allow Speech Recognition for God's Eye in System Settings > Privacy & Security, then retry.";
    if (code === 1100) return 'Another speech recognition task is active. Stop it before retrying.';
    if ([1101, 1107].includes(code)) return 'The local speech service disconnected. Retry the short recording; no audio was sent online.';
  }
  return String(result?.error || 'Local transcription failed.').slice(0, 400);
}
const CHECK_TIMEOUT = 'Your system did not answer the Speech Recognition request. Allow God\'s Eye in System Settings > Privacy & Security > Speech Recognition, then try again.';
function createDictation({ helper, platform = process.platform, spawnProcess = spawn, onFailure = () => {} }) {
  let active = null;
  async function run(id, audio) {
    if (!idValid(id)) throw Error('Invalid dictation request.');
    if (platform !== 'darwin') throw Error('On-device dictation is not available on this computer yet.');
    if (active) throw Error('Another dictation is active. Stop it first.');
    const owner = { id, child: null, cancelled: false }; active = owner;
    let root, failureMetadata = {};
    try {
      await fs.access(helper);
      let input = '--check';
      if (audio !== undefined) {
        const bytes = validateWave(audio);
        assertAudibleWave(bytes);
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-dictation-'));
        input = path.join(root, 'speech.wav'); await fs.writeFile(input, bytes, { mode: 0o600 });
      }
      if (owner.cancelled) throw Error('Dictation cancelled.');
      return await new Promise((resolve, reject) => {
        const child = spawnProcess(helper, [input], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        owner.child = child;
        let output = '', done = false, closed = false, failure;
        const finish = (error, result) => {
          if (done) return; done = true; clearTimeout(timer);
          if (error && !closed) { try { child.kill('SIGKILL'); } catch {} }
          error ? reject(error) : resolve(result);
        };
        // The check waits on macOS's Speech Recognition answer, not on a recording: say so when it does not come.
        const timer = setTimeout(() => finish(Error(audio === undefined ? CHECK_TIMEOUT : 'Dictation timed out. Try a shorter recording.')), 55000);
        child.stdout.on('data', chunk => {
          if (done || failure || owner.cancelled) return;
          if (Buffer.byteLength(output) + Buffer.byteLength(chunk) > 24000) { output = ''; failure = Error('Transcript exceeded its limit.'); finish(failure); return; }
          output += String(chunk);
        });
        child.stdout.once('error', () => finish(Error('Local speech support stopped unexpectedly.')));
        child.once('error', () => finish(Error('Local speech support is unavailable in this build.')));
        child.once('close', code => {
          closed = true;
          if (done) return;
          if (owner.cancelled) return finish(Error('Dictation cancelled.'));
          if (failure) return finish(failure);
          let result; try { result = JSON.parse(output); } catch { return finish(Error('Local transcription did not return a result.')); }
          if (!result || typeof result !== 'object' || Array.isArray(result)) return finish(Error('Invalid local transcript.'));
          failureMetadata = {exitCode: code, errorDomain: result.errorDomain, speechCode: result.errorCode};
          if (code !== 0 || typeof result.error === 'string') return finish(Error(audio === undefined && /timed out/i.test(String(result.error)) ? CHECK_TIMEOUT : speechFailure(result)));
          if (typeof result.text !== 'string' || result.text.length > 4000 || result.provider !== 'macOS on-device speech') return finish(Error('Invalid local transcript.'));
          finish(undefined, result);
        });
      });
    } catch (error) {
      try { onFailure({kind: 'dictation-failure', ...failureMetadata}); } catch {}
      throw error;
    } finally {
      if (root) await fs.rm(root, { recursive: true, force: true });
      if (active === owner) active = null;
    }
  }
  return {
    prepare: id => run(id), transcribe: (id, audio) => run(id, audio),
    cancel(id) { if (active?.id === id) { active.cancelled = true; active.child?.kill('SIGKILL'); } },
    dispose() { if (active) { active.cancelled = true; active.child?.kill('SIGKILL'); } },
  };
}
module.exports = { createDictation, validateWave, assertAudibleWave, speechFailure };
