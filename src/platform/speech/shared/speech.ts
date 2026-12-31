/** Speech to text on this computer: one model and one set of limits for dictation, Echo, call transcripts, radio, video
 * clips and attached recordings, on every system the app runs on. */
export const SPEECH_RATE = 16_000;
/** One request carries at most three minutes of sound; longer recordings are sent passage by passage. */
export const SPEECH_SECONDS = 180;
export const SPEECH_WAVE_BYTES = 44 + SPEECH_RATE * SPEECH_SECONDS * 2;
/** A recording that a person opens (Echo) is written in passages of up to a minute; a memo holds thirty of them. */
export const SPEECH_RECORDING_SECONDS = 25 * 60;
export const SPEECH_TEXT_LIMIT = 60_000;
export const SPEECH_PROVIDER = 'Speech model on this computer';
export const SPEECH_NEEDED = 'Writing speech needs a model on this computer.';

/** Whisper base, multilingual, 8-bit weights, Apache-2.0. The revision is fixed; each file is checked by its size and
 * hash before it is used (`git` is the hash the repository lists for a small file: SHA-1 of "blob <size>\0" and the bytes). */
export const SPEECH_MODEL = {
  model: 'onnx-community/whisper-base',
  revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
  dtype: 'q8',
  runtime: '@huggingface/transformers@4.3.1',
  licence: 'Apache-2.0',
  files: [
    { name: 'config.json', bytes: 2_243, git: 'ce7faf5d5e56e82d4800e55f524582a525639ff7' },
    { name: 'generation_config.json', bytes: 3_832, git: 'a57cdbf036979f80bb7ff092a0fee6256a81d329' },
    { name: 'preprocessor_config.json', bytes: 339, git: '91876762a536a746d268353c5cba57286e76b058' },
    { name: 'tokenizer_config.json', bytes: 282_682, git: '25be523be5ac50a7671a77f55acba082459d6314' },
    { name: 'tokenizer.json', bytes: 2_480_466, git: '1e95340ff836fad1b5932e800fb7b8c5e6d78a74' },
    { name: 'onnx/encoder_model_quantized.onnx', bytes: 23_201_314, sha256: '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46' },
    { name: 'onnx/decoder_model_merged_quantized.onnx', bytes: 53_693_315, sha256: 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b' },
  ],
} as const;
export interface SpeechFile { name: string; bytes: number; sha256?: string; git?: string }
export interface SpeechModel { model: string; revision: string; dtype: string; runtime: string; licence: string; files: readonly SpeechFile[] }
export const speechModelBytes = (model: SpeechModel = SPEECH_MODEL) => model.files.reduce((sum, file) => sum + file.bytes, 0);
export const megabytes = (bytes: number) => Math.round(bytes / 1e6);

/** The languages the model writes. `auto` lets it hear which one is spoken. */
export const SPEECH_LANGUAGES = 'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'.split(' ');
export const isSpeechLanguage = (value: unknown): value is string => value === 'auto' || typeof value === 'string' && SPEECH_LANGUAGES.includes(value);

/** What a screen needs to say about speech, from files on disk; reading it loads no model and starts nothing. */
export interface SpeechState {
  model: 'missing' | 'downloading' | 'ready';
  /** Bytes kept on this computer, checked files and an unfinished one. */
  received: number; total: number;
  /** Why the last download stopped, in words for the person. */
  problem?: string;
  language: string;
  /** This server can open sound files itself (FFmpeg is installed). When it cannot, the page opens them. */
  decoder: boolean;
}
/** Answers a screen can act on. `speech-model-needed`: show the setup. `speech-decode`: the page must open the sound file. */
export type SpeechProblem = 'speech-model-needed' | 'speech-decode' | 'speech-busy' | 'speech-silent' | 'speech-failed';
export interface SpeechText { text: string; language?: string; provider: string }

/** The PCM samples of a 16 kHz mono 16-bit WAV of at most `seconds`, or null when it is anything else. */
export function speechSamples(data: Uint8Array, seconds = SPEECH_SECONDS): Int16Array | null {
  if (data.byteLength <= 44 || data.byteLength > 44 + SPEECH_RATE * seconds * 2 || (data.byteLength - 44) % 2) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (at: number) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data'
    || view.getUint32(4, true) !== data.byteLength - 8 || view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1
    || view.getUint16(22, true) !== 1 || view.getUint32(24, true) !== SPEECH_RATE || view.getUint32(28, true) !== SPEECH_RATE * 2
    || view.getUint16(32, true) !== 2 || view.getUint16(34, true) !== 16 || view.getUint32(40, true) !== data.byteLength - 44) return null;
  // A copy: a Buffer shares its memory with others, and samples need an even address.
  return new Int16Array(Uint8Array.from(data.subarray(44)).buffer);
}

/** A 16 kHz mono 16-bit WAV from recorded chunks. */
export function speechWave(chunks: readonly Int16Array[], seconds = SPEECH_SECONDS): ArrayBuffer {
  const count = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (!count || count > SPEECH_RATE * seconds) throw Error(count ? `Record up to ${seconds === 60 ? 'one minute' : 'three minutes'} of speech.` : 'No sound was recorded.');
  const buffer = new ArrayBuffer(44 + count * 2), view = new DataView(buffer);
  const tag = (offset: number, text: string) => [...text].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  tag(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_RATE, true); view.setUint32(28, SPEECH_RATE * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); tag(36, 'data'); view.setUint32(40, count * 2, true);
  // The data part of a WAV starts at an even offset and every system the app runs on is little-endian: one copy per chunk.
  const samples = new Int16Array(buffer, 44);
  let offset = 0;
  for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
  return buffer;
}
