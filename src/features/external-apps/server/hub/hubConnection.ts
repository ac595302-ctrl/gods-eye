import type { HubApp, HubAppState, HubGroup, HubItem, HubMessage, HubPlaceRef } from '../../shared/hub';

/** What every connected app does for the hub. A connection reads and waits; it sends only when `send` is called, which
 * happens on the person's own press. */
export type HubSend = { placeId: string; text: string; replyTo?: string; link?: { url: string; title: string; description?: string; imageUrl?: string } };
export type HubSink = {
  /** Something for the inbox. `quiet` fills it without telling the person, as at the first read. */
  item(item: HubItem, quiet?: boolean): void;
  /** Read in its own app, so it no longer waits here. */
  read(match: (item: HubItem) => boolean): void;
  /** Every message in a place the person may have chosen to keep or to show in the feed. */
  message(app: HubApp, place: HubPlaceRef, message: HubMessage): void;
  state(state: HubAppState): void;
};
export interface HubConnection {
  readonly app: HubApp;
  state(): HubAppState;
  start(): void;
  stop(): void;
  groups(): Promise<HubGroup[]>;
  messages(placeId: string, before?: string): Promise<{ messages: HubMessage[]; earlier: boolean }>;
  send(input: HubSend): Promise<HubMessage>;
}

/** An error a page may show as it is. `status` is the HTTP status the hub's own route answers with. */
export class HubError extends Error {
  constructor(message: string, readonly status = 502) { super(message); this.name = 'HubError'; }
}

export const wait = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
  if (signal?.aborted) { resolve(); return; }
  const timer = setTimeout(done, ms);
  timer.unref?.();
  function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }
  signal?.addEventListener('abort', done, { once: true });
});

/** The next delay after a lost connection: 2 s, then twice as long each time, up to ten minutes, never all at once. */
export const retryDelay = (failures: number, random = Math.random) => Math.round(Math.min(600_000, 2_000 * 2 ** Math.min(failures, 9)) * (0.75 + random() * 0.5));

export const cleanText = (value: unknown, max: number): string => typeof value !== 'string' ? '' : value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
export const httpsUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 2000 || !URL.canParse(value)) return undefined;
  return new URL(value).protocol === 'https:' ? value : undefined;
};

/** A service that does not answer: the page says it, and the connection keeps trying by itself. */
export const unanswered = (name: string, what = 'messages') => ({ status: 'problem' as const, trying: true, problem: `${name} does not answer. New ${what} appear${what === 'mail' ? 's' : ''} when it does.` });
