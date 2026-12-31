import type { OriginalKind } from '../../originals/shared/originalKinds';
import type { TogetherEvent, TogetherView } from '../shared/togetherContract';
import type { TogetherCalls } from './sharedCopy';

/** The window's side of editing together (22 Dec 2026): what each document open here is shared as, one line on which the
 * app's own server tells what happens, and the questions to it. The line is open only while a shared document is. */
export type TogetherState = { view: TogetherView | null;
  /** This app's own server does not answer: the changes wait in this window. */
  waiting?: boolean;
  /** Something to say after a session ended, or that another window began one. */
  notice?: string; elsewhere?: boolean };
const NONE: TogetherState = { view: null }, states = new Map<string, TogetherState>(), watchers = new Set<() => void>();
export const togetherState = (docId: string) => states.get(docId) ?? NONE;
export function tellTogether(docId: string, change: Partial<TogetherState>) {
  const next = { ...togetherState(docId), ...change };
  if (next.view || next.notice || next.elsewhere) states.set(docId, next); else states.delete(docId);
  for (const tell of [...watchers]) tell();
}
export function watchTogether(tell: () => void) { watchers.add(tell); return () => { watchers.delete(tell); }; }

async function checked(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body = await response.json().catch(() => null) as { error?: string } | null;
  throw Object.assign(new Error(body?.error || 'The app’s server does not answer.'), { status: response.status });
}
const root = '/api/studio-together', at = (docId: string, step = '') => `${root}/${encodeURIComponent(docId)}${step}`;
const ask = async <T>(method: string, url: string, body?: unknown): Promise<T> => (await checked(await fetch(url, { method, credentials: 'same-origin', cache: 'no-store', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }))).json() as Promise<T>;
const headed = (head: unknown, saved: unknown) => new Blob([JSON.stringify(head), '\n', JSON.stringify(saved)]);
const send = async (url: string, head: unknown, saved: unknown) => (await checked(await fetch(url, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: headed(head, saved) }))).json();
const noted = async (docId: string, answer: Promise<TogetherView>) => { const view = await answer; tellTogether(docId, { view }); return view; };

/** What a document is shared as; null for one that is not. */
export async function readTogether(docId: string): Promise<TogetherView | null> {
  const response = await fetch(at(docId), { credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 404) return null;
  return (await checked(response)).json() as Promise<TogetherView | null>;
}
/** Before a kept document opens: is it shared? A shared one is never changed outside its session, so when the app's
 * server cannot say, one that was shared here before does not open yet; every other one opens as ever. */
export async function sharedAtOpening(docId: string): Promise<TogetherView | null> {
  try { return await readTogether(docId); } catch (problem) { if (wasShared(docId)) throw new Error(`This document is edited together, and the app cannot reach what the others changed. ${(problem as Error).message}`); return null; }
}
const MARK = 'ge.together.v1:';
const wasShared = (docId: string) => { try { return localStorage.getItem(MARK + docId) !== null; } catch { return false; } };
export function markShared(docId: string, on: boolean) { try { if (on) localStorage.setItem(MARK + docId, '1'); else localStorage.removeItem(MARK + docId); } catch { /* the app's server knows */ } }
export const shareDocument = (docId: string, head: { kind: OriginalKind; title: string; name: string }, saved: unknown) => noted(docId, send(at(docId), head, saved) as Promise<TogetherView>);
/** `docId`: the new document of this app that it becomes; the answer says another one when it is here already. */
export const joinDocument = (docId: string, request: { name: string; code: string }) => ask<TogetherView>('POST', `${root}/join`, { docId, ...request });
export const inviteTo = (docId: string) => noted(docId, ask('POST', at(docId, '/invite')));
export const endInvite = (docId: string) => noted(docId, ask('DELETE', at(docId, '/invite')));
export const takeOut = (docId: string, person: string) => noted(docId, ask('DELETE', at(docId, `/people/${encodeURIComponent(person)}`)));
export const renameMe = (docId: string, name: string) => noted(docId, ask('PATCH', at(docId), { name }));
export const leaveSession = (docId: string) => ask('DELETE', at(docId));

// ---------- the line ----------
const me = crypto.randomUUID(), copies = new Map<string, { event(event: TogetherEvent): void; again(): void }>();
let count = 0, source: EventSource | null = null, ready: Promise<void> | null = null;
/** The server knows this window's line before a document is opened on it. */
function listen(): Promise<void> {
  return (ready ??= new Promise(done => {
    source = new EventSource(`${root}/events?line=${me}`, { withCredentials: true });
    let first = true;
    source.addEventListener('ready', () => { if (first) { first = false; done(); } else for (const copy of copies.values()) copy.again(); });
    source.onmessage = message => {
      const event = JSON.parse(message.data as string) as TogetherEvent;
      if (event.type === 'view') { if (copies.has(event.line ?? '')) tellTogether(event.docId, { view: event.view }); } else copies.get(event.line ?? '')?.event(event);
    };
    // The copies ask by themselves when the server does not answer at first; a browser opens a lost line again.
    setTimeout(done, 3_000);
  }));
}
/** The calls of one copy of a document, on a line of its own; `end` closes it. */
export async function openLine(docId: string, copy: { event(event: TogetherEvent): void; again(): void }): Promise<TogetherCalls & { end(): Promise<void> }> {
  await listen();
  const line = `${me}.${++count}`, on = (step: string, more = '') => at(docId, `${step}?line=${line}${more}`);
  copies.set(line, copy);
  return {
    async content(_docId, own, was) {
      const bytes = new Uint8Array(await (await checked(await fetch(on('/content', `&me=${own}${was ? `&was=${was}` : ''}`), { credentials: 'same-origin', cache: 'no-store' }))).arrayBuffer()), end = bytes.indexOf(10), read = new TextDecoder();
      return { ...JSON.parse(read.decode(bytes.subarray(0, end))), saved: JSON.parse(read.decode(bytes.subarray(end + 1))) };
    },
    sync: (_docId, own, sent) => ask('POST', on('/sync'), { me: own, ...sent }),
    start: (_docId, mark, saved) => send(on('/start'), mark, saved),
    async end() {
      copies.delete(line);
      if (!copies.size) { source?.close(); source = null; ready = null; }
      await fetch(on('/close'), { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(() => undefined);
    },
  };
}

// ---------- the name the others see ----------
const NAME = 'ge.together-name';
export function myName(): string { try { return localStorage.getItem(NAME) ?? ''; } catch { return ''; } }
export function keepMyName(name: string) { try { localStorage.setItem(NAME, name); } catch { /* asked again next time */ } }
