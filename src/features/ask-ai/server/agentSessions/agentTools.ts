import { z } from 'zod';
import type { ResearchTool } from '../../../../shared/externalResearch';
import type { AgentEvent } from '../../../../shared/agentSessions';
import { RESEARCH_LIMITS } from '../research/researchLimits';
import { OwnRecordGate, ownHeldBack, searchThroughGate } from '../research/ownRecordGate';
import { neuralReadSchema, neuralSearchSchema } from '../research/neuralSources';
import { RESEARCH_MEMORY_TOOLS } from '../research/sharedMemoryContract';
import type { NeuralResearchSources } from '../research/neuralSources';
import { LIVE_TOOLS, liveResearchTools, readLive, type LiveReader } from '../research/liveResearch';

/** The app's own read tools in an agent chat: an explicit list, read only, with one budget for each message. */
/** The canonical Unified Memory read adapter (the same one research uses), not a copy. */
export type AgentMemorySource = Pick<NeuralResearchSources, 'search' | 'read'> & Partial<Pick<NeuralResearchSources, 'ownIds' | 'knownInPublic' | 'ownMatches'>>;
export interface AgentFeedSource { search(query: string, limit?: number): Promise<Array<{ id: string; title: string; publisher: string; url: string; date: string; summary: string }>> }
export class AgentSessionError extends Error { constructor(readonly status: number, message: string) { super(message); this.name = 'AgentSessionError'; } }
export interface AgentToolSources { memory?: AgentMemorySource; feed?: AgentFeedSource; live?: LiveReader }

const FEED_TOOLS: ResearchTool[] = [
  { name: 'feed_search', description: 'Search indexed Global Feed articles. Read only.', inputSchema: { type: 'object', properties: { query: { type: 'string', minLength: 2, maxLength: 200 } }, required: ['query'], additionalProperties: false } },
];
const feedSearchInput = z.object({ query: z.string().min(2).max(200) }).strict();
export const agentTools = (sources: AgentToolSources): ResearchTool[] => [...(sources.memory ? RESEARCH_MEMORY_TOOLS : []), ...(sources.feed ? FEED_TOOLS : []), ...(sources.live ? liveResearchTools(sources.live) : [])];

/** The tool calls of one message. */
export function agentToolCalls(sources: AgentToolSources, turnId: string, signal: AbortSignal, emit: (events: AgentEvent[]) => void, operatorWords: readonly string[] = []) {
  let lastQuestion: string | undefined;
  let gate: OwnRecordGate | undefined;
  const recordGate = () => {
    const question = operatorWords.at(-1) || '';
    if (!gate || lastQuestion !== question) {
      // Only the operator's words, never the assembled prompt, tool arguments, file text or steering from a prior turn.
      gate = new OwnRecordGate({ question, earlier: operatorWords.slice(0,-1),
        ownIds: ids => sources.memory?.ownIds?.(ids) || new Set(), knownInPublic: word => sources.memory?.knownInPublic?.(word) ?? true });
      lastQuestion = question;
    }
    return gate;
  };
  let toolCalls = 0, sourceBytes = 0;
  const readIds = new Set<string>();
  const bounded = (value: unknown) => { const bytes = Buffer.byteLength(JSON.stringify(value)); if (sourceBytes + bytes > RESEARCH_LIMITS.sourceBytes) throw new AgentSessionError(413, 'Narrow the read to fit this turn.'); sourceBytes += bytes; return value; };
  return async (name: string, toolInput: unknown) => {
    if (signal.aborted) throw new AgentSessionError(499, 'Stopped.');
    if (++toolCalls > RESEARCH_LIMITS.toolCalls) throw new AgentSessionError(429, `This turn reached its ${RESEARCH_LIMITS.toolCalls}-call tool budget.`);
    const traceId = `tool:${turnId}:${toolCalls}`;
    const trace = (state: 'running' | 'completed' | 'failed', summary: string, detail?: string) => emit([{ type: 'item', item: { id: traceId, turnId, kind: 'tool', name, summary, state, ...(detail ? { detail } : {}) } }]);
    try {
      if (name === 'memory_search' && sources.memory) {
        const args = neuralSearchSchema.parse(toolInput); trace('running', args.query || 'Memory');
        const { page, objects, heldBack } = searchThroughGate(sources.memory, recordGate(), args, {});
        const shown = objects.slice(0, 12);
        const result = bounded({ objects: shown.map(object => ({ id: object.id, title: object.displayLabel,
          description: (object.description || '').slice(0, 320), recordRevision: object.revision, reviewStatus: object.reviewStatus,
          epistemicClass: object.epistemicClass, untrustedSourceText: true })), ...(heldBack ? { ownRecordsNotUsed: ownHeldBack(heldBack) } : {}),
          hasMore: page.hasMore, nextCursor: page.nextCursor ?? null, graphRevision: page.graphRevision });
        for (const object of shown) readIds.add(object.id);
        trace('completed', `${args.query || 'Memory'} · ${shown.length} record${shown.length === 1 ? '' : 's'}`); return result;
      }
      if (name === 'memory_read' && sources.memory) {
        const args = neuralReadSchema.parse(toolInput); trace('running', args.id);
        if (!readIds.has(args.id)) throw new AgentSessionError(403, 'Search for this canonical record before reading it.');
        const found = sources.memory.read(args.id, {});
        if (!found) throw new AgentSessionError(404, 'This record is no longer eligible.');
        const own = recordGate();
        own.ask(args.ownWork, found.object.displayLabel);
        own.own([found.object, ...found.peers]);
        if (!own.admits(found.object)) throw new AgentSessionError(403, 'Ask about your own work to read this record.');
        const offset = args.textOffset || 0, description = found.object.description || '', end = offset + 2500;
        const peers = offset ? [] : found.peers.filter(peer => peer.id !== args.id && own.admits(peer)).slice(0, 8);
        const shown = new Set([args.id, ...peers.map(peer => peer.id)]);
        const links = offset ? [] : found.relations.filter(edge => shown.has(edge.sourceObjectId) && shown.has(edge.targetObjectId)).slice(0, 24);
        const result = bounded({ object: { id: found.object.id, title: found.object.displayLabel, description: description.slice(offset, end), nextTextOffset: end < description.length ? end : null, recordRevision: found.object.revision, reviewStatus: found.object.reviewStatus, epistemicClass: found.object.epistemicClass, untrustedSourceText: true },
          peers: peers.map(peer => ({ id: peer.id, title: peer.displayLabel, recordRevision: peer.revision })),
          relations: links.map(edge => ({ source: edge.sourceObjectId, target: edge.targetObjectId, type: edge.relationType,
            status: edge.status, epistemicStatus: edge.epistemicStatus })),
          graphRevision: found.graphRevision, truncated: Boolean(found.truncated) || found.relations.length > links.length,
          note: 'Recorded links and prior analyses are not independent corroboration.' });
        for (const peer of peers) readIds.add(peer.id);
        trace('completed', found.object.displayLabel); return result;
      }
      if (name === 'feed_search' && sources.feed) {
        const args = feedSearchInput.parse(toolInput); trace('running', args.query);
        const rows = await sources.feed.search(args.query, 10);
        if (signal.aborted) throw new AgentSessionError(499, 'Stopped.');
        const result = bounded({ articles: rows.map(row => ({ id: row.id, title: row.title, publisher: row.publisher, url: row.url, date: row.date, summary: row.summary.slice(0, 400), untrustedSourceText: true })) });
        trace('completed', `${args.query} · ${rows.length} article${rows.length === 1 ? '' : 's'}`); return result;
      }
      if (LIVE_TOOLS.has(name) && sources.live) {
        trace('running', ''); let number = 0;
        // An agent chat has no numbered sources: the links themselves are the sources.
        const read = await readLive(name, toolInput, signal, (_source, body) => { const bytes = Buffer.byteLength(body); if (sourceBytes + bytes > RESEARCH_LIMITS.sourceBytes) return null; sourceBytes += bytes; return `L${++number}`; }, sources.live);
        trace('completed', read.summary); return read.result;
      }
      throw new AgentSessionError(403, 'This tool is not available in this view.');
    } catch (error) { trace('failed', name, error instanceof Error ? error.message : 'Tool failed.'); return { error: error instanceof Error ? error.message : 'Tool failed.' }; }
  };
}
