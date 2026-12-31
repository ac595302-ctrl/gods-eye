import { SPEECH_RATE, SPEECH_SECONDS, speechWave } from '../platform/speech/shared/speech';

/** Bounded, ephemeral microphone input. Dictation never submits a model turn. */
export const DICTATION_RATE = SPEECH_RATE;
/** The system's own dictation takes a minute at a time; the speech model takes three. */
export const DICTATION_SECONDS = 60;
export const DICTATION_MAX_BYTES = 44 + DICTATION_RATE * DICTATION_SECONDS * 2;
export const DICTATION_TEXT_LIMIT = 4000;

export function appendDictation(draft: string, text: string, limit = DICTATION_TEXT_LIMIT) {
  const transcript = text.trim();
  if (!transcript) return draft;
  return `${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${transcript}`.slice(0, limit);
}

export const dictationWave = (samples: readonly Int16Array[], seconds = DICTATION_SECONDS): ArrayBuffer => speechWave(samples, Math.min(seconds, SPEECH_SECONDS));

export interface DesktopDictationBridge {
  readonly platform?: string;
  /** `seconds`: how long one recording may be. */
  prepare(id: string): Promise<{ provider: string; seconds?: number }>;
  transcribe(id: string, audio: ArrayBuffer): Promise<{ text: string; provider: string }>;
  cancel(id: string): Promise<void>;
}
declare global { interface Window { desktopDictation?: DesktopDictationBridge } }
