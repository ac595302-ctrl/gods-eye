import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  fetchFlashWireUpdates,
} from '../src/features/external-apps/runtime/flashWireService';
import { useFlashWireStore } from '../src/store/useFlashWireStore';

import { HubService, type HubDeps } from '../src/features/external-apps/server/hub/hubService';
import type { HubItem } from '../src/features/external-apps/shared/hub';

const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const priorFetch = globalThis.fetch;
const priorState = useFlashWireStore.getState();

type PendingRequest = {
  url: string;
  signal: AbortSignal;
  resolve: (response: Response) => void;
};
let requests: PendingRequest[] = [];

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  },
});

globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
  const signal = init?.signal as AbortSignal;
  const request = { url: String(input), signal, resolve };
  requests.push(request);
  signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
})) as typeof fetch;

const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
};

function enableTestSources() {
  useFlashWireStore.setState((state) => ({
    connectedSources: {
      ...state.connectedSources,
      financial: true,
      opensecrets: true,
      email: false,
      twitter: false,
    },
    gmailToken: null,
    xToken: null,
  }));
}

try {
  enableTestSources();
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = fetchFlashWireUpdates({ signal: firstController.signal });
  const second = fetchFlashWireUpdates({ signal: secondController.signal });
  await settle();
  assert.equal(requests.length, 4, 'two callers share one financial triplet and one OpenSecrets request');
  firstController.abort();
  await first;
  assert.ok(requests.every((request) => !request.signal.aborted), 'one departing caller preserves every shared source request');
  secondController.abort();
  await Promise.all([second, settle()]);
  assert.ok(requests.every((request) => request.signal.aborted), 'the final caller aborts all selected source requests');
  assert.equal(useFlashWireStore.getState().isFetching, false);

  requests = [];
  enableTestSources();
  useFlashWireStore.setState({ events: [] });
  const staged = fetchFlashWireUpdates();
  await settle();
  const stagedOpenSecrets = requests.find((request) => request.url.includes('/api/opensecrets/feed'));
  assert.ok(stagedOpenSecrets);
  stagedOpenSecrets.resolve(Response.json({
    articles: [{ id: 'policy', title: 'Policy money update', source: 'OpenSecrets', pubDate:'2026-01-01T12:00:00Z' }],
    cache: 'fresh',
    status: { configured: true },
  }));
  await settle();
  assert.deepEqual(useFlashWireStore.getState().events, [], 'OpenSecrets publication waits for financial staging');
  requests.filter((request) => request !== stagedOpenSecrets).forEach((request) => {
    request.resolve(request.url === '/api/news'
      ? Response.json([{ id: 'market', headline: 'Market update', source: 'Market Desk', datetime:'2026-01-01T12:00:01Z' }])
      : Response.json([]));
  });
  await staged;
  assert.deepEqual(
    useFlashWireStore.getState().events.map((event) => event.id),
    ['alco-fin-news-market', 'opensecrets-policy'],
    'financial content publishes before concurrently fetched OpenSecrets enrichment',
  );

  requests = [];
  enableTestSources();
  const sourceScoped = fetchFlashWireUpdates();
  await settle();
  assert.equal(requests.length, 4);
  useFlashWireStore.setState((state) => ({
    connectedSources: { ...state.connectedSources, opensecrets: false },
  }));
  await settle();
  const openSecrets = requests.find((request) => request.url.includes('/api/opensecrets/feed'));
  const financial = requests.filter((request) => !request.url.includes('/api/opensecrets/feed'));
  assert.equal(openSecrets?.signal.aborted, true, 'disabling OpenSecrets aborts its own transport');
  assert.ok(financial.every((request) => !request.signal.aborted), 'disabling OpenSecrets does not cancel financial transports');
  financial.forEach((request) => request.resolve(Response.json([])));
  await sourceScoped;
  assert.equal(useFlashWireStore.getState().isFetching, false);

  requests = [];
  useFlashWireStore.setState((state) => ({
    connectedSources: {
      ...state.connectedSources,
      financial: false,
      opensecrets: false,
      email: true,
      twitter: false,
    },
    gmailToken: 'server-managed',
    xToken: null,
  }));
  const gmailController = new AbortController();
  const gmail = fetchFlashWireUpdates({ signal: gmailController.signal });
  await settle();
  assert.equal(requests.length, 0, 'legacy Gmail source cannot fetch from Flash Wire');
  gmailController.abort();
  await gmail;

  requests = [];
  useFlashWireStore.setState((state) => ({
    connectedSources: { ...state.connectedSources, email: false, twitter: true },
    gmailToken: null,
    xToken: 'server-managed',
  }));
  const xController = new AbortController();
  const x = fetchFlashWireUpdates({ signal: xController.signal });
  await settle();
  assert.equal(requests.length, 0, 'legacy X source cannot fetch from Flash Wire');
  xController.abort();
  await x;

  const commandCenter = fs.readFileSync('src/features/command-center/ui/CommandCenter.tsx', 'utf8');
  const worldMap = fs.readFileSync('src/features/world-map/ui/index.tsx', 'utf8');
  assert.doesNotMatch(commandCenter, /fetchFlashWireUpdates|syncFlashWireUpdates/,'the host no longer initiates private connector reads');
  const activityWidget = fs.readFileSync('src/features/external-apps/widgets/ActivityWidget.tsx','utf8');
  // Since 22 Dec 2026 the widget shows the app's inbox (the Flash Wire list was never filled by a connection). The guard
  // is the same: the overview renders what was already synced, and starts no read of a private account.
  const inboxRows = fs.readFileSync('src/features/external-apps/widgets/InboxRows.tsx','utf8');
  assert.match(activityWidget, /<InboxRows /);
  assert.match(inboxRows, /useHub\(/);
  for (const widget of [activityWidget, inboxRows]) assert.doesNotMatch(widget,/fetch\(|fetchFlashWireUpdates|\/api\//,'feature widget renders authorized already-synced activity only');
  assert.match(fs.readFileSync('src/features/external-apps/runtime/hub.ts','utf8'), /hubRequest<HubInboxData>\('inbox'\)/);
  // Exercise the actual read with a saved row whose account has disconnected.
  // Any attempt to consult a provider or count unowned messages must fail.
  const archived: HubItem = {
    app: 'gmail', id: 'old', kind: 'mail', from: { id: 'operator', name: 'Operator' },
    text: 'remains private', at: '2026-01-01T00:00:00Z', place: { id: 'mail', name: 'Inbox' },
    links: [], read: false, canReply: false,
  };
  let lists = 0;
  const noProvider = () => assert.fail('an inbox read must not call a provider');
  const hub = new HubService({
    store: {
      items(filter: (item: HubItem) => boolean = () => true) { lists++; return [archived].filter(filter); },
      settings: () => ({}),
    },
    mail: noProvider, bluesky: noProvider, fetch: noProvider, memory: {},
  } as unknown as HubDeps);
  const snapshot = hub.inbox();
  assert.equal(lists, 1, 'one local snapshot backs rows and counts');
  assert.deepEqual(snapshot.rows, []);
  assert.deepEqual(snapshot.counts, { total: 0, mail: 0, messages: 0, mentions: 0 });
  assert.equal(requests.length, 0, 'the inbox asks no provider');
  assert.match(worldMap, /fetchFlashWireUpdates\(\{ signal: controller\.signal \}\)/);
  assert.match(worldMap, /flashWireRefreshControllerRef\.current\?\.abort\(\)/);
} finally {
  globalThis.fetch = priorFetch;
  useFlashWireStore.setState({
    ...priorState,
    connectedSources: { ...priorState.connectedSources },
  });
  if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
  else Reflect.deleteProperty(globalThis, 'window');
}

console.log('Flash Wire source-scoped ownership contracts passed.');
