import type { ResearchMessageUpdate } from '../../../../shared/researchMessages';

/**
 * One OpenCode turn as the person sees it: the text while it is written, the tools it uses, and what the provider says
 * when it does not answer. Event shapes: OpenCode 1.18 (`GET /doc`), read from `/event` for one session.
 */
export type OpenCodeResearchErrorCode =
  | 'provider_policy_restricted' | 'model_unavailable' | 'free_limit' | 'rate_limited' | 'no_credits' | 'not_signed_in' | 'provider_busy' | 'chat_too_long' | 'no_answer';

/** Our own words for each kind of refusal. A provider's message is never shown: it can hold an account or a key. */
const ERROR_MESSAGES: Readonly<Record<OpenCodeResearchErrorCode, string>> = {
  provider_policy_restricted: 'The OpenCode Console free tier allows requests only from the OpenCode app (HTTP 403). Choose a provider or account that permits API access.',
  model_unavailable: 'The provider does not offer this model now. Choose another model.',
  free_limit: 'OpenCode’s free models reached their limit, so no free OpenCode model answers now. Choose a model through your own key or one on this computer, or subscribe to OpenCode Go to keep using OpenCode’s models.',
  rate_limited: 'The provider’s limit for this model is reached. Wait a moment, or choose another model.',
  no_credits: 'The provider account has no credit for this model. Choose a free model, or add credit with the provider.',
  not_signed_in: 'The provider refused the sign-in for this model. Check the provider’s connection, or choose another model.',
  provider_busy: 'The provider did not answer after several tries. Try again later, or choose another model.',
  chat_too_long: 'This chat is too long for the model. Compact the chat, start a new one, or choose a model with a larger context.',
  no_answer: 'The model returned no text. Try again, or choose another model.',
};

/** A narrowly classified, safe-to-display failure returned by OpenCode itself. */
export class OpenCodeResearchError extends Error {
  readonly name = 'OpenCodeResearchError';
  /** `opensAt`: when the provider's limit ends, as the provider states it. */
  constructor(readonly code: OpenCodeResearchErrorCode, readonly opensAt?: number) {
    super(openCodeErrorText(code, opensAt));
  }
}
/** The text for the person, made from the code alone. */
export function openCodeErrorText(code: OpenCodeResearchErrorCode, opensAt?: number): string {
  if (opensAt && code === 'free_limit') return `OpenCode’s free models reached their limit until ${timeOfDay(opensAt)}. Choose a model through your own key or one on this computer, or subscribe to OpenCode Go to keep using OpenCode’s models.`;
  return opensAt && code === 'rate_limited' ? `The provider’s limit for this model is reached until ${timeOfDay(opensAt)}. Choose another model, or try again then.` : ERROR_MESSAGES[code];
}
/** "18:00", or "Mon 18:00" when it is not today. */
export function timeOfDay(at: number, now = Date.now()): string {
  const time = new Date(at), clock = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
  return time.toDateString() === new Date(now).toDateString() ? clock : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][time.getDay()]} ${clock}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a provider's refusal means. Undefined: not known, so it may pass on the next try. */
export function openCodeFailureCode(message: string, statusCode?: number, name = ''): OpenCodeResearchErrorCode | undefined {
  // OpenCode's Console free tier explicitly rejects non-OpenCode clients.
  if (/free tier can only be used from within OpenCode/i.test(message)) return 'provider_policy_restricted';
  if (name === 'ContextOverflowError' || /context (?:length|window)|maximum context|prompt is too long|too many tokens/i.test(message)) return 'chat_too_long';
  if (name === 'ProviderModelNotFoundError') return 'model_unavailable';
  if (name === 'ProviderAuthError') return 'not_signed_in';
  // OpenCode Zen's shared free allowance (20 Dec 2026: "Free usage limit reached … subscribe to OpenCode Go").
  if (/free usage limit|subscribe to opencode go/i.test(message)) return 'free_limit';
  if (statusCode === 402 || /insufficient (?:credit|balance|funds|quota)|out of credits|payment required|requires? (?:more )?credits/i.test(message)) return 'no_credits';
  if (statusCode === 429 || /rate.?limit|too many requests|quota|(?:usage|daily|request) limit|free usage/i.test(message)) return 'rate_limited';
  if (statusCode === 404 || /model is unavailable|model .{0,80}(?:not found|not available|does not exist|no longer|deprecated)|no endpoints found|unknown model/i.test(message)) return 'model_unavailable';
  if (statusCode === 401 || statusCode === 403 || /unauthori[sz]ed|invalid (?:api )?key|authentication/i.test(message)) return 'not_signed_in';
  if (statusCode !== undefined && statusCode >= 500 || /overloaded|temporarily|timed? ?out|bad gateway|service unavailable|upstream/i.test(message)) return 'provider_busy';
  return undefined;
}

/** OpenCode tries again without end and says so only in an event, so a model that had ended left the chat on "Working"
 * for minutes (owner, 20 Dec 2026). This is the try at which we stop and say why. */
const LAST_TRY: Readonly<Record<OpenCodeResearchErrorCode | 'unknown', number>> = {
  provider_policy_restricted: 1, free_limit: 1, no_credits: 1, not_signed_in: 1, chat_too_long: 1, model_unavailable: 2, rate_limited: 3, provider_busy: 4, no_answer: 4, unknown: 4,
};
/** A limit that opens later than this is told at once; nobody waits hours at a chat. */
const WAIT_MS = 30_000;
export interface OpenCodeRetry { attempt: number; lastTry: number; code?: OpenCodeResearchErrorCode }
/**
 * One `retry` status of a session: wait for the next try, or stop and say why. OpenCode itself tries again without end,
 * and a limit can open hours later. Shared by Ask AI and the OpenCode chat in External Apps.
 */
export function openCodeRetryVerdict(status: unknown, now = Date.now()): { stop: OpenCodeResearchError } | { retry: OpenCodeRetry } | null {
  if (!isRecord(status) || status.type !== 'retry') return null;
  const attempt = typeof status.attempt === 'number' ? status.attempt : 1;
  const code = openCodeFailureCode(typeof status.message === 'string' ? status.message : '');
  const lastTry = LAST_TRY[code ?? 'unknown'], next = typeof status.next === 'number' ? status.next : 0;
  if (next - now > WAIT_MS) return { stop: new OpenCodeResearchError(code ?? 'provider_busy', next) };
  if (attempt >= lastTry) return { stop: new OpenCodeResearchError(code ?? 'provider_busy') };
  return { retry: { attempt, lastTry, ...(code ? { code } : {}) } };
}

/** OpenCode's own error object, from a message or from `session.error`. */
export function openCodeError(error: unknown): OpenCodeResearchError | undefined {
  if (!isRecord(error)) return undefined;
  const data = isRecord(error.data) ? error.data : {};
  const code = openCodeFailureCode(typeof data.message === 'string' ? data.message : '', typeof data.statusCode === 'number' ? data.statusCode : undefined,
    typeof error.name === 'string' ? error.name : '');
  return code ? new OpenCodeResearchError(code) : undefined;
}

/** The longest text one shared research message may hold (researchMessageSchema), and how many a turn may show. */
const MESSAGE_LIMIT = 31_000;
const MESSAGE_COUNT = 56;
type Part = { kind: 'assistant' | 'reasoning'; text: string; done: boolean; sent: number };

export interface OpenCodeTurnSink {
  onText(text: string): void;
  onMessage?(update: ResearchMessageUpdate): void;
  onRetry?(retry: OpenCodeRetry): void;
  /** The turn cannot succeed; the caller stops it. */
  onFatal(error: OpenCodeResearchError): void;
}

/** Follows one session's events. Only the assistant's own messages are read: the prompt arrives in the same stream. */
export class OpenCodeTurnReader {
  private readonly assistant = new Set<string>();
  private readonly parts = new Map<string, Part>();
  /** Text that came before its part was described. */
  private readonly early = new Map<string, string>();
  private order: string[] = [];
  private readonly shown = new Set<string>();
  /** The last failure OpenCode reported for this session. */
  failure: OpenCodeResearchError | undefined;
  constructor(private readonly sessionId: string, private readonly sink: OpenCodeTurnSink) {}

  read(event: unknown): void {
    if (!isRecord(event) || !isRecord(event.properties)) return;
    const properties = event.properties;
    if (event.type === 'message.updated') {
      const info = properties.info;
      if (isRecord(info) && info.sessionID === this.sessionId && info.role === 'assistant' && typeof info.id === 'string') this.assistant.add(info.id);
      return;
    }
    if (event.type === 'session.error') { if (properties.sessionID === this.sessionId) this.failure = openCodeError(properties.error) ?? this.failure; return; }
    if (event.type === 'session.status') { if (properties.sessionID === this.sessionId) this.status(properties.status); return; }
    if (event.type === 'message.part.updated') { this.part(properties.part, typeof properties.delta === 'string' ? properties.delta : undefined); return; }
    if (event.type === 'message.part.delta' && properties.sessionID === this.sessionId && properties.field === 'text'
      && typeof properties.partID === 'string' && typeof properties.delta === 'string' && this.mine(properties.messageID)) this.append(properties.partID, properties.delta);
  }

  private mine(messageId: unknown) { return typeof messageId !== 'string' || this.assistant.has(messageId); }

  private status(status: unknown) {
    const verdict = openCodeRetryVerdict(status);
    if (verdict && 'stop' in verdict) this.sink.onFatal(verdict.stop);
    else if (verdict && 'retry' in verdict) this.sink.onRetry?.(verdict.retry);
  }

  private part(value: unknown, delta: string | undefined) {
    if (!isRecord(value) || value.sessionID !== this.sessionId || typeof value.id !== 'string' || !this.mine(value.messageID)) return;
    if (value.type === 'tool') { this.comment(); return; }
    if (value.type !== 'text' && value.type !== 'reasoning' || value.synthetic === true || value.ignored === true) return;
    const kind = value.type === 'text' ? 'assistant' as const : 'reasoning' as const;
    let part = this.parts.get(value.id);
    if (!part) {
      part = { kind, text: '', done: false, sent: 0 };
      this.parts.set(value.id, part); this.order.push(value.id);
      const waiting = this.early.get(value.id); this.early.delete(value.id);
      if (waiting) this.append(value.id, waiting);
    }
    const text = typeof value.text === 'string' ? value.text : '';
    if (delta !== undefined && !text.startsWith(part.text)) this.append(value.id, delta);
    else if (text.length > part.text.length && text.startsWith(part.text)) this.append(value.id, text.slice(part.text.length));
    if (isRecord(value.time) && typeof value.time.end === 'number' && !part.done) {
      part.done = true;
      if (text) part.text = text;
      this.publish(value.id, part);
    }
  }

  private append(id: string, text: string) {
    const part = this.parts.get(id);
    if (!part) { this.early.set(id, ((this.early.get(id) || '') + text).slice(0, MESSAGE_LIMIT)); return; }
    if (!text || part.done) return;
    part.text += text;
    if (part.kind === 'assistant') this.sink.onText(text);
    const room = MESSAGE_LIMIT - part.sent;
    if (room <= 0 || !this.show(id)) return;
    part.sent += Math.min(room, text.length);
    this.sink.onMessage?.({ type: 'message_delta', id, kind: part.kind, text: text.slice(0, room) });
  }

  private show(id: string) {
    if (!this.sink.onMessage || !this.shown.has(id) && this.shown.size >= MESSAGE_COUNT) return false;
    this.shown.add(id);
    return true;
  }

  private publish(id: string, part: Part, phase?: 'commentary') {
    if (!part.text || !this.show(id)) return;
    this.sink.onMessage?.({ type: 'message', message: { id, kind: part.kind, text: part.text.slice(0, MESSAGE_LIMIT), state: 'completed', ...(phase ? { phase } : {}) } });
  }

  /** A tool started: what the model said before it is a comment on its work. */
  private comment() {
    for (const id of this.order) { const part = this.parts.get(id)!; if (part.kind === 'assistant') this.publish(id, part, 'commentary'); }
    this.order = this.order.filter(id => this.parts.get(id)!.kind !== 'assistant');
  }

  /** The finished message decides the answer. It is one message on screen, so text written in several parts joins the
   * last part and the others are emptied. Returns the text `onText` has not had yet. */
  finish(parts: ReadonlyArray<{ id?: string; text: string }>): string {
    const written = parts.filter(part => part.text);
    const answer = written.map(part => part.text).join('');
    const last = written.at(-1);
    for (const part of written.slice(0, -1)) if (part.id && this.shown.has(part.id)) this.sink.onMessage?.({ type: 'message', message: { id: part.id, kind: 'assistant', text: '', state: 'completed', phase: 'commentary' } });
    if (last) this.sink.onMessage?.({ type: 'message', message: { id: last.id || 'answer', kind: 'assistant', text: answer.slice(0, MESSAGE_LIMIT), state: 'completed', phase: 'final_answer' } });
    return written.map(part => { const sent = part.id ? this.parts.get(part.id)?.text || '' : ''; return part.text.startsWith(sent) ? part.text.slice(sent.length) : sent ? '' : part.text; }).join('');
  }
}
