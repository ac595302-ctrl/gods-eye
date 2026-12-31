import crypto from 'node:crypto';
import express, { type RequestHandler } from "express";
import { registerGmailAttachmentRoutes } from "../../features/external-apps/server/gmail/attachmentRoutes";
import { godsEyeDataPath } from "../dataDirectory";
import { oauthTokenStore, type OAuthProvider, type StoredOAuthToken } from "../../features/external-apps/server/oauth/oauthTokenStore";
import Database from 'better-sqlite3';
import { smallPageCache } from '../../platform/process/server/pageCaches';
import { registerWorldViewProviderRoutes } from "../../features/world-map/server/providers";
import { registerGmailNeuralRoutes } from "../../features/external-apps/server/connectors/gmailNeuralRoutes";
import { registerGmailMapRoutes } from "../../features/external-apps/server/connectors/gmailMapRoutes";
import { GmailConnectorHost } from "../../features/external-apps/server/connectors/drivers/gmail/gmailHost";
import { ConnectorStore } from "../../features/external-apps/server/connectors/connectorStore";
import { ConnectorGateway } from "../../features/external-apps/server/connectors/gateway";
import { GmailLegacyBridge } from "../../features/external-apps/server/connectors/gmailLegacyBridge";
import { registerConnectorRoutes } from "../../features/external-apps/server/connectors/routes";
import { registerRedditHost } from "../../features/external-apps/server/connectors/redditHost";
import { ResearchService } from "../../features/ask-ai/server/research/researchService";
import { BackgroundReaderAnalysis } from '../../features/article-reader/server/backgroundAnalysis';
import { ReaderAnalysisStore } from '../../features/article-reader/server/analysisStore';
import { liveSources } from '../../platform/live-sources/server/liveSources';
import { connectedXLiveSource } from '../../features/global-feed/server/live/feedLiveSources';
import { backgroundPublisherText } from '../../features/article-reader/server/backgroundPublisherText';
import { ResearchAttachments } from "../../features/ask-ai/server/research/attachments";
import { ResearchPluginGateway } from "../../features/ask-ai/server/research/pluginGateway";
import { registerResearchRoutes } from "../../features/ask-ai/server/research/routes";
import { registerSpeechRoutes } from '../../platform/speech/server/speechRoutes';
import { speechService } from '../../platform/speech/server/speechService';
import { soundToolsHere } from '../../features/ask-ai/server/research/mediaReader';
import { AgentSessionHost } from "../../features/ask-ai/server/agentSessions/agentSessionHost";
import { registerAgentSessionRoutes } from "../../features/ask-ai/server/agentSessions/routes";
import { ChatFiles } from "../../features/ask-ai/server/research/chatFiles";
import { registerChatStorageRoutes } from "../../features/ask-ai/server/research/chatStorageRoutes";
import { ResearchPreferencesStore } from "../../features/ask-ai/server/research/preferencesStore";
import { registerResearchArtifactRuntime } from "../../features/ask-ai/server/research/artifactRuntime";
import { registerResearchAutomationRoutes } from "../../features/ask-ai/server/research/automationRoutes";
import { ResearchAutomationRuntime } from "../../features/ask-ai/server/research/automationRuntime";
import { createResearchAutomationStore } from "../../features/ask-ai/server/research/automationStore";
import { createCodexResearchEngine } from "../../features/ask-ai/server/research/codexEngine";
import { createOpenCodeResearchEngine } from "../../features/ask-ai/server/research/opencodeEngine";
import { createEngineAccessStore } from "../../features/ask-ai/server/research/engineAccess";
import { createResearchConversationPersistence } from "../../features/ask-ai/server/research/conversationAdapter";
import { authenticateConnectorAgentRequest } from "../../features/external-apps/server/connectors/agentRequestAuth";
import { ConnectorError, type Principal } from "../../features/external-apps/server/connectors/types";
import { computeConnectorEvidenceContentRevision, connectorEvidenceIdentityMatches, connectorEvidenceSourceIdFor, createConnectorEvidenceService } from "../../features/external-apps/server/connectors/connectorEvidenceService";
import { createAttestedXEvidence, type XPostSnapshot } from "../../features/external-apps/server/connectors/attestedXEvidence";
import { gmailEvidenceItem, createAttestedGmailEvidence, type GmailMessageSnapshot } from "../../features/external-apps/server/connectors/attestedGmailEvidence";
import { getIntelRuntimeStore } from "../../platform/memory/server/intelRuntimeStore";
import { createAppConnector, type ChartRead } from "../../features/external-apps/server/connectors/drivers/app/appConnectorHost";
import { sharedMapPictureRequests } from "../../features/world-map/server/mapPictureRequests";
import { researchModelsMayReadOnServer, serverContributionRefusal } from "../../platform/memory/server/adapter/memoryAdapterRoutes";
import { sharedAlerts, sharedAlertServices } from "../../features/alerts/server/sharedAlerts";
import { hubMessages, sharedHub } from "../../features/external-apps/server/hub/sharedHub";
import { gmailFetch } from "../../features/external-apps/server/hub/gmailMail";
import { sharedMemoryReads } from "../../platform/memory/server/sharedMemoryReads";
import { readMarketFundamentals } from "../../features/stock-desk/server/market/issuerRoute";
import { createDatasetResearchSource } from "../../platform/datasets/server/datasetResearch";
import { liveDatasets } from "../../platform/datasets/server/datasetStore";
import { NeuralResearchSources } from "../../features/ask-ai/server/research/neuralSources";
import { ResearchMemoryRetention } from '../../features/ask-ai/server/research/researchMemory';
import { revokeResearchPluginGeneration } from '../../features/ask-ai/server/research/pluginMemory';
import { FeedResearchSourceIndex } from "../../features/ask-ai/server/research/feedSources";
import { registerXReadConnector } from "../../features/external-apps/server/connectors/xReadHost";
import { DurableXReadCooldownOwner } from "../../features/external-apps/server/connectors/xReadCooldown";
import { FetchXReadTransport } from "../../features/external-apps/server/connectors/drivers/x/xTransport";

import type { createOAuthRuntime } from '../../features/external-apps/server/oauth/runtime';
import type { createLegacySearchRuntime } from '../../features/intel-search/server/legacyProviders';
type OAuth = ReturnType<typeof createOAuthRuntime>;
type IntegrationPorts = Pick<OAuth, 'getAppBaseUrl' | 'readOAuthTokens' | 'getValidGoogleToken' | 'getValidXToken' | 'ensureXAccountMetadata' | 'assertGmailApiReady' | 'rememberGmailApiCooldown' | 'makeGmailApiError' | 'resolveGmailAccountEmail' | 'gmailRouteStatus' | 'gmailScopeErrorMessage'> & {
  getEnv(...names: string[]): string; serverPort: number;
  requireSensitiveRead: RequestHandler; requireLocalMutation: RequestHandler; requireDeploymentAuthentication: RequestHandler; expensiveApiLimiter: RequestHandler;
  legacySearchRuntime: ReturnType<typeof createLegacySearchRuntime>;
  /** Stock Desk's chart reader, for agents' price candles (the same source, rules and cache as its chart). */
  chartCandles: ChartRead;
};

/** Cross-feature composition: connector identity/grants are injected into the shared
 * research runtime here. This is bootstrap wiring, not a second feature implementation. */
export function createIntegrationRuntime(app: express.Express, { getEnv, serverPort, requireSensitiveRead, requireLocalMutation, requireDeploymentAuthentication, expensiveApiLimiter, legacySearchRuntime, chartCandles, getAppBaseUrl, readOAuthTokens, getValidGoogleToken, getValidXToken, ensureXAccountMetadata, assertGmailApiReady, rememberGmailApiCooldown, makeGmailApiError, resolveGmailAccountEmail, gmailRouteStatus, gmailScopeErrorMessage }: IntegrationPorts) {
  // BEGIN PRESERVED CONNECTOR AND RESEARCH INTEGRATION
  const connectorStore = new ConnectorStore();
  const worldViewUsageDb = smallPageCache(new Database(godsEyeDataPath('world-view.sqlite')), 1);
  worldViewUsageDb.pragma('journal_mode = WAL');
  worldViewUsageDb.pragma('busy_timeout = 5000');
  registerWorldViewProviderRoutes(app, { guard: requireSensitiveRead, limiter: expensiveApiLimiter, env: getEnv, db: worldViewUsageDb });
  connectorStore.initializeCapability('gmail', 'gmail.send', false);
  connectorStore.initializeCapability('gmail', 'gmail.draft', false);
  connectorStore.initializeCapability('gmail', 'gmail.read', false);
  connectorStore.initializeCapability('gmail', 'gmail.labels', false);
  connectorStore.initializeCapability('x', 'x.read', false);
  connectorStore.initializeCapability('x', 'x.following', false);
  for (const capability of ['reddit.read', 'reddit.profile', 'reddit.subscriptions', 'reddit.saved']) connectorStore.initializeCapability('reddit', capability, false);
  const redditConnector = registerRedditHost(app, { store: oauthTokenStore,
    getConfig: () => ({ clientId: getEnv('REDDIT_CLIENT_ID'), clientSecret: getEnv('REDDIT_CLIENT_SECRET'),
      redirectUri: getEnv('REDDIT_REDIRECT_URI') || `${(getEnv('APP_URL') || `http://127.0.0.1:${serverPort}`).replace(/\/+$/, '')}/auth/reddit/callback`, userAgent: getEnv('REDDIT_USER_AGENT') }),
    read: requireSensitiveRead, mutate: requireLocalMutation, getAppOrigin: getAppBaseUrl,
    nonce: (_req, res) => res.locals.cspNonce,
    readEnabled: () => connectorStore.isCapabilityEnabled('reddit', 'reddit.read'),
    onConnectionChanged: () => connectorStore.setRedditReadSettings({ readEnabled: false }),
  });
  const xReadAccess = new DurableXReadCooldownOwner(connectorStore);
  const xReadTransport = new FetchXReadTransport();
  legacySearchRuntime.bindNativeXRead(xReadAccess, xReadTransport);
  const xReadConnector = registerXReadConnector({
    currentToken: () => readOAuthTokens().x,
    validToken: () => getValidXToken(xReadAccess),
    ensureAccountMetadata: (token) => ensureXAccountMetadata(token, true, xReadAccess, xReadTransport),
    cooldown: xReadAccess,
    transport: xReadTransport,
  });
  const assertLegacyGmailReadEnabled = () => {
    if (!connectorStore.isCapabilityEnabled('gmail', 'gmail.read')) {
      throw new ConnectorError('capability_disabled', 'Gmail reads are off. Enable them in External Apps first.');
    }
  };
  const gmailConnector = new GmailConnectorHost({
    fetchImpl: gmailFetch,
    readRevision: () => connectorStore.gmailReadRevision(),
    currentToken: () => readOAuthTokens().gmail,
    validToken: getValidGoogleToken,
    resolveAccountEmail: resolveGmailAccountEmail,
    assertWriteReady: () => assertGmailApiReady('write'),
    assertReadReady: () => assertGmailApiReady('read'),
    recordReadRateLimit: (retryAfterMs) => rememberGmailApiCooldown(Date.now() + (retryAfterMs || 5 * 60_000), 'read'),
    recordProviderError: (message, retryAfter) => { makeGmailApiError(message, retryAfter, 'write'); },
  });
  const trustedConnectorActors = new WeakMap<object, Principal>();
  const missionConnectorActor = Object.freeze({ missionControl: true });
  trustedConnectorActors.set(missionConnectorActor, { kind: 'operator' });
  // God's Eye's own features for agents (news program pass 4): Memory reads, alerts and decisions on them, report drafts,
  // map picture requests, price candles and citation checks, under the same grants, approvals and audit.
  const appConnector = createAppConnector({ store: getIntelRuntimeStore, alerts: sharedAlerts, mapPictures: sharedMapPictureRequests,
    chart: () => chartCandles, contributionRefusal: serverContributionRefusal, researchAllowed: researchModelsMayReadOnServer,
    alertDecided: id => { sharedAlertServices().memory.queue(id); sharedAlertServices().personal.decided(); },
    messages: () => sharedHub() ? hubMessages : null,
    memoryReads: () => ({ record: (id, signal) => sharedMemoryReads().record({ id }, signal), feedReferences: (inputs, signal) => sharedMemoryReads().feedReferences(inputs as any, signal) as any }) });
  const connectorGateway = new ConnectorGateway({
    drivers: [gmailConnector.driver, xReadConnector.driver, redditConnector.driver, appConnector.driver],
    store: connectorStore,
    connection: (connectorId) => connectorId === 'gmail' ? gmailConnector.connection()
      : connectorId === 'x' ? xReadConnector.resolveConnection('x') : connectorId === 'reddit' ? redditConnector.resolveConnection('reddit')
      : connectorId === 'godseye' ? appConnector.connection() : null,
    authenticate: (actor) => actor && typeof actor === 'object' ? trustedConnectorActors.get(actor) || null : null,
  });
  const evidenceIdentityKey = getEnv("GODS_EYE_VAULT_KEY");
  const connectorEvidence = evidenceIdentityKey.length >= 32
    ? createConnectorEvidenceService({
      identityKey: evidenceIdentityKey,
      worldMemory: getIntelRuntimeStore(),
      authorizeConnection: ({ principal, connectorId, accountId, connectionGeneration }) => {
        if (principal.kind !== 'operator') return false;
        if (connectorId === 'x') {
          const current = xReadConnector.resolveConnection('x');
          return Boolean(connectorStore.isCapabilityEnabled('x', 'x.read') && current
            && current.scopes.includes('tweet.read') && current.scopes.includes('users.read')
            && current.accountId === accountId && current.generation === connectionGeneration);
        }
        if (connectorId !== 'gmail'
          || !connectorStore.isCapabilityEnabled('gmail', 'gmail.read')
          || !connectorStore.isCapabilityEnabled('gmail', 'gmail.labels')) return false;
        const current = gmailConnector.connection();
        const hasReadScope = current?.scopes.some((scope) => [
          'https://www.googleapis.com/auth/gmail.readonly',
          'https://www.googleapis.com/auth/gmail.modify',
          'https://mail.google.com/',
        ].includes(scope)) || false;
        return Boolean(current && hasReadScope
          && current.accountId === accountId.toLowerCase()
          && current.generation === connectionGeneration);
      },
      // F-043: session evidence ends with its connection. The token store is read first: an unreadable store or a
      // connection whose account is not resolved yet withdraws nothing.
      currentConnection: (connectorId) => {
        const token = oauthTokenStore.read()[connectorId];
        if (!token) return null;
        const current = connectorId === 'gmail' ? gmailConnector.connection()
          : connectorId === 'x' ? xReadConnector.resolveConnection('x') : redditConnector.resolveConnection('reddit');
        if (!current) throw Error('The connection is not resolved yet; session evidence is kept.');
        return { accountId: current.accountId, connectionGeneration: String(current.generation) };
      },
    })
    : undefined;
  if (connectorEvidence) {
    const endSessions = (provider: OAuthProvider) => {
      if (provider !== 'gmail' && provider !== 'x' && provider !== 'reddit') return;
      try {
        const ended = connectorEvidence.endSessionEvidence(provider);
        if (ended.revoked) console.log(`Connector evidence: ${ended.revoked} ${provider} item(s) saved for an ended session were withdrawn.`);
      } catch (error) {
        console.warn('Connector session evidence was kept:', error instanceof Error ? error.message : error);
      }
    };
    oauthTokenStore.onConnectionChanged(endSessions);
    // Catch up a disconnect or reconnect made while the app was closed, after start-up settles (one indexed read).
    setTimeout(() => { for (const provider of ['gmail', 'x', 'reddit'] as const) endSessions(provider); }, 20_000).unref?.();
  }
  const attestedXEvidence = connectorEvidence && evidenceIdentityKey.length >= 32
    ? createAttestedXEvidence({
      key: evidenceIdentityKey,
      evidence: connectorEvidence,
      connection: (actor) => connectorGateway.getProviderConnection(actor, 'x'),
      readPost: async (actor, postId, signal) => {
        const result = await connectorGateway.invoke(actor, 'x.post', { postId }, undefined, signal);
        if (result.status !== 'completed') throw new ConnectorError('invalid_output', 'X post read did not complete.');
        return (result.result as { post: XPostSnapshot | null }).post;
      },
    }) : undefined;
  const attestedGmailEvidence = connectorEvidence && evidenceIdentityKey.length >= 32
    ? createAttestedGmailEvidence({
      key: evidenceIdentityKey,
      evidence: connectorEvidence,
      connection: (actor) => connectorGateway.getProviderConnection(actor, 'gmail'),
      readMessage: async (actor, messageId, signal) => {
        const result = await connectorGateway.invoke(actor, 'gmail.message.get',
          { messageId, includeBody: true }, undefined, signal);
        if (result.status !== 'completed') throw new ConnectorError('invalid_output', 'Gmail message read did not complete.');
        return (result.result as { message: GmailMessageSnapshot | null }).message;
      },
    }) : undefined;
  const invokeXRead = async <T>(operationId: string, input: unknown): Promise<T> => {
    const result = await connectorGateway.invoke(missionConnectorActor, operationId, input);
    if (result.status !== 'completed') throw new ConnectorError('invalid_output', 'An X read unexpectedly required approval.');
    return result.result as T;
  };
  const requireXConnection = () => {
    const connection = xReadConnector.resolveConnection('x');
    if (!connection) throw new ConnectorError('not_connected', 'X is not connected.');
    return connection;
  };
  const assertXConnectionCurrent = (expected: NonNullable<ReturnType<typeof xReadConnector.resolveConnection>>) => {
    const current = xReadConnector.resolveConnection('x');
    if (!current || current.accountId !== expected.accountId || current.generation !== expected.generation) {
      throw new ConnectorError('connection_changed', 'The X account changed during this read. Retry after reconnecting.');
    }
  };
  const trustOperator = (guard: RequestHandler): RequestHandler => (req, res, next) => {
    guard(req, res, (error?: unknown) => {
      if (error) return next(error);
      trustedConnectorActors.set(req, { kind: 'operator' });
      next();
    });
  };
  const requireGmailMutation = trustOperator(requireLocalMutation);
  if (evidenceIdentityKey.length >= 32) {
    const privateEvidenceDeps = { store:connectorStore,gateway:connectorGateway,key:evidenceIdentityKey,
      guardRead:trustOperator(requireSensitiveRead),guardMutation:requireGmailMutation,source:(id:string)=>getIntelRuntimeStore().getWorldMemorySourceById(id) };
    registerGmailMapRoutes(app, privateEvidenceDeps);
    registerGmailNeuralRoutes(app, privateEvidenceDeps);
  }
  const researchScope = () => {
    const gmailGrant = connectorStore.getGrant('agent:default', 'gmail', 'gmail.read');
    const labelIds = Array.isArray(gmailGrant?.allowedLabelIds)
      ? gmailGrant.allowedLabelIds.filter((id): id is string => typeof id === 'string' && /^Label_[A-Za-z0-9_-]{1,123}$/.test(id)).slice(0, 16) : [];
    return {
      gmail: { granted: connectorStore.isCapabilityEnabled('gmail', 'gmail.read') && connectorGateway.getProviderConnection(missionConnectorActor, 'gmail') !== null, labelIds },
      x: { granted: connectorStore.isCapabilityEnabled('x', 'x.read') && connectorStore.getGrant('agent:default', 'x', 'x.read') !== null },
    };
  };
  const researchEngineAccess = createEngineAccessStore(), researchAttachments = new ResearchAttachments();
  const researchPreferences = new ResearchPreferencesStore();
  const researchPlugins = new ResearchPluginGateway(undefined, (serverId,generation) => {
    revokeResearchPluginGeneration(getIntelRuntimeStore(),serverId,generation);
  });
  const feedResearchSources = new FeedResearchSourceIndex();
  // All of X, for every AI surface, once the person connected X and allowed reading in External Apps (26 Dec 2026).
  const xReadBoundary = () => {
    const connection = xReadConnector.resolveConnection('x');
    const revision = connectorStore.xAgentReadRevision();
    return connection && revision ? crypto.createHash('sha256').update(JSON.stringify([
      connection.accountId, connection.generation, revision,
    ])).digest('hex') : null;
  };
  liveSources.register(connectedXLiveSource({
    accessKey: xReadBoundary,
    missing: () => xReadBoundary() ? null : 'No X account is connected for search. The user can connect one in External Apps and allow reading.',
    search: async (query, limit, signal) => {
      const actor = Object.freeze({ liveSearch: crypto.randomUUID() });
      trustedConnectorActors.set(actor, { kind: 'agent', grantScope: 'agent:default', agentLabel: 'Live sources' });
      const answer = await connectorGateway.invoke(actor, 'x.search', { query, limit: Math.max(10, Math.min(30, limit)) }, undefined, signal);
      if (answer.status !== 'completed') throw Error('Connected X did not complete this authorized read.');
      const posts = (answer as { result?: { posts?: Array<Record<string, any>> } }).result?.posts;
      if (!Array.isArray(posts)) throw Error('Connected X returned no qualified post list.');
      return posts.flatMap(post => typeof post.id === 'string' && typeof post.text === 'string' ? [{ id: post.id, text: post.text, ...(post.author?.username ? { author: `@${post.author.username}` } : {}), url: `https://x.com/i/status/${post.id}`, ...(post.createdAt ? { date: String(post.createdAt) } : {}) }] : []);
    } }));
  const researchService = new ResearchService({
    liveXBinding: xReadBoundary,
    feedSources: feedResearchSources,
    neuralSources: new NeuralResearchSources(getIntelRuntimeStore()),
    // Stock Desk fundamentals for Ask AI: SEC filings and statements as filed, retained in Memory as they are read.
    marketFundamentals: (input) => readMarketFundamentals(getIntelRuntimeStore, input),
    // Live dataset rows for research, read for a dataset whose Memory record the turn found, under its own grants.
    datasets: createDatasetResearchSource(liveDatasets, researchModelsMayReadOnServer),
    memoryRetention: new ResearchMemoryRetention(getIntelRuntimeStore(), {
      isCurrentPluginGeneration: (serverId,generation) => researchPlugins.isCurrentGeneration(serverId,generation),
      savedOriginal: sha256 => getIntelRuntimeStore().liveSavedOriginalSourceId(sha256), savedPrivateEvidence: read => {
      // Only evidence the operator saved under the current account and connection generation.
      const current = read.provider === 'gmail' ? gmailConnector.connection() : xReadConnector.resolveConnection('x');
      if (!current || evidenceIdentityKey.length < 32) return null;
      const identity = { connectorId: read.provider, accountId: current.accountId, connectionGeneration: String(current.generation), remoteId: read.remoteId };
      const sourceId = connectorEvidenceSourceIdFor(evidenceIdentityKey, identity);
      const source = sourceId ? getIntelRuntimeStore().getWorldMemorySourceById(sourceId) : null;
      if (read.provider === 'gmail') {
        const evidence = source?.metadata?.connectorEvidence as Record<string, unknown> | undefined;
        if (!read.mailboxKey || read.mailboxKey !== gmailConnector.mailboxKey()
          || !read.contentRevision || read.contentRevision !== evidence?.contentRevision) return null;
      }
      return source && connectorEvidenceIdentityMatches(evidenceIdentityKey, source, identity) ? source.id : null;
    } }),
    attachments: researchAttachments,
    plugins: researchPlugins,
    mailbox: {
      key: () => gmailConnector.mailboxKey(),
      read: async (messageId, signal) => {
        const read = await connectorGateway.invoke(missionConnectorActor, 'gmail.message.get',
          { messageId, includeBody: true }, undefined, signal);
        if (read.status !== 'completed') return null;
        return (read.result as { message: import('../../features/external-apps/server/connectors/drivers/gmail/gmailReadDriver').GmailMessage | null }).message;
      },
      part: (id, partId, signal, key) => gmailConnector.attachment(id, partId, signal, key),
      revision: message => {
        const connection = gmailConnector.connection();
        if (!connection || !message.bodyText?.trim() || message.labelIds.includes('DRAFT')
          || !message.mailboxKey || message.mailboxKey !== gmailConnector.mailboxKey()) return undefined;
        try { return computeConnectorEvidenceContentRevision(gmailEvidenceItem(connection, message, new Date().toISOString())); }
        catch { return undefined; } // Attach a Memory parent only for exactly reproducible evidence.
      },
    },
    gmailAction: async (input, requestKey, signal) => (await gmailLegacyBridge.executeDirect(missionConnectorActor, input.kind, input, requestKey, signal)).body,
    engines: [createCodexResearchEngine({ accessSwitch: researchEngineAccess.forEngine('codex'), intelPluginSettings: {} }), createOpenCodeResearchEngine({ accessSwitch: researchEngineAccess.forEngine('opencode') })],
    scope: researchScope,
    instructions: workspace => researchPreferences.get(workspace),
    policyBinding: () => JSON.stringify({ scope: researchScope(), mailboxKey: gmailConnector.mailboxKey(), xReadBoundary: xReadBoundary(),
      gmail: connectorGateway.getProviderConnection(missionConnectorActor, 'gmail'),
      x: connectorGateway.getProviderConnection(missionConnectorActor, 'x'),
      gmailGrant: connectorStore.getGrant('agent:default', 'gmail', 'gmail.read'),
      xGrant: connectorStore.getGrant('agent:default', 'x', 'x.read') }),
    invoke: (operationId, input, signal, runId, interactiveMailbox) => {
      // Only the operator-guarded HTTP run can elect mailbox-wide Gmail reads.
      // Automations and agent-key calls stay on the label-constrained agent grant.
      if (interactiveMailbox && ['gmail.search', 'gmail.message.get'].includes(operationId)) {
        return connectorGateway.invoke(missionConnectorActor, operationId, input, undefined, signal);
      }
      const actor = Object.freeze({ researchRun: runId });
      trustedConnectorActors.set(actor, { kind: 'agent', grantScope: 'agent:default', agentLabel: 'External Apps Research', runId });
      return connectorGateway.invoke(actor, operationId, input, undefined, signal);
    },
  });
  // Chat files: a deleted chat's native folder and OpenCode thread go with it (3 Dec 2026); Settings → Data shows the sizes.
  let agentSessions: AgentSessionHost | undefined;
  const chatFiles = new ChatFiles({ liveKeys: () => agentSessions?.liveKeys() ?? [],
    forgetThread: (engine, session, signal) => researchService.engine(engine).forget?.(session, signal) ?? Promise.resolve() });
  const researchConversations = createResearchConversationPersistence(undefined, {
    forget: native => { void chatFiles.forget(native).then(result => { if (result.problems.length) console.warn(`Deleted chat: ${result.problems.join(' ')}`); }, () => console.warn('Deleted chat: its native folder could not be removed.')); },
    transcript: native => chatFiles.transcript(native) });
  const readerAnalysis = new BackgroundReaderAnalysis({ service: researchService, memory: getIntelRuntimeStore(), cache: new ReaderAnalysisStore(), publisherText: (source, signal) => backgroundPublisherText(serverPort, source, signal) });
  researchService.registerBackgroundSourceWork(readerAnalysis);
  readerAnalysis.start();
  registerResearchRoutes(app, { service: researchService, readerAnalysis, plugins: researchPlugins, conversations: researchConversations, preferences: researchPreferences, requireRead: trustOperator(requireSensitiveRead),
    requireMutation: requireGmailMutation, assertOperator: (actor) => { connectorGateway.assertOperator(actor); } });
  // Speech to text on this computer: dictation, Echo, call transcripts, radio, clips and attached recordings (21 Dec 2026).
  registerSpeechRoutes(app, { read: trustOperator(requireSensitiveRead), mutate: requireGmailMutation, assertOperator: actor => { connectorGateway.assertOperator(actor); }, service: speechService(), decoder: soundToolsHere });
  // Codex and OpenCode views in External Apps: the coalesced discovery of research, and a separate surface with its own
  // permission rules (docs/AGENT_VIEWS_DESIGN_2026-11-26.md).
  // Each chat has its own limits, project and change record; the files a person adds come from the same staging.
  agentSessions = new AgentSessionHost({ engines: [researchService.engine('codex'), researchService.engine('opencode')],
    enabled: engine => researchEngineAccess.forEngine(engine).read(), attachments: ids => researchAttachments.resolve(ids),
    status: async (engine, signal) => (await researchService.status(signal, engine)).engines.find(item => item.id === engine) ?? null,
    memory: new NeuralResearchSources(getIntelRuntimeStore()), feed: { search: (query, limit) => feedResearchSources.search(query, limit) }, live: liveSources });
  registerChatStorageRoutes(app, { conversations: researchConversations, files: chatFiles, requireRead: trustOperator(requireSensitiveRead), requireMutation: requireGmailMutation, assertOperator: actor => { connectorGateway.assertOperator(actor); },
    notes: { withdraw: (chat, forever) => researchService.withdrawInvestigationNotes(chat, forever), sync: chat => researchService.syncInvestigationNotes(chat) } });
  registerAgentSessionRoutes(app, { host: agentSessions, requireRead: trustOperator(requireSensitiveRead), requireMutation: requireGmailMutation, assertOperator: actor => { connectorGateway.assertOperator(actor); } });
  // Stop agent turns and write their list down before the shared engines stop.
  const disposeResearch = researchService.dispose.bind(researchService);
  researchService.dispose = async () => { await agentSessions.dispose().catch(() => undefined); await disposeResearch(); };
  // Native model metadata belongs to the host, not to an External Apps mount.
  // Start Codex discovery before any feed/image traffic; it is read-only and
  // coalesces with the first UI request. Do not auto-login or start OpenCode.
  void researchService.status(undefined, 'codex').catch(() => { /* UI exposes bounded discovery/retry errors. */ });
  registerResearchArtifactRuntime(app, trustOperator(requireSensitiveRead));
  const researchAutomations = new ResearchAutomationRuntime({ store: createResearchAutomationStore(),
    binding: request => {
      // Ownership is checked before creation and every child, before the runtime
      // strips grouping metadata. No parent context is supplied to the engine.
      if (!request.conversationId) throw new Error('Choose a saved chat for task ownership.');
      if (!(researchConversations.hasConversation?.(request.conversationId) ?? researchConversations.getConversation(request.conversationId))) throw new Error('Choose a saved chat for task ownership.');
      return researchService.nativeBinding(request);
    },
    run: (request, emit, signal) => researchService.run(request, emit, signal),
    onError: () => console.warn('Research automation did not complete; inspect its durable receipt.'),
  });
  registerResearchAutomationRoutes(app, { runtime: researchAutomations, requireRead: trustOperator(requireSensitiveRead),
    requireMutation: requireGmailMutation, assertOperator: actor => connectorGateway.assertOperator(actor) });
  const requireConnectorRead: RequestHandler = (req, res, next) => {
    const agent = authenticateConnectorAgentRequest(req, connectorStore);
    if (agent) { trustedConnectorActors.set(req, agent); return next(); }
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) return res.status(401).json({ error: 'Invalid connector agent key.' });
    return trustOperator(requireSensitiveRead)(req, res, next);
  };
  const requireConnectorMutation: RequestHandler = (req, res, next) => {
    const agent = authenticateConnectorAgentRequest(req, connectorStore);
    if (agent) { trustedConnectorActors.set(req, agent); return next(); }
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) return res.status(401).json({ error: 'Invalid connector agent key.' });
    return requireGmailMutation(req, res, next);
  };
  registerConnectorRoutes(app, {
    gateway: connectorGateway,
    store: connectorStore,
    requireConnectorRead,
    requireConnectorMutation,
    requireOperatorMutation: requireGmailMutation,
    ...(attestedGmailEvidence ? { attestedGmailEvidence } : {}),
    ...(attestedXEvidence ? { attestedXEvidence } : {}),
    ensureXConnection: xReadConnector.ensureConnection,
  });
  // Connector routes authenticate every operation at their own boundary. Mounting
  // them before deployment auth lets scoped agent keys work without granting
  // those keys access to any other API route.
  app.use(requireDeploymentAuthentication);
  const gmailProposalKey = (req: express.Request) => {
    const bodyKey = req.body?.requestKey;
    const headerKey = req.header('Idempotency-Key');
    const key = bodyKey === undefined ? headerKey : bodyKey;
    if (typeof key !== 'string' || !key.trim() || key.length > 200 || (headerKey && bodyKey && headerKey !== bodyKey)) {
      throw new ConnectorError('missing_request_key', 'A stable requestKey or Idempotency-Key is required for Gmail writes.');
    }
    return key;
  };
  const gmailLegacyBridge = new GmailLegacyBridge(connectorGateway, connectorStore, gmailConnector);
  const { sendGmailApprovalError } = registerGmailAttachmentRoutes(app, { trustOperator, requireSensitiveRead, connectorGateway, assertLegacyGmailReadEnabled, gmailConnector, gmailRouteStatus, gmailScopeErrorMessage });
  // END PRESERVED CONNECTOR AND RESEARCH INTEGRATION
  return { connectorStore, worldViewUsageDb, feedResearchSources, researchService, researchConversations, agentLiveKeys: () => agentSessions?.liveKeys() ?? [], researchAutomations, gmailConnector, gmailLegacyBridge, trustOperator, requireGmailMutation, assertLegacyGmailReadEnabled, invokeXRead, requireXConnection, assertXConnectionCurrent, xReadAccess, xReadTransport, sendGmailApprovalError, gmailProposalKey, missionConnectorActor, connectorGateway };
}
