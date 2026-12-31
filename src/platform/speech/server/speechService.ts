import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { godsEyeDataPath } from '../../../server/dataDirectory';
import { isSpeechLanguage, SPEECH_MODEL, SPEECH_NEEDED, SPEECH_PROVIDER, SPEECH_TEXT_LIMIT, type SpeechModel, type SpeechProblem, type SpeechState, type SpeechText } from '../shared/speech';
import { createSpeechFiles } from './speechFiles';
import { speechPieces } from '../shared/speechPieces';
import { createSpeechWorker, type SpeechWorker } from './speechWorker';

export class SpeechError extends Error { constructor(readonly problem: SpeechProblem, message: string) { super(message); this.name = 'SpeechError'; } }
const STATUS = { 'speech-model-needed': 409, 'speech-decode': 415, 'speech-busy': 429, 'speech-silent': 422, 'speech-failed': 500 } as const;
export const speechProblemOf = (error: unknown) => error instanceof SpeechError ? error.problem : undefined;
export const speechStatus = (error: unknown) => error instanceof SpeechError ? STATUS[error.problem] : 500;
/** Recordings that are being written at the same time; one more is refused with a plain answer. */
const MAX_RECORDINGS = 4;
/** The same limits as before for a passage that is noise or a guess: it is left out instead of shown as speech. */
const SILENCE = .6, CONFIDENCE = -1;
const JOINED = new Set(['zh', 'ja', 'th', 'lo', 'my', 'km', 'bo']);

/** Speech to text for the whole app. The recording goes to a process on this computer and nowhere else; nothing is kept.
 * Its one setting (the language) is `speech.json` in the app's data folder: this service owns it, it holds one word, and
 * without it the language is heard automatically. */
export function createSpeechService(options: { directory?: string; settings?: string; model?: SpeechModel; fetch?: typeof fetch; freeBytes?: (directory: string) => Promise<number>; workerFactory?: () => ChildProcess; idleMs?: number } = {}) {
  const model = options.model || SPEECH_MODEL, settings = options.settings || godsEyeDataPath('speech.json');
  const files = createSpeechFiles({ directory: options.directory || godsEyeDataPath('models'), model, fetch: options.fetch, freeBytes: options.freeBytes });
  let worker: SpeechWorker | undefined, writing = 0, language = '';
  const chosen = () => {
    if (!language) { try { const saved = JSON.parse(readFileSync(settings, 'utf8')).language; language = isSpeechLanguage(saved) ? saved : 'auto'; } catch { language = 'auto'; } }
    return language;
  };
  return {
    state: (): Omit<SpeechState, 'decoder'> => ({ ...files.state(), language: chosen() }),
    ready: () => files.isReady(),
    download: () => files.start(), stop: () => files.stop(), whenDownloaded: () => files.whenDone(),
    async remove() { const own = worker; worker = undefined; await own?.dispose(); await files.remove(); },
    setLanguage(next: string) {
      if (!isSpeechLanguage(next)) throw new SpeechError('speech-failed', 'Choose a language from the list.');
      if (next === chosen()) return;
      mkdirSync(path.dirname(settings), { recursive: true });
      writeFileSync(settings, JSON.stringify({ language: next }), { mode: 0o600 });
      language = next;
    },
    running: () => Boolean(worker?.running()),
    /** Writes what is said. `urgent`: somebody waits with an open microphone; a long recording waits between its pieces. */
    async write(samples: Int16Array, ask: { signal?: AbortSignal; urgent?: boolean; language?: string } = {}): Promise<SpeechText> {
      if (!files.isReady()) throw new SpeechError('speech-model-needed', SPEECH_NEEDED);
      if (writing >= MAX_RECORDINGS) throw new SpeechError('speech-busy', 'Several recordings are being written. Try again when one finishes.');
      writing += 1;
      try {
        const pieces = speechPieces(samples), own = worker ??= createSpeechWorker({ directory: files.root, dtype: model.dtype, workerFactory: options.workerFactory, idleMs: options.idleMs });
        const parts: string[] = [], spoken = new Map<string, number>();
        let last = '';
        for (const piece of pieces) {
          const heard = await own.write(samples.subarray(piece.start, piece.end), ask.language || chosen(), Boolean(ask.urgent), ask.signal);
          if (!heard.text || heard.silence >= SILENCE || heard.confidence <= CONFIDENCE) continue;
          parts.push(parts.length && !(JOINED.has(last) && JOINED.has(heard.language)) ? ` ${heard.text}` : heard.text); last = heard.language;
          spoken.set(heard.language, (spoken.get(heard.language) || 0) + piece.end - piece.start);
        }
        const text = parts.join('').trim().slice(0, SPEECH_TEXT_LIMIT), most = [...spoken].sort((a, b) => b[1] - a[1])[0]?.[0];
        return { text, provider: SPEECH_PROVIDER, ...(most ? { language: most } : {}) };
      } catch (error) {
        if (error instanceof SpeechError || ask.signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
        if ((error as { problem?: SpeechProblem }).problem === 'speech-busy') throw new SpeechError('speech-busy', (error as Error).message);
        console.error('[speech]', error instanceof Error ? error.message : error);
        throw new SpeechError('speech-failed', 'The speech could not be written on this computer. Try again. If it fails again, remove the speech model in Settings and download it again.');
      } finally { writing -= 1; }
    },
    async dispose() { await files.stop(); const own = worker; worker = undefined; await own?.dispose(); },
  };
}
export type SpeechService = ReturnType<typeof createSpeechService>;
let shared: SpeechService | undefined;
export const speechService = () => shared ??= createSpeechService();
