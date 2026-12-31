import type { AppMessages } from '../connectors/drivers/app/appConnectorHost';
import { HUB_APP_NAME, type HubEvent, type HubGroup } from '../../shared/hub';
import type { HubService } from './hubService';

/** The one hub of this process. Other server parts read it through here, so none of them opens a connection of its own. */
let hub: HubService | null = null;
type ChatApp = 'discord' | 'telegram' | 'slack';
const known = new Map<ChatApp, { owner: string; groups: HubGroup[] }>();
let unsubscribe: (() => void) | undefined;
const waiting = new Set<(event: HubEvent) => void>();
export function setSharedHub(next: HubService | null) { unsubscribe?.(); hub = next; known.clear(); unsubscribe = next?.subscribe(event => { for (const listener of waiting) listener(event); }); }
export const sharedHub = () => hub;

/** Hub news for the app's one event stream (alertRoutes.ts). */
export function onHubEvent(listener: (event: HubEvent) => void) { waiting.add(listener); return () => { waiting.delete(listener); }; }

/** The channels and chats an outside AI app may ask to write in: only those the person's bots may write in now. */
export const hubMessages: AppMessages = {
  async places() {
    const source = hub;
    if (!source) return [];
    const rows: { app: ChatApp; owner: string; groups: HubGroup[] }[] = [];
    for (const app of ['discord', 'telegram', 'slack'] as const) {
      const state = source.state(app);
      if (source === hub && state.connected && state.owner) rows.push({ app, owner: state.owner, groups: await source.groups(app).catch(() => []) });
    }
    return rows.flatMap(({ app, owner, groups }) => {
      if (source !== hub || source.state(app).owner !== owner) return [];
      known.set(app, { owner, groups });
      return groups.flatMap(group => group.places.filter(place => place.canSend).map(place => ({ app, placeId: place.id, place: place.kind === 'channel' ? `#${place.name}` : place.name, group: group.name })));
    });
  },
  describe(draft) {
    const app = draft.app as ChatApp, found = known.get(app);
    if (!found || hub?.state(app).owner !== found.owner) return null;
    const group = found.groups.find(entry => entry.places.some(place => place.id === draft.placeId && place.canSend));
    const place = group?.places.find(entry => entry.id === draft.placeId);
    return group && place ? { app: HUB_APP_NAME[app], owner: found.owner, placeId: place.id, place: place.kind === 'channel' ? `#${place.name}` : place.name, group: group.name } : null;
  },
  async send(draft) {
    if (!hub || !draft.destination?.owner) throw new Error('Reopen this conversation first.');
    const sent = await hub.send(draft.app as ChatApp, { placeId: draft.placeId, text: draft.text }, draft.destination.owner);
    return { messageId: sent.id };
  },
};
