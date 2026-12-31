import { DICTATION_SECONDS, type DesktopDictationBridge } from '../../shared/dictation';
import { SPEECH_NEEDED, SPEECH_PROVIDER, SPEECH_RATE, SPEECH_SECONDS, speechSamples, type SpeechState } from '../../platform/speech/shared/speech';
import { speechAnswer, SpeechProblemError, writeSpeech } from '../../platform/speech/client/speechClient';

export interface DictationTransport extends DesktopDictationBridge {
  /** Writes with the speech model from here on: a recording is longer than the system's own dictation takes. */
  useModel(): Promise<{ provider: string; seconds: number }>;
}
const NO_LANGUAGE = 'Your system has no on-device speech for your language. The app’s own model can write it.';
/** The system's helper says so when the language is not installed or not offered. */
const languageMissing = (message: string) => /language assets are not installed|unavailable for your system language/i.test(message);

/** Where speech is written. A Mac keeps its own on-device dictation for short recordings; the app's speech model does the
 * rest: every other system, a language the system does not have, a language chosen by hand and long recordings. Both work
 * on this computer: no online service, no key, and no download without the button that names its size. */
export function dictationTransport(signal: AbortSignal, options: { recording?: boolean } = {}): DictationTransport {
  const bridge = window.desktopDictation, native = bridge && (!bridge.platform || bridge.platform === 'darwin') ? bridge : undefined;
  let own = native;
  const speech = async () => speechAnswer<SpeechState>(await fetch('/api/speech/state', { credentials: 'same-origin', signal }), 'Speech is not available from the app’s server. Try again.');
  const useModel = async (reason = SPEECH_NEEDED, known?: SpeechState) => {
    const state = known || await speech();
    if (state.model !== 'ready') throw new SpeechProblemError('speech-model-needed', reason);
    own = undefined;
    return { provider: SPEECH_PROVIDER, seconds: SPEECH_SECONDS };
  };
  return {
    async prepare(id) {
      if (!native) return useModel();
      const state = await speech().catch(() => undefined), ready = state?.model === 'ready';
      if (ready && state.language !== 'auto') return useModel(undefined, state);
      try {
        const { provider } = await native.prepare(id);
        return { provider, seconds: ready ? SPEECH_SECONDS : DICTATION_SECONDS };
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (signal.aborted || !state || !ready && !languageMissing(message)) throw error;
        return useModel(NO_LANGUAGE, state);
      }
    },
    useModel: () => useModel(),
    async transcribe(id, audio) {
      if (own && audio.byteLength <= 44 + DICTATION_SECONDS * SPEECH_RATE * 2) return own.transcribe(id, audio);
      // Digital silence is a microphone problem, not speech that nobody could hear.
      const samples = speechSamples(new Uint8Array(audio));
      if (samples && !samples.some((sample) => Math.abs(sample) >= 16)) throw Error('No microphone sound arrived. Check which microphone your system uses, then try again.');
      return writeSpeech(audio, { signal, recording: options.recording });
    },
    cancel: async (id) => { await own?.cancel(id); }, // the owner aborts the request to the server
  };
}
