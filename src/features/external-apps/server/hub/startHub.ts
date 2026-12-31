import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { onConnectorChange } from '../../../../platform/connectorChanges';
import { gmailConnectionSnapshot, gmailMailboxKey } from '../connectors/drivers/gmail/gmailConnection';
import path from 'node:path';
import type { Express, RequestHandler } from 'express';
import { decryptLocalSecret, encryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';
import { getIntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { serverContributionRefusal } from '../../../../platform/memory/server/adapter/memoryAdapterRoutes';
import { sharedMemoryReads } from '../../../../platform/memory/server/sharedMemoryReads';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { createOperatorPresence, followShellPresence } from '../../../../server/power/operatorPresence';
import { matchAlertRule } from '../../../alerts/server/alertRules';
import { sharedAlerts } from '../../../alerts/server/sharedAlerts';
import type { ConnectorStore } from '../connectors/connectorStore';
import { oauthTokenStore, type StoredOAuthToken } from '../oauth/oauthTokenStore';
import { AgentLinks, defaultHome } from './agentLinks';
import type { BlueskyCaller } from './blueskyInbox';
import { closeMailbox, connectAppPassword, currentMailbox, googleSignInMail, isAppPassword, mailboxMail } from './gmailMail';
import { HubAccounts } from './hubAccounts';
import { HubError } from './hubConnection';
import { createHubMemory } from './hubMemory';
import { registerHubRoutes } from './hubRoutes';
import { createPostingStore, registerPostingRoutes } from '../posting/postingRoutes';
import { HubService, type StoryCard } from './hubService';
import { HubStore, type Sealer } from './hubStore';
import { createAnswerDraft } from './answerDraft';
import { createSetupHelp, type SetupResearch } from './setupHelp';
import { setSharedHub } from './sharedHub';

/** Starts the hub once for this process: what is saved, the connections, its routes and the links for other AI apps.
 * With nothing connected it opens no connection and runs no timer. */
export type HubStartDeps = {
  read: RequestHandler;
  mutate: RequestHandler;
  port: number;
  connectorStore: ConnectorStore;
  research(): SetupResearch | null;
  googleToken(): Promise<StoredOAuthToken>;
  bluesky: BlueskyCaller & { version(): string; checkCandidate(candidate: { identifier: string; password: string }): Promise<{ handle: string }>; status(): { connected: boolean } };
  getEnv(...names: string[]): string;
  saveKeys(values: Record<string, string>): void;
};
const sealer = (name: string): Sealer => ({ seal: plain => encryptLocalSecret(plain, name), open: sealed => decryptLocalSecret(sealed as { ciphertext: string; iv: string; tag: string }, name) });

export function startHub(app: Express, deps: HubStartDeps) {
  const presence = createOperatorPresence(), stopPresence = followShellPresence(presence, process as NodeJS.EventEmitter);
  const store = new HubStore(godsEyeDataPath('hub', 'inbox.json'), sealer('gods-eye.hub-inbox.v1'));
  const accounts = new HubAccounts(godsEyeDataPath('hub', 'accounts.json'), sealer('gods-eye.hub-accounts.v1'));
  let gmailIntent = 0, blueskyIntent = 0, stopped = false;
  const gmail = () => oauthTokenStore.read().gmail;
  const mailKey = () => gmailMailboxKey(gmailConnectionSnapshot(gmail()), deps.connectorStore.gmailReadRevision());
  const hub = new HubService({
    store, accounts,
    memory: createHubMemory({ store: getIntelRuntimeStore, refusal: serverContributionRefusal }),
    mail: () => {
      const token = gmail();
      const key = mailKey();
      if (!token || !key) return null;
      const account = () => token.accountEmail || 'Gmail', current = () => mailKey() === key;
      const mailbox = isAppPassword(token) ? currentMailbox() : null;
      const source = mailbox ? mailboxMail(mailbox, account) : googleSignInMail({ account, current, token: async () => {
        const fresh = await deps.googleToken();
        if (gmailMailboxKey(gmailConnectionSnapshot(fresh), deps.connectorStore.gmailReadRevision()) !== key) throw new HubError('The Gmail connection changed.', 409);
        return fresh.accessToken;
      } });
      return { ...source, mailboxKey: key, current };
    },
    bluesky: () => {
      if (!deps.bluesky.status().connected) return null;
      const version = deps.bluesky.version();
      const check = () => { if (deps.bluesky.version() !== version) throw new HubError('The Bluesky account changed. Reopen this conversation.', 409); };
      return {
        handle: () => { check(); return deps.bluesky.handle(); },
        async call(...input) {
          check();
          const result = await deps.bluesky.call(...input);
          check();
          return result;
        },
      };
    },
    blueskyOwner: () => deps.bluesky.status().connected ? createHash('sha256').update(JSON.stringify(['hub-bluesky-v1', deps.getEnv('BLUESKY_HANDLE'), deps.getEnv('BLUESKY_APP_PASSWORD')])).digest('hex') : null,
    // An alert rule with words also reads messages. Rules about topics or publishers are about the news only.
    ruleFor: (text, from) => sharedAlerts().rules().find(rule => rule.enabled && rule.keywords.length > 0 && !rule.topics.length && !rule.publishers.length && matchAlertRule(rule, { title: text, summary: '', publisher: from, topic: '' }))?.name,
    stories: async (urls, signal) => {
      const found = await sharedMemoryReads().feedReferences(urls.map((url, index) => ({ id: String(index), url })) as Parameters<ReturnType<typeof sharedMemoryReads>['feedReferences']>[0], signal);
      return new Map(found.flatMap((story, index): Array<[string, StoryCard]> => story.status === 'available' && story.objectId && urls[index] ? [[urls[index], { objectId: story.objectId, title: story.title || urls[index], publisher: story.publisher || '', ...(story.image ? { imageUrl: story.image } : {}) }]] : []));
    },
    away: () => presence.isAway(),
  });
  setSharedHub(hub);

  const compiled = /\.cjs$/.test(process.argv[1] || '');
  const agents = new AgentLinks({ store: deps.connectorStore, places: {
    data: godsEyeDataPath(), home: defaultHome(), appData: process.env.APPDATA, port: () => deps.port,
    node: process.env.GODS_EYE_EMBEDDING_NODE && fs.existsSync(process.env.GODS_EYE_EMBEDDING_NODE) ? process.env.GODS_EYE_EMBEDDING_NODE : process.execPath,
    bridge: compiled ? path.join(path.dirname(process.argv[1]), 'godseyeAgentBridge.cjs') : path.resolve('dist/godseyeAgentBridge.cjs'),
  } });

  const stopBluesky = onConnectorChange('bluesky', () => { blueskyIntent++; hub.refresh('bluesky'); });
  const stopGmail = oauthTokenStore.onConnectionChanged(provider => {
    if (provider !== 'gmail') return;
    gmailIntent++;
    if (!isAppPassword(gmail())) closeMailbox();
    hub.refresh('gmail');
  });
  registerPostingRoutes(app, { read: deps.read, mutate: deps.mutate, store: createPostingStore(godsEyeDataPath('hub', 'posting.json')) });
  registerHubRoutes(app, {
    read: deps.read, mutate: deps.mutate, hub: () => hub, agents: () => agents,
    help: createSetupHelp(deps.research),
    draft: createAnswerDraft(deps.research),
    async connectGmail(account, password) {
      const intent = ++gmailIntent, revision = deps.connectorStore.gmailReadRevision();
      const connected = await connectAppPassword(account, password, () => !stopped && intent === gmailIntent && revision === deps.connectorStore.gmailReadRevision());
      deps.connectorStore.setGmailReadsEnabled(true);
      hub.refresh('gmail');
      return connected;
    },
    async disconnectGmail() { gmailIntent++; oauthTokenStore.clear('gmail'); closeMailbox(); hub.refresh('gmail'); },
    async connectBluesky(handle, password) {
      const intent = ++blueskyIntent, version = deps.bluesky.version();
      let account: string;
      try { account = (await deps.bluesky.checkCandidate({ identifier: handle, password })).handle; }
      catch (error) {
        throw new HubError((error as { problem?: string })?.problem === 'rejected' ? 'Bluesky did not accept that handle and app password.' : 'Bluesky did not answer. Try again in a moment.', (error as { problem?: string })?.problem === 'rejected' ? 401 : 502);
      }
      if (stopped || intent !== blueskyIntent || deps.bluesky.version() !== version) throw new HubError('A newer connection choice replaced this request.', 409);
      deps.saveKeys({ BLUESKY_HANDLE: handle, BLUESKY_APP_PASSWORD: password });
      hub.refresh('bluesky');
      return { account };
    },
    async disconnectBluesky() { blueskyIntent++; deps.saveKeys({ BLUESKY_HANDLE: '', BLUESKY_APP_PASSWORD: '' }); hub.refresh('bluesky'); },
  });
  // After the server answers: connecting never holds back the first screen.
  const later = setTimeout(() => { agents.refresh(); hub.start(); }, 4_000);
  later.unref?.();
  const stop = () => { if (stopped) return; stopped = true; clearTimeout(later); stopPresence(); stopGmail(); stopBluesky(); setSharedHub(null); hub.stop(); closeMailbox(); };
  // The last messages are written before the process ends, also when an open window keeps the server from closing.
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  return { hub, agents, stop };
}
