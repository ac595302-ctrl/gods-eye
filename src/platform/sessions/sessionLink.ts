import { useSyncExternalStore } from 'react';
import { currentFeatureLabel } from '../featureCompatibility';
import { runningWork, subscribeRunningWork } from './runningWork';
import { PAGE_ID, windowSessionName } from './openSessions';

/**
 * Open sessions working together (owner, 6 Dec 2026: "sessions should be allowed to collaborate on every feature and share
 * data ONLY IF ALLOWED BY THE USER IN SETTINGS"). Off by default; the switch is in Settings › Memory and in the launcher's
 * Sessions. When it is on, each open session tells the others its name, its screen and its running work, and a person can
 * send a screen to another session, which opens it only when the person there chooses Open.
 *
 * Unified Memory is shared by every session either way: this switch is about live exchange between open sessions. Nothing
 * leaves this device (a BroadcastChannel on the app's own origin). When it is off, no channel is open.
 */
const CHANNEL = 'gods-eye:sessions';
const MAX_PEERS = 8, MAX_INBOX = 4, MAX_RUNNING = 8;

export interface PeerSession { windowId: string; name: string; screen: string; route: string; running: string[] }
/** A window to open in another session: what the shared Handoff menu would open here (after the server checked the records). */
export interface SessionLaunch { type: string; title: string; data?: Record<string, unknown>; size?: { width: number; height: number } }
export interface SentScreen { id: string; fromName: string; route: string; title: string; launch?: SessionLaunch }
type Message =
  | { type: 'here'; peer: PeerSession }
  | { type: 'who'; from: string }
  | { type: 'bye'; from: string }
  | { type: 'send'; to: string; screen: SentScreen };

// The switch lives in ./sessionsTogether, which start-up code reads without loading this link.
export { sessionsTogether, setSessionsTogether, useSessionsTogether } from './sessionsTogether';

// ---- The live link: open only while the switch is on.
const windowId = PAGE_ID;
let channel: BroadcastChannel | null = null;
let peers: PeerSession[] = [], inbox: SentScreen[] = [], screen = { route: '/', title: 'Launch screen' };
const linkListeners = new Set<() => void>();
const emit = () => { for (const listener of linkListeners) listener(); };
const clean = (value: unknown, max = 120) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const ROUTE = /^\/(?:dashboard(?:\/[a-z0-9-]+)*)?(?:\?[^#\s]{0,400})?$/;
// The Handoff menu's destinations (src/shared/universalHandoff.ts). A sent window is one of these, with bounded data.
const LAUNCH_TYPES = new Set(['neural-map', 'world-map', 'intel-search', 'report-studio', 'files', 'reader', 'analytics', 'alco', 'predictions']);
const MAX_LAUNCH_CHARS = 200_000;
function readLaunch(value: unknown): SessionLaunch | undefined {
  const launch = value as Partial<SessionLaunch> | null | undefined;
  if (!launch || typeof launch !== 'object' || typeof launch.type !== 'string' || !LAUNCH_TYPES.has(launch.type)) return undefined;
  const data = launch.data && typeof launch.data === 'object' && !Array.isArray(launch.data) ? launch.data : {};
  try { if (JSON.stringify(data).length > MAX_LAUNCH_CHARS) return undefined; } catch { return undefined; }
  const side = (number: unknown, fallback: number) => typeof number === 'number' && Number.isFinite(number) ? Math.max(320, Math.min(4000, number)) : fallback;
  return { type: launch.type, title: clean(launch.title, 120) || launch.type, data, size: { width: side(launch.size?.width, 1100), height: side(launch.size?.height, 760) } };
}

function self(): PeerSession {
  return { windowId, name: windowSessionName(), screen: screen.title, route: screen.route, running: runningWork().map(item => item.label).slice(0, MAX_RUNNING) };
}
const post = (message: Message) => { try { channel?.postMessage(message); } catch { /* a closed channel: the other sessions drop this one */ } };
export function announceSession() { if (channel) post({ type: 'here', peer: self() }); }

function readPeer(value: unknown): PeerSession | null {
  const peer = value as Partial<PeerSession> | null;
  if (!peer || typeof peer.windowId !== 'string' || peer.windowId === windowId) return null;
  const route = clean(peer.route, 420);
  return { windowId: peer.windowId.slice(0, 64), name: clean(peer.name, 80) || 'Unnamed session', screen: clean(peer.screen, 80),
    route: ROUTE.test(route) ? route : '/', running: Array.isArray(peer.running) ? peer.running.map(item => clean(item)).filter(Boolean).slice(0, MAX_RUNNING) : [] };
}
function receive(event: MessageEvent<Message>) {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  if (message.type === 'here') {
    const peer = readPeer(message.peer);
    if (!peer) return;
    peers = [peer, ...peers.filter(item => item.windowId !== peer.windowId)].slice(0, MAX_PEERS);
    emit();
  } else if (message.type === 'who' && message.from !== windowId) {
    announceSession();
  } else if (message.type === 'bye') {
    const before = peers.length;
    peers = peers.filter(item => item.windowId !== message.from);
    if (peers.length !== before) emit();
  } else if (message.type === 'send' && message.to === windowId) {
    const launch = message.screen?.launch === undefined ? undefined : readLaunch(message.screen.launch);
    if (message.screen?.launch !== undefined && !launch) return;
    const route = launch ? '' : clean(message.screen?.route, 420);
    if (!launch && !ROUTE.test(route)) return;
    const screenSent: SentScreen = { id: clean(message.screen.id, 64) || String(Date.now()), fromName: clean(message.screen.fromName, 80) || 'Another session', route,
      title: clean(message.screen.title, 200) || launch?.title || route, ...(launch ? { launch } : {}) };
    inbox = [screenSent, ...inbox.filter(item => item.id !== screenSent.id)].slice(0, MAX_INBOX);
    emit();
  }
}
const leave = () => post({ type: 'bye', from: windowId });
// A session that closed without saying so drops out when this one asks again (when it is shown).
const askAgain = () => { if (document.visibilityState !== 'visible' || !channel) return; peers = []; emit(); post({ type: 'who', from: windowId }); announceSession(); };

/** Opens the link (the switch is on). Returns the close step. */
export function startSessionLink(): () => void {
  if (channel || typeof BroadcastChannel === 'undefined') return () => undefined;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = receive;
  const stopRunning = subscribeRunningWork(announceSession);
  globalThis.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', askAgain);
  post({ type: 'who', from: windowId });
  announceSession();
  return () => {
    leave();
    stopRunning();
    globalThis.removeEventListener('pagehide', leave);
    document.removeEventListener('visibilitychange', askAgain);
    channel?.close(); channel = null; peers = []; inbox = [];
    emit();
  };
}

/** The screen this session shows, told to the others when it changes. */
export function noteSessionScreen(route: string) {
  const path = route.split('?')[0], id = path === '/dashboard' ? 'dashboard' : path.startsWith('/dashboard/') ? path.split('/')[2] : '';
  screen = { route, title: id ? currentFeatureLabel(id) : 'Launch screen' };
  announceSession();
}
/** Sends this session's screen to another open session. It opens there only when the person there chooses Open. */
export function sendScreenTo(peer: PeerSession) {
  if (!channel) return false;
  post({ type: 'send', to: peer.windowId, screen: { id: `${windowId}:${Date.now()}`, fromName: windowSessionName(), route: screen.route, title: screen.title } });
  return true;
}
/** Sends a window (a record handed on from the shared Handoff menu) to another open session. It opens there only on Open. */
export function sendLaunchTo(peer: PeerSession, launch: SessionLaunch, title: string) {
  if (!channel) return false;
  post({ type: 'send', to: peer.windowId, screen: { id: `${windowId}:${Date.now()}`, fromName: windowSessionName(), route: '', title, launch } });
  return true;
}
export function dismissSentScreen(id: string) { inbox = inbox.filter(item => item.id !== id); emit(); }

const subscribeLink = (listener: () => void) => { linkListeners.add(listener); return () => { linkListeners.delete(listener); }; };
export const useSessionPeers = () => useSyncExternalStore(subscribeLink, () => peers, () => peers);
export const useSentScreens = () => useSyncExternalStore(subscribeLink, () => inbox, () => inbox);
