import { useSyncExternalStore } from 'react';
import { GROK_BOT_ID as ID, grokBotPromptUrl } from './grokBotLink';

export { GROK_BOT_TEXT_MAX, grokBotIdFrom, grokBotMessage, grokBotPromptUrl } from './grokBotLink';

/** The saved Grok Bot choice (14 Dec 2026); the link and message rules are in grokBotLink.ts.
 * Storage: the operator's Bot choice (its id, or none for the primary Bot) is a UI preference of this Mac, kept in
 * this profile's local storage under one key. It is not research data and holds no key, token or account: Grok Bot
 * signs in by itself. Removing it only stops the app offering Grok Bot where that is optional. */
const STORAGE_KEY = 'gods-eye.grok-bot.v1';
const EVENT = 'gods-eye:grok-bot-changed';

export type GrokBotConnection = { botId: string | null; setUpAt: string };

function read(): GrokBotConnection | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<GrokBotConnection>;
    if (typeof value.setUpAt !== 'string' || (value.botId !== null && (typeof value.botId !== 'string' || !ID.test(value.botId)))) return null;
    return { botId: value.botId, setUpAt: value.setUpAt };
  } catch { return null; }
}
let cached: { raw: string | null; value: GrokBotConnection | null } = { raw: null, value: null };
function snapshot(): GrokBotConnection | null {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(STORAGE_KEY); } catch { /* storage refused: not set up */ }
  if (raw !== cached.raw) cached = { raw, value: read() };
  return cached.value;
}
function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === STORAGE_KEY) listener(); };
  window.addEventListener('storage', onStorage);
  window.addEventListener(EVENT, listener);
  return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(EVENT, listener); };
}

export const grokBotConnection = (): GrokBotConnection | null => (typeof window === 'undefined' ? null : snapshot());
/** The saved Grok Bot choice, the same in every window of this profile (other windows hear the storage event). */
export const useGrokBotConnection = () => useSyncExternalStore(subscribe, snapshot, () => null);

export function saveGrokBot(botId: string | null): GrokBotConnection {
  const value: GrokBotConnection = { botId, setUpAt: new Date().toISOString() };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  window.dispatchEvent(new Event(EVENT));
  return value;
}
export function removeGrokBot() {
  window.localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(EVENT));
}

/** Opens Grok Bot with the message in its box (the desktop app asks first). Uses the saved Bot, else the primary
 * Bot. The caller's window is used, so a popped-out feature opens it from its own window. */
export function openInGrokBot(text: string, owner: Window = window): string {
  const url = grokBotPromptUrl(text, grokBotConnection()?.botId ?? null);
  owner.open(url, '_blank', 'noopener,noreferrer');
  return 'Grok Bot opened with this in its message box. Read it, then press Send there.';
}
