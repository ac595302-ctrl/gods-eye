import { noJson } from '../../../shared/noJson';
import { useEffect, useSyncExternalStore } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import type { AppMessage } from '../../../platform/notifications/notify';
import { HUB_APP_NAME, type HubAppState, type HubCounts, type HubEvent, type HubItem, type HubRow, type HubSettings } from '../shared/hub';

/** The sidebar reads this file for its counts, so what tells the person is loaded with the first message only. */
const notify = (message: AppMessage) => { void import('../../../platform/notifications/notify').then(owner => { owner.notify(message); }).catch(() => undefined); };

/** The page's side of the hub (20 Dec 2026): one kept inbox for the Inbox page, the bell and the tab counts. The app's
 * one event stream (Alerts' watcher) hands its `hub` messages here, so there is no second stream and no timer. The
 * inbox itself is read only while something shows it. */
export type HubInboxData = { rows: HubRow[]; counts: HubCounts; states: HubAppState[]; settings: HubSettings; problem?: string };
export type HubView = { inbox: HubInboxData | null; counts: HubCounts; states: HubAppState[] | null; error: string };

export async function hubRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/hub/${path}`, body === undefined ? { credentials: 'same-origin', signal } : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
    // The browser's own words ("Failed to fetch") say nothing to a person; an ended request stays ended.
    .catch(reason => { if (signal?.aborted) throw reason; throw new Error('God’s Eye did not answer. Try again.'); });
  const answer = await response.json().catch(noJson);
  if (!response.ok) throw new Error(typeof answer.error === 'string' ? answer.error : 'God’s Eye did not answer. Try again.');
  return answer as T;
}

const NONE: HubCounts = { total: 0, mail: 0, messages: 0, mentions: 0 };
let view: HubView = { inbox: null, counts: NONE, states: null, error: '' };
let stateEpoch = 0;
const changedAt = new Map<HubAppState['app'], number>();
let readers = 0, reading: Promise<void> | null = null, stale = true, soon: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const set = (next: Partial<HubView>) => { view = { ...view, ...next }; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function readHub(): Promise<void> {
  if (reading) return reading;
  stale = false;
  const epoch = stateEpoch;
  // An answer without its rows or settings (an older or failing server) is an error here, not a page that breaks on it.
  return reading ??= hubRequest<HubInboxData>('inbox')
    .then(inbox => {
      if (!Array.isArray(inbox?.rows) || !inbox.settings || typeof inbox.settings !== 'object') throw Error('The inbox answer was incomplete. Try again.');
      return { ...inbox, settings: { ...inbox.settings, interrupt: inbox.settings.interrupt || {} as HubSettings['interrupt'] } };
    })
    .then(inbox => {
      // A state event may race this read. Only an exact match to each changed owner may settle it.
      for (const [app, at] of changedAt) if (at > epoch) {
        const current = heard.get(app), snapshot = hubState(inbox.states, app);
        if (snapshot?.owner !== current?.owner || Boolean(snapshot?.connected) !== Boolean(current?.connected) ||
          inbox.rows.some(row => row.app === app && (!current?.owner || row.owner !== current.owner))) {
          stale = true; return;
        }
      }
      hear(inbox.states || [], true);
      set({ inbox, counts: inbox.counts || NONE, states: inbox.states || [], error: '' });
    }, error => { stale = true; if (epoch === stateEpoch) set({ error: error instanceof Error ? error.message : 'The inbox did not open.', states: view.states ?? [] }); })
    .finally(() => { reading = null; if (stale && readers && (epoch !== stateEpoch || !view.error)) later(); });
}
/** Messages can arrive in a burst: they are read once. */
function later() {
  stale = true;
  if (!readers || soon) return;
  soon = setTimeout(() => { soon = null; if (readers && !reading) void readHub(); }, 250);
}
export function useHub(active = true): HubView {
  const now = useSyncExternalStore(subscribe, () => view, () => view);
  useEffect(() => {
    if (!active) return undefined;
    readers += 1;
    if (stale) void readHub();
    return () => { readers -= 1; };
  }, [active]);
  return now;
}
export const useHubEpoch = () => useSyncExternalStore(subscribe, () => stateEpoch, () => stateEpoch);
export const useHubCounts = () => useSyncExternalStore(subscribe, () => view.counts, () => view.counts);
export const hubState = (states: readonly HubAppState[] | null, app: HubAppState['app']) => states?.find(state => state.app === app);

/** Marks rows read here at once, then on the server; the server's answer is the truth. */
export async function markHubRead(input: { ids?: string[]; all?: boolean; app?: HubAppState['app']; place?: string; owner?: string }) {
  const { owner, ...read } = input, epoch = stateEpoch;
  const owners: Partial<Record<HubAppState['app'], string>> = input.all ? Object.fromEntries((view.states || []).flatMap(state => state.owner ? [[state.app, state.owner]] : []))
    : input.app && owner ? { [input.app]: owner } : {};
  if (view.inbox) {
    const ids = new Set(input.ids || []);
    const rows = view.inbox.rows.map(row => !row.read && owners[row.app] === row.owner && Boolean(row.owner) && (input.all || row.itemIds.some(id => ids.has(id)) || (input.app === row.app && input.place === row.place.id)) ? { ...row, read: true } : row);
    set({ inbox: { ...view.inbox, rows } });
  }
  const { counts } = await hubRequest<{ counts: HubCounts }>('read', { ...read, owners });
  if (epoch === stateEpoch) set({ counts: counts || view.counts });
  later();
}
export async function saveHubSettings(settings: HubSettings) {
  const before = view.inbox, epoch = stateEpoch;
  if (before) set({ inbox: { ...before, settings } });
  try { const saved = await hubRequest<{ settings: HubSettings }>('settings', settings); if (epoch === stateEpoch && view.inbox?.settings === settings) set({ inbox: { ...view.inbox, settings: saved.settings } }); }
  catch (error) { if (epoch === stateEpoch && before && view.inbox?.settings === settings) set({ inbox: { ...view.inbox, settings: before.settings } }); throw error; }
}

/** What a window's data asks for. `provider` is the older name of `tab`; with the tab "connections" it names the app to
 * connect, so "Connect Gmail" in Command Center opens Gmail's steps. */
export function externalAppsPlace(data: any): (ExternalAppsPlace & { sequence: number }) | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const word = (value: unknown, limit = 60) => typeof value === 'string' && value && value.length <= limit ? value : undefined;
  const provider = word(data.provider), tab = word(data.tab), connections = tab === 'connections';
  const place = { tab: connections ? 'connections' : tab || provider, connect: word(data.connect) || (connections ? provider : undefined), chat: word(data.chat, 200), mail: word(data.mail, 300), ...(typeof data.mailboxKey === 'string' && /^[a-f0-9]{64}$/.test(data.mailboxKey) ? { mailboxKey: data.mailboxKey } : {}) };
  return Object.values(place).some(Boolean) ? { ...place, sequence: Number.isFinite(data.sequence) ? data.sequence : 0 } : undefined;
}
/** Every way into External Apps at one place: the inbox, one app, or the steps that connect one. */
export type ExternalAppsPlace = { tab?: string; connect?: string; chat?: string; mail?: string; mailboxKey?: string };
export function openExternalApps(place: ExternalAppsPlace = {}) {
  useAppStore.getState().openWindow('flash-wire', 'External Apps', { ...place, sequence: Date.now() });
}
/** Where one row of the inbox lives in the app. */
export function openHubItem(item: Pick<HubItem, 'app' | 'place' | 'id' | 'owner' | 'mailSource'>) {
  if (item.app === 'gmail') openExternalApps({ tab: 'gmail', ...(item.mailSource ? { mail: item.mailSource.messageId, mailboxKey: item.mailSource.mailboxKey } : {}) });
  else if (item.app === 'bluesky') openExternalApps({ tab: 'bluesky' });
  else if (item.owner && heard.get(item.app)?.owner === item.owner) openExternalApps({ tab: item.app, chat: item.place.id });
  else openExternalApps({ tab: 'inbox' });
}

const burst: HubItem[] = [];
let announceTimer: ReturnType<typeof setTimeout> | null = null;
function announce(systemAllowed: boolean) {
  announceTimer = null;
  const items = burst.splice(0);
  if (!items.length) return;
  const first = items[items.length - 1];
  notify({ key: `hub:${items.length}:${first.id}`, featureId: 'messages', level: 'info', personal: true, system: systemAllowed,
    title: items.length === 1 ? `${first.from.name} on ${HUB_APP_NAME[first.app]}` : `${items.length} new messages, the latest from ${first.from.name}`,
    message: (first.title ? `${first.title}. ` : '') + first.text,
    action: { type: 'hub', ...(items.length === 1 ? { app: first.app, place: first.place.id, item: first.id, owner: first.owner, ...(first.mailSource ? { mailSource: first.mailSource } : {}) } : {}) } });
}
/** A connection that the person made and that does not work any more: new messages do not come, so the person must know.
 * (A key that is refused while connecting is never saved: its own page says it.) */
/** What the server last said of each connection. The pages' own list (`view.states`) comes whole with the inbox; until then
 * one app's word must not stand for all of them, or the others would look as if they were not connected. */
const heard = new Map<HubAppState['app'], HubAppState>();
const hear = (states: readonly HubAppState[], snapshot = false) => {
  const changed = new Set(states.filter(state => { const prior = heard.get(state.app); return prior ? prior.owner !== state.owner || prior.connected !== state.connected : true; }).map(state => state.app));
  if (changed.size) {
    stateEpoch++;
    for (const app of changed) changedAt.set(app, stateEpoch);
    if (!snapshot) stale = true;
    for (let index = burst.length - 1; index >= 0; index--) if (changed.has(burst[index].app)) burst.splice(index, 1);
    if (!snapshot && view.inbox) {
      const rows = view.inbox.rows.filter(row => !changed.has(row.app));
      const counts = rows.reduce((result, row) => { if (!row.read) { result.total += row.count; result[row.kind === 'mail' ? 'mail' : row.kind === 'mention' ? 'mentions' : 'messages'] += row.count; } return result; }, { ...NONE });
      set({ inbox: { ...view.inbox, rows, counts }, counts });
    } else if (!snapshot) set({ counts: NONE });
  }
  for (const state of states) heard.set(state.app, state);
  if (!snapshot && view.states) {
    const merged = [...view.states.map(known => states.find(state => state.app === known.app) || known), ...states.filter(state => !hubState(view.states, state.app))];
    set({ states: merged, ...(view.inbox ? { inbox: { ...view.inbox, states: merged } } : {}) });
  }
};
const LOST_WAIT = 20_000, lost = new Map<HubAppState['app'], ReturnType<typeof setTimeout>>();
function connectionChanged(before: HubAppState | undefined, next: HubAppState, systemAllowed: boolean) {
  const waiting = lost.get(next.app);
  // A service that does not answer repairs itself: with no internet every app would tell it at once.
  if (next.status !== 'problem' || next.trying) { if (waiting) { clearTimeout(waiting); lost.delete(next.app); } return; }
  if (waiting || (before?.status === 'problem' && !before.trying)) return;
  // A short break (sleep, a changed network) repairs itself: only a problem that stays is told, once a day for each app.
  lost.set(next.app, setTimeout(() => {
    lost.delete(next.app);
    const now = heard.get(next.app);
    if (now?.status !== 'problem' || now.trying) return;
    const name = HUB_APP_NAME[next.app];
    notify({ key: `connection:${next.app}:${new Date().toDateString()}`, featureId: 'flash-wire', level: 'warning', personal: true, system: systemAllowed, title: `${name} is not connected any more`,
      message: next.problem || 'New messages do not come in. Connect it again.', action: { type: 'open-window', app: 'flash-wire', title: 'External Apps', data: { tab: 'connections', connect: next.app } } });
  }, LOST_WAIT));
}
/** One message of the app's event stream. Only an item the person chose to be interrupted for makes a notification. */
export function receiveHubEvent(event: HubEvent, systemAllowed: boolean) {
  if (event.type === 'place') { window.dispatchEvent(new CustomEvent('gods-eye:hub-place', { detail: { app: event.app, place: event.place } })); return; }
  if (event.type === 'state') {
    connectionChanged(heard.get(event.state.app), event.state, systemAllowed);
    hear([event.state]);
    later();
    return;
  }
  if (event.type === 'item' && heard.has(event.item.app) && heard.get(event.item.app)?.owner !== event.item.owner) return;
  if (event.type === 'ready' && event.states) {
    for (const state of event.states) connectionChanged(undefined, state, systemAllowed);
    hear(event.states);
  }
  if (event.counts) set({ counts: event.counts });
  // A window that reconnects has missed what came while it was away.
  later();
  if (event.type !== 'item' || !event.interrupt) return;
  burst.push(event.item);
  announceTimer ??= setTimeout(() => announce(systemAllowed), 1500);
}
/** A saved story shared in a chat opens as its own record in Unified Files: the one record that the Feed and the maps use. */
export function openHubStory(card: { objectId?: string }) {
  if (card.objectId) useAppStore.getState().openWindow('files', 'Unified Files', { objectId: card.objectId });
}
