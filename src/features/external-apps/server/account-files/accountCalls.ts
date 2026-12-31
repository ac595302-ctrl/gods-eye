/** One way to talk to an account that holds files (22 Dec 2026), for Google Drive and OneDrive: a deadline for each call, a
 * few patient tries when the account is busy or the network blinks, and errors in words that say what to do. Every
 * call belongs to one press of a person; nothing here runs by itself or is kept. */

export type AccountCode = 'sign_in' | 'not_set_up' | 'offline' | 'slow_down' | 'full' | 'gone' | 'not_allowed' | 'locked' | 'changed' | 'too_large' | 'cancelled' | 'failed';
const STATUS: Record<AccountCode, number> = { sign_in: 409, not_set_up: 409, offline: 503, slow_down: 429, full: 507, gone: 404, not_allowed: 403, locked: 423, changed: 409, too_large: 413, cancelled: 499, failed: 502 };
/** `reason`: the file cannot be written whatever the person does here, so the way out is a copy (originalService.ts). */
export class AccountError extends Error {
  readonly statusCode: number; readonly reason?: true; readonly changed?: true;
  /** The file may hold the new content all the same: the connection went away while the last part was on its way. */
  unsure?: true;
  /** How long the account asked to wait. */
  waitMs?: number;
  constructor(readonly code: AccountCode, message: string) {
    super(message); this.name = 'AccountError'; this.statusCode = STATUS[code];
    if (code === 'gone' || code === 'not_allowed' || code === 'locked') this.reason = true;
    if (code === 'changed') this.changed = true;
  }
}

export type AccountToken = (options: { fresh?: boolean; signal?: AbortSignal }) => Promise<string>;
export type CallOptions = RequestInit & { signal?: AbortSignal; /** Answers that are an answer here, not an error. */ also?: readonly number[]; /** Without the sign-in: an upload address is its own key. */ bare?: boolean; deadlineMs?: number; what?: string; /** How often it is tried, for a call whose caller asks what arrived before it sends anything again. */ tries?: number };
export type AccountCallsDeps = {
  /** The account's name in sentences: “Google Drive”. */
  name: string; token: AccountToken; fetcher?: typeof fetch;
  wait?(ms: number, signal?: AbortSignal): Promise<void>; now?(): number;
  /** The account's own words for a refusal, when they say more than the number does. */
  explain?(status: number, code: string, message: string): AccountError | null;
};
/** Longer waits than this are said, not waited for: the person sees a save that stands still. */
const MOST_WAIT = 20_000, TRIES = 4, DEADLINE = 60_000;
export const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(new AccountError('cancelled', 'Stopped. The file was not changed.')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
});
const inWords = (ms: number) => { const seconds = Math.ceil(ms / 1000); return seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`; };

/** What the account said about how long to wait: seconds, or a date. */
export function retryAfter(headers: Headers, now: number): number | null {
  const text = headers.get('retry-after');
  if (!text) return null;
  const seconds = Number(text), ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(text) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

export type AccountCalls = ReturnType<typeof accountCalls>;
export function accountCalls(deps: AccountCallsDeps) {
  const fetcher = deps.fetcher ?? fetch, wait = deps.wait ?? pause, now = deps.now ?? Date.now, { name } = deps;
  const stopped = () => new AccountError('cancelled', 'Stopped. The file was not changed.');
  const offline = () => new AccountError('offline', `There is no connection to ${name} now. Your work is kept in this app. Save again when you are online.`);

  async function refusal(response: Response, what: string): Promise<AccountError> {
    const body = await response.json().catch(() => null) as { error?: { code?: unknown; message?: string; status?: string; errors?: Array<{ reason?: string }>; innerError?: { code?: string } } | string; error_description?: string } | null;
    const error = typeof body?.error === 'object' && body.error ? body.error : {}, code = String(error.errors?.[0]?.reason ?? error.innerError?.code ?? (typeof error.code === 'string' ? error.code : error.status) ?? '');
    const own = deps.explain?.(response.status, code, String(error.message ?? ''));
    if (own) return own;
    if (response.status === 401) return new AccountError('sign_in', `The sign-in to ${name} has ended. Sign in again, then save.`);
    if (response.status === 404 || response.status === 410) return new AccountError('gone', `The file is no longer in ${name}, or this app may no longer open it. Your work is kept in this app.`);
    if (response.status === 403) return new AccountError('not_allowed', `${name} does not let you change this file. Ask its owner for the right to edit.`);
    if (response.status === 412) return new AccountError('changed', 'The file was changed while it was being saved.');
    if (response.status === 413) return new AccountError('too_large', `The file is too large for ${name}.`);
    if (response.status === 423) return new AccountError('locked', `The file is open or locked in ${name}. Close it there, then save again.`);
    if (response.status === 507) return new AccountError('full', `${name} is full. The file was not changed.`);
    return new AccountError('failed', `${name} could not ${what} (answer ${response.status}). The file was not changed.`);
  }

  /** The answer, when it is a good one (or one of `also`); an AccountError otherwise. */
  async function call(url: string, options: CallOptions = {}): Promise<Response> {
    const { signal, also = [], bare, deadlineMs = DEADLINE, what = 'do that', tries = TRIES, ...init } = options;
    let fresh = false, waited = 0, renewed = false;
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw stopped();
      const token = bare ? '' : await deps.token({ fresh, signal }), limit = AbortSignal.timeout(deadlineMs);
      let response: Response;
      try {
        response = await fetcher(url, { ...init, signal: signal ? AbortSignal.any([signal, limit]) : limit, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers as Record<string, string> | undefined) } });
      } catch {
        if (signal?.aborted) throw stopped();
        if (attempt >= tries || waited >= MOST_WAIT) throw offline();
        const ms = 500 * 2 ** attempt; waited += ms; await wait(ms, signal); continue;
      }
      if (response.ok || also.includes(response.status)) return response;
      // A sign-in that ended early is renewed once.
      if (response.status === 401 && !bare && !renewed) { await response.body?.cancel(); renewed = fresh = true; attempt--; continue; }
      fresh = false;
      const busy = response.status === 429 || response.status === 408 || response.status >= 500 && response.status !== 507
        || response.status === 403 && /rate ?limit|userRateLimitExceeded/i.test(await response.clone().text().catch(() => ''));
      if (!busy) throw await refusal(response, what);
      const asked = retryAfter(response.headers, now()), ms = asked ?? 500 * 2 ** attempt;
      if (attempt >= tries || waited + ms > MOST_WAIT) {
        const error = response.status === 429 || response.status === 403 ? new AccountError('slow_down', `${name} asks this app to wait${asked ? ` ${inWords(asked)}` : ''}. The file was not changed. Save again after that.`) : await refusal(response, what);
        error.waitMs = ms; throw error;
      }
      await response.body?.cancel(); waited += ms; await wait(ms, signal);
    }
  }
  return {
    name, call, stopped, offline, refusal,
    async json<T>(url: string, options: CallOptions = {}): Promise<T> {
      const response = await call(url, options);
      try { return await response.json() as T; } catch { throw options.signal?.aborted ? stopped() : offline(); }
    },
    /** A file's content, never more than `most`. */
    async bytes(url: string, most: number, options: CallOptions = {}): Promise<Buffer> {
      const response = await call(url, { deadlineMs: 10 * 60_000, ...options }), parts: Uint8Array[] = [];
      let size = 0;
      try {
        for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
          size += part.length;
          if (size > most) { throw new AccountError('too_large', `The file is larger than ${Math.floor(most / 1024 / 1024)} MB, the most this app opens.`); }
          parts.push(part);
        }
      } catch (error) { if (error instanceof AccountError) throw error; throw options.signal?.aborted ? stopped() : offline(); }
      return Buffer.concat(parts, size);
    },
  };
}

/** Sends content in ranges to an address that the account gave for it, and goes on after a lost connection where the
 * account says it stopped. Both accounts have this form; they differ in how they say how far they are. */
export type RangedUpload<T> = {
  calls: AccountCalls; url: string; bytes: Buffer; pieceBytes: number; headers?: Record<string, string>; bare?: boolean;
  /** The number of the answer that asks for more. */
  more: number;
  /** What an answer says: how many bytes the account holds, or the finished file. */
  read(response: Response): Promise<{ held: number } | { file: T }>;
  /** Asks how far it is. */
  ask: RequestInit;
  /** Runs just before the last part, after which the file is another one. */
  beforeLast?(): Promise<void>;
  wait?(ms: number, signal?: AbortSignal): Promise<void>;
};
export async function sendInRanges<T>(upload: RangedUpload<T>, signal?: AbortSignal): Promise<T> {
  const { calls, bytes, url } = upload, total = bytes.length, wait = upload.wait ?? pause, base = { bare: upload.bare, signal, what: 'store the file', tries: 1 };
  let at = 0, failures = 0, waited = 0, checked = false, sentLast = false;
  /** A lost connection or a busy account: wait, then ask how far it is. What must not be tried again goes up. */
  const again = async (problem: unknown) => {
    // An upload address that is gone says nothing about the file itself.
    const error = problem instanceof AccountError && problem.code === 'gone' ? new AccountError('failed', `${calls.name} ended the upload early. Save again.`) : problem as AccountError, passes = error instanceof AccountError && (error.code === 'offline' || error.waitMs !== undefined), ms = error.waitMs ?? 500 * 2 ** (failures + 1);
    if (!passes || ++failures > TRIES || waited + ms > MOST_WAIT) { if (sentLast && error instanceof AccountError && error.code !== 'cancelled') error.unsure = true; throw error; }
    waited += ms; await wait(ms, signal);
  };
  const done = async (response: Response) => {
    const said = await upload.read(response);
    if ('file' in said) return said;
    if (said.held <= at && ++failures > TRIES) throw new AccountError('failed', `${calls.name} did not take the file. It was not changed.`);
    at = Math.min(total - 1, Math.max(0, said.held));
    return null;
  };
  for (;;) {
    const end = Math.min(total, at + upload.pieceBytes), last = end === total;
    if (last && !checked) { await upload.beforeLast?.(); checked = true; }
    let finished: { file: T } | null = null;
    try {
      if (last) sentLast = true;
      // A piece that is there already (416) is not sent again: the account says below how far it is.
      const response = await calls.call(url, { ...base, method: 'PUT', deadlineMs: 5 * 60_000, also: [upload.more, 416], headers: { ...upload.headers, 'Content-Range': `bytes ${at}-${end - 1}/${total}` }, body: new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset + at, end - at) });
      if (response.status !== 416) { finished = await done(response); if (finished) return finished.file; continue; }
      await response.body?.cancel();
    } catch (error) { await again(error); }
    for (;;) {
      try { finished = await done(await calls.call(url, { ...base, ...upload.ask, headers: { ...upload.headers, ...(upload.ask.headers as Record<string, string> | undefined) }, also: [upload.more] })); break; }
      catch (error) { await again(error); }
    }
    if (finished) return finished.file;
  }
}
