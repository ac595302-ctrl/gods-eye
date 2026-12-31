/** What the video site's own player reports about itself (22 Dec 2026). The page cannot look into the player; the player
 * sends short messages when it is asked to ("enablejsapi"). Only two things are read here: the video has ended, so the
 * next one can start, and the video does not play in other apps, so its page is offered in place of an empty frame. */
export type PlayerNews = 'ended' | 'refused' | 'gone' | 'fault';
export const PLAYER_SITE = 'https://www.youtube-nocookie.com';

/** The player's message as one of the four facts, or null for the many others (time, volume, quality). */
export function playerSays(data: unknown): PlayerNews | null {
  let message: { event?: unknown; info?: unknown };
  try { message = typeof data === 'string' ? JSON.parse(data) : data as typeof message; } catch { return null; }
  if (!message || typeof message !== 'object') return null;
  const { event, info } = message;
  if (event === 'onError') { const code = Number(info); return code === 101 || code === 150 || code === 153 ? 'refused' : code === 100 ? 'gone' : code === 2 || code === 5 ? 'fault' : null; }
  const state = event === 'onStateChange' ? info : event === 'infoDelivery' && info && typeof info === 'object' ? (info as { playerState?: unknown }).playerState : undefined;
  return state === 0 ? 'ended' : null;
}

/** Where the player is: how far, whether it runs, and whether it can be heard. Missing parts keep their last value. */
export type PlayerState = { at: number; runs: boolean; heard: boolean };
export function playerState(data: unknown, last: PlayerState): PlayerState {
  let message: { event?: unknown; info?: unknown };
  try { message = typeof data === 'string' ? JSON.parse(data) : data as typeof message; } catch { return last; }
  if (!message || message.event !== 'infoDelivery' && message.event !== 'initialDelivery' || !message.info || typeof message.info !== 'object') return last;
  const { currentTime, playerState: state, muted, volume } = message.info as Record<string, unknown>;
  return { at: typeof currentTime === 'number' && Number.isFinite(currentTime) ? currentTime : last.at,
    // 1 plays, 3 waits for data; every other state stands still.
    runs: typeof state === 'number' ? state === 1 || state === 3 : last.runs,
    heard: typeof muted === 'boolean' || typeof volume === 'number' ? muted !== true && volume !== 0 : last.heard };
}

/** Asks the player to report. Its page can be loaded before its player listens, so the question is repeated until the
 * first answer (VideoPlayer). */
export function listenToPlayer(frame: HTMLIFrameElement) {
  for (const message of [{ event: 'listening' }, { event: 'command', func: 'addEventListener', args: ['onStateChange'] }, { event: 'command', func: 'addEventListener', args: ['onError'] }])
    frame.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: 'widget' }), PLAYER_SITE);
}
