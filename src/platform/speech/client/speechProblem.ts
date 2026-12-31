import type { SpeechProblem } from '../shared/speech';

/** A refusal the screen can act on: show the setup, open the sound here, or only say it. In a file of its own, because the
 * microphone button stands beside every question field and needs this much only until it is pressed. */
export class SpeechProblemError extends Error { constructor(readonly problem: SpeechProblem, message: string) { super(message); this.name = 'SpeechProblemError'; } }
export const needsSpeechModel = (error: unknown): error is SpeechProblemError => error instanceof SpeechProblemError && error.problem === 'speech-model-needed';
