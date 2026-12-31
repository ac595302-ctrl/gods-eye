/** An ingest batch may name every source it committed. Other changes and older
 * senders remain unscoped and must be treated as potentially affecting any record. */
export type WorldMemorySourceInvalidation = {
  type: 'invalidated'; version: 1; at: number; scope: 'sources'; sourceIds: string[];
};

// One receiver per renderer, including windows that have only read Memory.
// Posting through the same channel avoids reflecting a local event back into
// a second recheck. The journal and the selection store share its lifetime.
let channel: BroadcastChannel | undefined;
let references = 0;
export function listenForMemoryChanges() {
  references++;
  if (!channel && typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    try {
      channel = new window.BroadcastChannel('wm-ingest-v1');
      channel.addEventListener('message', event => {
        if (event.data?.type === 'invalidated')
          window.dispatchEvent(new CustomEvent('world-memory:invalidated', { detail: event.data }));
      });
    } catch { /* Local events remain available. */ }
  }
  return () => { if (--references === 0) { channel?.close(); channel = undefined; } };
}

export type EntityEditInvalidation={type:'invalidated';version:1;at:number;kind:'entity-edit';recordIds:string[];undo:boolean;complete?:boolean};
export function sendMemoryChange(detail: WorldMemorySourceInvalidation | EntityEditInvalidation | {type:'invalidated'; at:number}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('world-memory:invalidated', { detail }));
  const release = listenForMemoryChanges();
  try { channel?.postMessage(detail); } catch { /* The local event was delivered. */ }
  finally { release(); }
}

/** A withdrawal or review can also change linked records. Do not send source
 * identities across windows; every open view must recheck its own authority. */
export function notifyWorldMemoryRevoked() {
  sendMemoryChange({ type: 'invalidated', at: Date.now() });
}

/** A policy change can alter access without changing content. */
export function notifyWorldMemorySourceInvalidated(sourceId: string) {
  const detail: WorldMemorySourceInvalidation & { kind: 'policy' } = { type: 'invalidated', version: 1, at: Date.now(), scope: 'sources', sourceIds: [sourceId], kind: 'policy' };
  sendMemoryChange(detail);
}

// A successful Reader save adds a publisher snapshot to an existing source.
// It does not revoke the open edition or retire a pending passage selection.
export function notifyReaderSourceKept(sourceId: string) {
  const detail: WorldMemorySourceInvalidation & { kind: 'reader-source-kept' } = {
    type: 'invalidated', version: 1, at: Date.now(), scope: 'sources', sourceIds: [sourceId], kind: 'reader-source-kept',
  };
  sendMemoryChange(detail);
}
export function isReaderSourceKept(event: Event) {
  return (event as CustomEvent).detail?.kind === 'reader-source-kept' && invalidatedSources(event)?.length === 1;
}

export function invalidatedSources(event: Event): readonly string[] | undefined {
  const detail = (event as CustomEvent<unknown>).detail;
  if (!detail || typeof detail !== 'object') return;
  const value = detail as Partial<WorldMemorySourceInvalidation>;
  if (value.type !== 'invalidated' || value.version !== 1 || value.scope !== 'sources' || typeof value.at !== 'number' || !Number.isFinite(value.at) ||
      !Array.isArray(value.sourceIds) ||
      !value.sourceIds.length || value.sourceIds.length > 1000 ||
      value.sourceIds.some(id => typeof id !== 'string' || !id || id.trim() !== id || id.length > 256)) return;
  return value.sourceIds;
}

/** The two "seen" routes can enqueue public posts or videos only. They do
 * not change watches, article editions or access. Catalogs still need the
 * refresh, but discarding the view that observed them would re-observe the
 * same items on every remount. No other write can use this notification. */
export function notifySeenMedia(endpoint: string) {
  if (endpoint !== '/api/social/bluesky/seen' && endpoint !== '/api/global-feed/videos/seen') {
    window.dispatchEvent(new Event('world-memory:invalidated'));
    return;
  }
  window.dispatchEvent(new CustomEvent('world-memory:invalidated', {
    detail: { type: 'invalidated', version: 1, scope: 'feed-media', kind: 'seen', at: Date.now() },
  }));
}

export function isSeenMedia(event: Event): boolean {
  const detail = (event as CustomEvent).detail;
  return detail?.type === 'invalidated' && detail.version === 1 && detail.scope === 'feed-media'
    && detail.kind === 'seen' && Number.isFinite(detail.at) && !('sourceIds' in detail);
}
