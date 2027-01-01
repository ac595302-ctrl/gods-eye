/** Cross-window invalidation carries only a provider name. A listener must reread
 * its own authorized source. Never broadcast credentials, identity or content. */
type Connector = 'maps' | 'bluesky' | 'gmail' | 'x';
const channelName = 'ge-connector-changed-v1';
const listeners = new Map<Connector, Set<() => void>>();
let channel: BroadcastChannel | undefined;
function dispatch(name: Connector) {
  for (const listen of listeners.get(name) || []) listen();
}
function connect() {
  if (!channel && typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    try {
      channel = new window.BroadcastChannel(channelName);
      channel.onmessage = event => dispatch(event.data);
    } catch { /* Standalone windows still receive local invalidations. */ }
  }
  return channel;
}
export function notifyConnectorChange(name: Connector) {
  dispatch(name);
  connect()?.postMessage(name);
}
export function notifyCredentialChanges(names: string[]) {
  // The saving window already applied its local change synchronously.
  if (names.some(name => name === 'VITE_GOOGLE_MAPS_API_KEY' || name === 'GOOGLE_MAPS_API_KEY')) connect()?.postMessage('maps');
  if (names.some(name => name === 'BLUESKY_HANDLE' || name === 'BLUESKY_APP_PASSWORD')) notifyConnectorChange('bluesky');
}
export function onConnectorChange(name: Connector, listen: () => void) {
  const group = listeners.get(name) || new Set<() => void>();
  listeners.set(name, group);
  group.add(listen);
  connect();
  return () => { group.delete(listen); };
}
