import { ownFolder, spawnOwned } from '../../../../platform/process/server/ownedProcesses';
import { access, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SPEECH_NEEDED, SPEECH_SECONDS, speechSamples, speechWave } from '../../../../platform/speech/shared/speech';
import { SpeechError, speechService } from '../../../../platform/speech/server/speechService';

export interface MediaProjection { text: string; /** Only the words that were heard. */ spoken: string; audio?: Uint8Array; frames?: Array<{ data: Uint8Array; mime: string; label: string }> }
/** The search path for the local media tools. A desktop app opened from Finder or the Dock gets launchd's short PATH
 * (/usr/bin:/bin:/usr/sbin:/sbin), which leaves out Homebrew, so FFmpeg was not found there (24 Nov 2026).
 * The usual install folders go after the inherited ones, so a system tool of the same name still comes first. */
export function mediaToolPath(base = process.env.PATH || '', platform: NodeJS.Platform = process.platform) {
  const known = platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : platform === 'win32' ? [] : ['/usr/local/bin'];
  const inherited = base.split(path.delimiter).filter(Boolean);
  return [...inherited, ...known.filter(directory => !inherited.includes(directory))].join(path.delimiter);
}
function run(command: string, args: string[], signal?: AbortSignal, limitMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawnOwned(command, args, { stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: mediaToolPath(), LANG: 'C', HOME: os.tmpdir() }, windowsHide: true });
    let text = '', bytes = 0, done = false, failure: Error | undefined;
    const finish = (error?: Error) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); if (error || failure) reject(error || failure); else resolve(text); };
    const stop = (error: Error) => { if (!failure) failure = error; child.kill('SIGKILL'); };
    const abort = () => stop(new Error('Media processing cancelled.'));
    const timer = setTimeout(() => stop(new Error('Media processing reached its time limit. Split the recording into a shorter clip.')), limitMs);
    child.stdout!.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > 256 * 1024) stop(new Error('Media metadata exceeded its limit.')); else text += chunk.toString('utf8'); });
    child.once('error', () => finish(needsPage()));
    child.once('close', code => finish(failure || (code === 0 ? undefined : new Error('This media file could not be decoded safely.'))));
    signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  });
}
/** The bundled tools are not part of the app: when they are here they open every sound and video format; without them the
 * page opens the file and sends its sound (src/platform/speech/client). */
export async function soundToolsHere(platform: NodeJS.Platform = process.platform) {
  const folders = mediaToolPath(process.env.PATH, platform).split(path.delimiter);
  const found = async (command: string) => {
    // On Windows the file is ffmpeg.exe, which spawn finds by the bare name.
    const names = platform === 'win32' && !path.extname(command) ? [command, `${command}.exe`] : [command];
    for (const candidate of names.flatMap(name => path.isAbsolute(name) ? [name] : folders.map(directory => path.join(directory, name)))) { try { await access(candidate, constants.X_OK); return true; } catch { /* the next folder */ } }
    return false;
  };
  return await found(process.env.GODS_EYE_FFMPEG_PATH || 'ffmpeg') && await found(process.env.GODS_EYE_FFPROBE_PATH || 'ffprobe');
}
const needsPage = () => new SpeechError('speech-decode', 'This computer has no tool that opens this sound file here. It is opened in the app window instead.');
const transcript = (text: string) => `Local machine-generated speech transcript (may contain recognition errors; not a verified quotation, speaker attribution, or description of music/background sound):\n${text || '[No confident speech detected. This does not mean the recording is silent.]'}`;
export type WriteSpeech = (samples: Int16Array, signal?: AbortSignal) => Promise<string>;
const writeHere: WriteSpeech = async (samples, signal) => (await speechService().write(samples, { signal })).text;
/** Asked before any work: a missing model is said at once, not after a clip was read or a station was heard. */
export function needSpeechModel() { if (!speechService().ready()) throw new SpeechError('speech-model-needed', SPEECH_NEEDED); }
const clipText = (video: boolean, seconds: number, frames: number | undefined, sound: boolean, heard: string) => `${video ? 'Video' : 'Audio'} clip: ${seconds.toFixed(1)} seconds.${frames ? ` ${frames} evenly sampled frames; these are not an exhaustive frame-by-frame view.` : ''}${sound ? ' Audio is transcribed locally; native audio interpretation depends on the harness/model.' : ' No audio track.'}\n${heard}`;
/** What the page read from a recording or clip when this computer has no media tool: checked like any other upload. */
export interface PageMedia { sound: Uint8Array | null; frames: Uint8Array[]; seconds: number }
export async function pageMediaProjection(media: PageMedia, video: boolean, signal?: AbortSignal, write: WriteSpeech = writeHere): Promise<MediaProjection> {
  if (!Number.isFinite(media.seconds) || media.seconds <= 0 || media.seconds > SPEECH_SECONDS + 1) throw new Error('Attach a media clip up to three minutes long. Split longer recordings into clips.');
  const samples = media.sound ? speechSamples(media.sound, SPEECH_SECONDS + 1) : null;
  if (media.sound && !samples || !video && !samples || video && !media.frames.length) throw new Error('The file does not contain the expected media stream.');
  if (media.frames.length > 6 || media.frames.some(frame => frame.length < 4 || frame.length > 1024 * 1024 || frame[0] !== 0xff || frame[1] !== 0xd8 || frame[2] !== 0xff)) throw new Error('No video frames could be decoded.');
  const spoken = samples ? await write(samples, signal) : '';
  const frames = video ? media.frames.map((data, index) => ({ data, mime: 'image/jpeg', label: `Video sample near ${(index * media.seconds / media.frames.length).toFixed(1)} seconds` })) : undefined;
  return { text: clipText(video, media.seconds, frames?.length, Boolean(samples), samples ? transcript(spoken) : ''), spoken, ...(media.sound ? { audio: media.sound } : {}), ...(frames ? { frames } : {}) };
}
/** Containers a caller may add to the fixed list. Live radio's HLS segments are MPEG transport streams (12 Dec 2026). */
export type ExtraMediaFormat = 'mpegts';
/** Fixed local conversions, no shell, network protocols, user commands, or model execution. `extraFormats` adds named
 * containers for one call only; every other caller keeps the fixed list. */
export async function mediaProjection(data: Buffer, video: boolean, signal?: AbortSignal, extraFormats: readonly ExtraMediaFormat[] = [], write: WriteSpeech = writeHere): Promise<MediaProjection> {
  if (!await soundToolsHere()) throw needsPage();
  const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-media-'));
  ownFolder(root);
  try {
    const input = path.join(root, 'input'); await writeFile(input, data, { mode: 0o600 });
    const formats = ['mov', 'matroska', 'webm', 'wav', 'mp3', 'ogg', 'flac', 'aac', ...extraFormats.filter((format) => format === 'mpegts')];
    const whitelist = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', formats.join(',')];
    const probe = JSON.parse(await run(process.env.GODS_EYE_FFPROBE_PATH || 'ffprobe', ['-v', 'error', ...whitelist, '-show_format', '-show_streams', '-of', 'json', input], signal));
    const duration = Number(probe.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 180) throw new Error('Attach a media clip up to three minutes long. Split longer recordings into clips.');
    const streams = Array.isArray(probe.streams) ? probe.streams : [];
    const hasVideo = streams.some((stream: { codec_type?: string }) => stream.codec_type === 'video');
    const hasAudio = streams.some((stream: { codec_type?: string }) => stream.codec_type === 'audio');
    if (video && !hasVideo || !video && !hasAudio) throw new Error('The file does not contain the expected media stream.');
    const common = ['-nostdin', '-v', 'error', '-threads', '1', ...whitelist, '-i', input, '-t', '180'];
    const executable = process.env.GODS_EYE_FFMPEG_PATH || 'ffmpeg';
    let audio: Uint8Array | undefined;
    let heard = '', spoken = '';
    if (hasAudio) {
      const target = path.join(root, 'audio.pcm');
      await run(executable, [...common, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 's16le', target], signal);
      const bytes = await readFile(target); if (bytes.length > 6 * 1024 * 1024) throw new Error('Decoded audio exceeded its limit.'); // Plain samples: FFmpeg's own WAV files carry extra parts before the sound.
      const samples = new Int16Array(Uint8Array.from(bytes.subarray(0, bytes.length & ~1)).buffer);
      audio = new Uint8Array(speechWave([samples], SPEECH_SECONDS + 1));
      spoken = await write(samples, signal); heard = transcript(spoken);
    }
    let frames: MediaProjection['frames'];
    if (hasVideo && video) {
      await run(executable, [...common, '-an', '-vf', `fps=6/${duration},scale=640:640:force_original_aspect_ratio=decrease`, '-frames:v', '6', '-q:v', '4', path.join(root, 'frame-%02d.jpg')], signal);
      frames = [];
      for (const name of (await readdir(root)).filter(name => /^frame-\d\d\.jpg$/.test(name)).sort()) {
        const bytes = await readFile(path.join(root, name)); if (bytes.length > 1024 * 1024) throw new Error('Decoded video frame exceeded its limit.');
        frames.push({ data: new Uint8Array(bytes), mime: 'image/jpeg', label: `Video sample near ${(frames.length * duration / 6).toFixed(1)} seconds` });
      }
      if (!frames.length) throw new Error('No video frames could be decoded.');
    }
    return { text: clipText(video, duration, frames?.length, Boolean(audio), heard), spoken, audio, frames };
  } finally { await rm(root, { recursive: true, force: true }); }
}
