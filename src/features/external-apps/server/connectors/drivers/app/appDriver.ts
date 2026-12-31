import { z } from 'zod';
import type { ConnectorDriver, ConnectorOperation } from '../../types';
import type { RuntimeSchema } from '../../schema';

/** God's Eye's own features as a connector (news program pass 4): agents with a scoped key reach Unified Memory and
 * alerts through the same gateway as Gmail and X, so every call has a per-key grant, an operator switch per
 * capability, rate limits and an audit row, and every write waits for operator approval.
 *
 * Reads return only records a cloud model may read (the research rule in worldMemoryReadPolicySql: never restricted,
 * never "no model", never private-and-local-only), as titles, descriptions and readable text, never originals or
 * private mail. Every write is a proposal the operator approves before anything exists: an alert rule, decisions on
 * alerts (recorded as an agent's, approved by the operator), a Report Studio draft cited to readable records, or a World
 * Map picture request that World Map takes when it is on screen (only the drawn map can be pictured). Market candles
 * come from Stock Desk's own provider read and cache. A citation check returns verdicts only, never source text.
 * Nothing here runs a model. */
export const APP_CONNECTOR_ID = 'godseye';
export const APP_CONNECTION_SCOPE = 'godseye.local';
export const APP_CAPABILITY_IDS = ['godseye.memory.read', 'godseye.alerts.read', 'godseye.alerts.write', 'godseye.alerts.decide', 'godseye.reports.write', 'godseye.maps.write', 'godseye.market.read', 'godseye.messages.send', 'godseye.citations.read'] as const;
export type AppCapabilityId = typeof APP_CAPABILITY_IDS[number];

export const APP_RECORD_TYPES = { any: null, article: ['news_article'], report: ['report'], map_capture: ['map_capture'], note: ['note'], market: ['market_packet', 'market_workspace_snapshot'] } as const;
export type AppRecordType = keyof typeof APP_RECORD_TYPES;
export type AppRecordView = { objectId: string; revision: number; kind: string; subtype: string | null; title: string; description: string; updatedAt: string };
export type AppAlertMatchView = { ruleName: string; title: string; publisher: string; url: string; publishedAt: string | null; articleId: string; revisionId: string; terms: string[]; matchedAt: string;
  /** Ranked alerts (7 Dec 2026): the tier, the fixed-rule score (a ranking aid, not a probability), its reasons and how many reports carry it. */
  tier: 'interrupt' | 'digest' | 'log'; score: number; why: string[]; sourceCount: number;
  /** Typed decisions (7 Dec 2026): the alert's ID for a decision proposal, its state and its latest decisions (what, who,
   * when; never the operator's notes). */
  alertId: string; state: 'open' | 'handled' | 'dismissed' | 'snoozed'; decisions: Array<{ action: string; actor: 'operator' | 'system' | 'agent'; at: string }> };
/** Decisions an agent may propose on alerts; each takes effect only after the operator approves it. */
export const APP_ALERT_DECISIONS = ['handled', 'dismissed', 'snoozed', 'reopened', 'important', 'not-important'] as const;
export type AppAlertDecision = { alertId: string; action: typeof APP_ALERT_DECISIONS[number]; until?: string; note: string };
export type AppAlertDecisionPreview = { alertId: string; title: string; ruleName: string; tier: string; action: AppAlertDecision['action']; until: string | null; note: string };
/** A citation check for an agent: verdicts only. The retained source text and the place a quote was found stay in the
 * app; an agent learns whether the link answers and whether each quote is in a source it may read. */
export type AppCitationCheck = { url: string; quote: 'exact' | 'not-found' | 'no-source-text' | 'no-quote'; link: 'ok' | 'redirected' | 'broken' | 'blocked' | 'unreachable' | 'not-checked'; status: number | null; finalUrl: string | null };
export type AppCitationChecks = { checkedAt: string; summary: { checked: number; exact: number; notFound: number; broken: number; unverified: number }; checks: AppCitationCheck[] };
export type AppAlertProposal = { name: string; keywords: string[]; topics: string[]; publishers: string[]; match: 'any' | 'all'; instructions: string };
export type AppReportDraft = { title: string; question: string; body: string; sourceIds: string[]; sourceProof?: {witness:string;title:string}[] };
export type AppMapPictureRequest = { lat: number; lng: number; rangeKm: number; label: string; reason: string };
export type AppMapPictureStatus = { requestId: string; label: string; status: 'waiting' | 'taken' | 'declined' | 'expired'; recordId: string | null; requestedAt: string; settledAt: string | null };
/** Candle ranges an agent may ask for: today's 5-minute bars (real-time sources only), daily bars and weekly bars. */
export const APP_CANDLE_RANGES = ['5m', '1M', '6M', '52W', '5Y'] as const;
export type AppCandleRange = typeof APP_CANDLE_RANGES[number];
export type AppCandle = { t: number; o: number; h: number; l: number; c: number; v: number | null };
export type AppCandles = { symbol: string; range: AppCandleRange; source: string; retrievedAt: string | null; candles: AppCandle[]; note: string | null };

/** A channel or chat the operator's own bots may write in (20 Dec 2026). */
export type AppMessagePlace = { app: string; placeId: string; place: string; group: string };
export type AppMessageDraft = { app: string; placeId: string; text: string; destination?: AppMessagePlace & { owner: string } };

export interface AppConnectorDeps {
  /** Already limited to records a cloud model may read. */
  searchRecords(input: { query: string; subtypes: readonly string[] | null; limit: number }): AppRecordView[];
  readRecord(objectId: string,expectedRevision?:number): (AppRecordView & { text: string }) | null;
  alertMatches(limit: number): AppAlertMatchView[];
  /** Runs only after operator approval. */
  createAlert(proposal: AppAlertProposal): { id: string; name: string };
  /** Throws when a source is not readable by an outside agent. Checked again when the approved draft is written. */
  checkReportSources(sourceIds: string[]): Array<{ objectId: string; title: string; witness: string }>;
  /** Runs only after operator approval: a Report Studio report in Unified Memory, cited to its sources. */
  draftReport(draft: AppReportDraft): { reportId: string; title: string };
  /** Runs only after operator approval: World Map takes the picture when it is open. */
  requestMapPicture(request: AppMapPictureRequest): { requestId: string };
  mapPictureRequests(limit: number): AppMapPictureStatus[];
  candles(input: { symbol: string; range: AppCandleRange }, signal?: AbortSignal): Promise<AppCandles>;
  /** Throws when an alert is unknown. Read again when the approved decisions are applied. */
  describeAlertDecisions(decisions: AppAlertDecision[]): AppAlertDecisionPreview[];
  /** Runs only after operator approval: each decision is recorded with the actor "agent" in the alert's history and its
   * Unified Memory record. */
  decideAlerts(decisions: AppAlertDecision[]): { applied: number; missing: number };
  /** Channels and chats of the operator's connected bots; names only, never messages. */
  messagePlaces(limit: number): Promise<AppMessagePlace[]>;
  /** Throws when the place is not known or the bot may not write there. Checked again when the approved message is sent. */
  describeMessage(draft: AppMessageDraft): AppMessagePlace & { owner: string };
  /** Runs only after operator approval. */
  sendMessage(draft: AppMessageDraft): Promise<{ messageId: string }>;
  checkCitations(input: { citations: Array<{ url: string; quotes: string[] }>; links: boolean }, signal?: AbortSignal): Promise<AppCitationChecks>;
}

const text = (max: number) => z.string().max(max);
const recordView = z.object({ objectId: text(200), revision: z.number().int().min(0), kind: text(60), subtype: text(80).nullable(), title: text(400), description: text(4000), updatedAt: text(40) }).strict();
const searchInput = z.object({ query: z.string().trim().min(1).max(300), type: z.enum(Object.keys(APP_RECORD_TYPES) as [AppRecordType, ...AppRecordType[]]).default('any'), limit: z.number().int().min(1).max(20).default(10) }).strict();
const searchOutput = z.object({ records: z.array(recordView).max(20) }).strict();
const recordInput = z.object({ objectId: z.string().trim().min(1).max(200), expectedRevision:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional() }).strict();
const recordOutput = z.object({ record: recordView.extend({ text: text(12_000) }).strict().nullable() }).strict();
const matchesInput = z.object({ limit: z.number().int().min(1).max(50).default(20) }).strict();
const matchView = z.object({ ruleName: text(80), title: text(500), publisher: text(200), url: text(4000), publishedAt: text(40).nullable(), articleId: text(200), revisionId: text(200), terms: z.array(text(120)).max(40), matchedAt: text(40),
  tier: z.enum(['interrupt', 'digest', 'log']), score: z.number().int().min(0).max(100), why: z.array(text(300)).max(3), sourceCount: z.number().int().min(0).max(10_000),
  alertId: text(80), state: z.enum(['open', 'handled', 'dismissed', 'snoozed']), decisions: z.array(z.object({ action: text(40), actor: z.enum(['operator', 'system', 'agent']), at: text(40) }).strict()).max(5) }).strict();
const matchesOutput = z.object({ matches: z.array(matchView).max(50) }).strict();
const term = z.string().trim().min(2).max(80);
const proposalInput = z.object({ name: z.string().trim().min(1).max(80), keywords: z.array(term).max(12).default([]), topics: z.array(z.string().trim().min(2).max(40)).max(12).default([]), publishers: z.array(z.string().trim().min(2).max(120)).max(20).default([]), match: z.enum(['any', 'all']).default('any'), instructions: z.string().trim().max(2000).default('') }).strict()
  .refine(value => value.keywords.length > 0 || value.topics.length > 0, 'An alert needs a keyword or a topic.');
const proposalOutput = z.object({ alertId: text(80), name: text(80) }).strict();
const recordId = z.string().trim().min(1).max(200);
const reportInput = z.object({ title: z.string().trim().min(1).max(200), question: z.string().trim().max(2000).default(''), body: z.string().trim().min(1).max(60_000), sourceIds: z.array(recordId).max(40).default([]) }).strict();
const reportOutput = z.object({ reportId: text(80), title: text(200) }).strict();
const mapInput = z.object({ lat: z.number().min(-85).max(85), lng: z.number().min(-180).max(180), rangeKm: z.number().min(0.2).max(20_000).default(50), label: z.string().trim().min(1).max(120), reason: z.string().trim().max(500).default('') }).strict();
const mapOutput = z.object({ requestId: text(80) }).strict();
const mapStatus = z.object({ requestId: text(80), label: text(120), status: z.enum(['waiting', 'taken', 'declined', 'expired']), recordId: text(200).nullable(), requestedAt: text(40), settledAt: text(40).nullable() }).strict();
const mapRequestsOutput = z.object({ requests: z.array(mapStatus).max(50) }).strict();
const candlesInput = z.object({ symbol: z.string().trim().regex(/^[A-Za-z0-9.^=-]{1,15}$/, 'A ticker symbol of up to 15 letters, digits or . ^ = -.'), range: z.enum(APP_CANDLE_RANGES).default('6M') }).strict();
const candle = z.object({ t: z.number().int(), o: z.number(), h: z.number(), l: z.number(), c: z.number(), v: z.number().nullable() }).strict();
const candlesOutput = z.object({ symbol: text(20), range: z.enum(APP_CANDLE_RANGES), source: text(200), retrievedAt: text(40).nullable(), candles: z.array(candle).max(400), note: text(400).nullable() }).strict();

const decisionItem = z.object({ alertId: z.string().trim().min(1).max(80), action: z.enum(APP_ALERT_DECISIONS), until: z.string().trim().max(40).optional(), note: z.string().trim().max(300).default('') }).strict()
  .refine(value => value.action !== 'snoozed' || Number.isFinite(Date.parse(value.until || '')), 'Snoozing needs an until time.');
const decideInput = z.object({ decisions: z.array(decisionItem).min(1).max(20) }).strict()
  .refine(value => new Set(value.decisions.map(item => item.alertId)).size === value.decisions.length, 'One decision for each alert.');
const decideOutput = z.object({ applied: z.number().int().min(0).max(20), missing: z.number().int().min(0).max(20) }).strict();
const webAddress = z.string().trim().max(4000).refine(value => { try { return ['https:', 'http:'].includes(new URL(value).protocol); } catch { return false; } }, 'A web address (https or http).');
const citationsInput = z.object({ citations: z.array(z.object({ url: webAddress, quotes: z.array(z.string().trim().min(12).max(1200)).max(3).default([]) }).strict()).min(1).max(20), links: z.boolean().default(true) }).strict();
const citationsOutput = z.object({ checkedAt: text(40), summary: z.object({ checked: z.number().int().min(0), exact: z.number().int().min(0), notFound: z.number().int().min(0), broken: z.number().int().min(0), unverified: z.number().int().min(0) }).strict(),
  checks: z.array(z.object({ url: text(4000), quote: z.enum(['exact', 'not-found', 'no-source-text', 'no-quote']), link: z.enum(['ok', 'redirected', 'broken', 'blocked', 'unreachable', 'not-checked']), status: z.number().int().nullable(), finalUrl: text(4000).nullable() }).strict()).max(20) }).strict();
const messagePlace = z.object({ app: text(40), placeId: text(80), place: text(200), group: text(200) }).strict();
const placesOutput = z.object({ places: z.array(messagePlace).max(50) }).strict();
const messageInput = z.object({ app: z.enum(['discord', 'telegram', 'slack']), placeId: z.string().trim().min(1).max(80), text: z.string().trim().min(1).max(2000) }).strict();
const messageOutput = z.object({ messageId: text(200) }).strict();

/** The gateway's schema contract over a zod schema (the gateway passes only the value). */
const runtime = <T,>(schema: z.ZodType<T>): RuntimeSchema<T> => ({ parse: value => schema.parse(value) });

const read = <I, O>(id: string, capabilityId: AppCapabilityId, title: string, input: z.ZodType<I>, output: z.ZodType<O>, run: (value: I) => O): ConnectorOperation<I, O> => ({
  id, connectorId: APP_CONNECTOR_ID, capabilityId, kind: 'read', approval: 'none', title, input: runtime(input), output: runtime(output),
  projectAgentOutput: value => value, agentOutput: runtime(output),
  run(value, context) { context.assertCurrentConnection(); return run(value); },
});

export function createAppConnectorDriver(deps: AppConnectorDeps): ConnectorDriver {
  const capability = (id: AppCapabilityId) => ({ id, connectorId: APP_CONNECTOR_ID, requiredScopes: [APP_CONNECTION_SCOPE] });
  const propose: ConnectorOperation<AppAlertProposal, z.infer<typeof proposalOutput>> = {
    id: 'godseye.alerts.propose', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.alerts.write', kind: 'write', approval: 'operator',
    title: 'Propose an alert rule for operator approval', input: runtime(proposalInput as unknown as z.ZodType<AppAlertProposal>), output: runtime(proposalOutput),
    approvalPreview: value => ({ kind: 'news-alert', name: value.name, keywords: value.keywords, topics: value.topics, publishers: value.publishers, match: value.match, instructions: value.instructions, handOffTo: 'Intel Search' }),
    projectAgentOutput: value => value, agentOutput: runtime(proposalOutput),
    run(value, context) { context.assertCurrentConnection(); const created = deps.createAlert(value); return { alertId: created.id, name: created.name }; },
  };
  const report: ConnectorOperation<AppReportDraft, z.infer<typeof reportOutput>> = {
    id: 'godseye.reports.draft', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.reports.write', kind: 'write', approval: 'operator',
    title: 'Propose a Report Studio draft for operator approval', input: runtime(reportInput as unknown as z.ZodType<AppReportDraft>), output: runtime(reportOutput),
    // reportInput remains strict. The caller cannot supply a proof.
    bindApproval: value=>({...value,sourceProof:deps.checkReportSources(value.sourceIds).map(({witness,title})=>({witness,title}))}),
    // The preview is the whole draft, so the operator approves exactly what is saved, and it names every source as the
    // report will cite it; an unreadable source refuses the proposal at once.
    approvalPreview: value => ({ kind: 'report-draft', title: value.title, question: value.question, body: value.body,
      sources: (value.sourceProof??deps.checkReportSources(value.sourceIds)).map(source => source.title), destination: 'Report Studio, saved to Unified Memory' }),
    projectAgentOutput: value => value, agentOutput: runtime(reportOutput),
    run(value, context) { context.assertCurrentConnection(); return deps.draftReport(value); },
  };
  const picture: ConnectorOperation<AppMapPictureRequest, z.infer<typeof mapOutput>> = {
    id: 'godseye.maps.request', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.maps.write', kind: 'write', approval: 'operator',
    title: 'Request a World Map picture for operator approval', input: runtime(mapInput as unknown as z.ZodType<AppMapPictureRequest>), output: runtime(mapOutput),
    approvalPreview: value => ({ kind: 'map-picture', label: value.label, place: `${value.lat.toFixed(4)}, ${value.lng.toFixed(4)}`, rangeKm: value.rangeKm, reason: value.reason.slice(0, 500),
      next: 'World Map shows the request; the picture is taken when you choose Take picture there.' }),
    projectAgentOutput: value => value, agentOutput: runtime(mapOutput),
    run(value, context) { context.assertCurrentConnection(); return deps.requestMapPicture(value); },
  };
  const candles: ConnectorOperation<z.infer<typeof candlesInput>, AppCandles> = {
    id: 'godseye.market.candles', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.market.read', kind: 'read', approval: 'none',
    title: 'Read price candles from Stock Desk', input: runtime(candlesInput), output: runtime(candlesOutput as unknown as z.ZodType<AppCandles>),
    projectAgentOutput: value => value, agentOutput: runtime(candlesOutput as unknown as z.ZodType<AppCandles>),
    async run(value, context) { context.assertCurrentConnection(); return deps.candles({ symbol: value.symbol.toUpperCase(), range: value.range }, context.signal); },
  };
  const decide: ConnectorOperation<{ decisions: AppAlertDecision[] }, z.infer<typeof decideOutput>> = {
    id: 'godseye.alerts.decide', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.alerts.decide', kind: 'write', approval: 'operator',
    title: 'Propose decisions on alerts for operator approval', input: runtime(decideInput as unknown as z.ZodType<{ decisions: AppAlertDecision[] }>), output: runtime(decideOutput),
    // The preview names each alert as the operator sees it, so the approval is for these alerts and these decisions; an
    // unknown alert refuses the proposal at once.
    approvalPreview: value => ({ kind: 'alert-decisions', decisions: deps.describeAlertDecisions(value.decisions), recordedAs: 'An agent, approved by you, in each alert\'s history and its Unified Memory record' }),
    projectAgentOutput: value => value, agentOutput: runtime(decideOutput),
    run(value, context) { context.assertCurrentConnection(); return deps.decideAlerts(value.decisions); },
  };
  const citations: ConnectorOperation<z.infer<typeof citationsInput>, AppCitationChecks> = {
    id: 'godseye.citations.check', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.citations.read', kind: 'read', approval: 'none',
    title: 'Check citations: does each link answer, and is each quote in a source an agent may read', input: runtime(citationsInput), output: runtime(citationsOutput as unknown as z.ZodType<AppCitationChecks>),
    projectAgentOutput: value => value, agentOutput: runtime(citationsOutput as unknown as z.ZodType<AppCitationChecks>),
    async run(value, context) { context.assertCurrentConnection(); return deps.checkCitations({ citations: value.citations.map(item => ({ url: item.url, quotes: item.quotes })), links: value.links }); },
  };
  const places: ConnectorOperation<z.infer<typeof matchesInput>, { places: AppMessagePlace[] }> = {
    id: 'godseye.messages.places', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.messages.send', kind: 'read', approval: 'none',
    title: 'List the channels and chats a message can be written in', input: runtime(matchesInput), output: runtime(placesOutput),
    projectAgentOutput: value => value, agentOutput: runtime(placesOutput),
    async run(value, context) { context.assertCurrentConnection(); return { places: (await deps.messagePlaces(value.limit)).slice(0, value.limit) }; },
  };
  const message: ConnectorOperation<AppMessageDraft, z.infer<typeof messageOutput>> = {
    id: 'godseye.messages.send', connectorId: APP_CONNECTOR_ID, capabilityId: 'godseye.messages.send', kind: 'write', approval: 'operator',
    title: 'Propose a message for operator approval', input: runtime(messageInput as unknown as z.ZodType<AppMessageDraft>), output: runtime(messageOutput),
    // Only the server can supply this witness. The approval digest covers both the connection and channel names.
    bindApproval: value => ({ ...value, destination: deps.describeMessage(value) }),
    // The preview holds the whole message and names the place as the operator knows it; an unknown place refuses at once.
    approvalPreview: value => { const where = value.destination!; return { kind: 'hub-message', app: where.app, place: where.place, group: where.group, text: value.text }; },
    projectAgentOutput: value => value, agentOutput: runtime(messageOutput),
    async run(value, context) { context.assertCurrentConnection(); return deps.sendMessage(value); },
  };
  return {
    id: APP_CONNECTOR_ID,
    capabilities: APP_CAPABILITY_IDS.map(capability),
    operations: [
      read('godseye.memory.search', 'godseye.memory.read', 'Search Unified Memory records', searchInput, searchOutput,
        value => ({ records: deps.searchRecords({ query: value.query, subtypes: APP_RECORD_TYPES[value.type], limit: value.limit }).slice(0, value.limit) })),
      read('godseye.memory.record', 'godseye.memory.read', 'Read one Unified Memory record', recordInput, recordOutput,
        value => ({ record: deps.readRecord(value.objectId,value.expectedRevision) })),
      read('godseye.alerts.matches', 'godseye.alerts.read', 'Read recent alerts, ranked: tier, score and the reasons', matchesInput, matchesOutput,
        value => ({ matches: deps.alertMatches(value.limit).slice(0, value.limit) })),
      propose,
      decide,
      report,
      picture,
      read('godseye.maps.requests', 'godseye.maps.write', 'Read the state of World Map picture requests', matchesInput, mapRequestsOutput,
        value => ({ requests: deps.mapPictureRequests(value.limit).slice(0, value.limit) })),
      candles,
      citations,
      places,
      message,
    ],
  };
}
