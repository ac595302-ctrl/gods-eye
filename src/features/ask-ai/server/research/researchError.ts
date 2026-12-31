/** A refusal the host itself wrote: its text is meant for the person and for the model. */
export class ResearchError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400, readonly requestId?: string) { super(message); }
}

/** What the model reads when a tool call fails. The host's own refusals say what to do instead (a used-up number of
 * reads, a wrong argument); hidden behind one general sentence, the model tried the same call again (F-431, 21 Dec 2026).
 * Any other error stays hidden: its text can name a file or an address. */
export const toolFailureText = (error: unknown, timedOut = false) => error instanceof ResearchError ? error.message
  : timedOut ? 'This read took too long. Ask for less, or go on with what you have read.' : 'Research tool failed.';
