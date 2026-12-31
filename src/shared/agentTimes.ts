import type { ResearchAgentActivity } from './externalResearch';

const ENDED = new Set<ResearchAgentActivity['state']>(['completed', 'failed', 'cancelled']);
/** The moments an expert began and ended, as the app heard them. The engines report states, not times. */
export function timedAgent(next: ResearchAgentActivity, before: ResearchAgentActivity | undefined, at: string): ResearchAgentActivity {
  const startedAt = before?.startedAt || (next.state === 'queued' ? undefined : at);
  return { ...next, ...(startedAt ? { startedAt } : {}), ...(ENDED.has(next.state) ? { endedAt: before?.endedAt || at } : {}) };
}

export type AgentClockRow = { agent: ResearchAgentActivity; /** Shares of the whole clock, 0 to 1. */ from: number; width: number; ms: number };
/** Every expert on one clock, from the first start to the last end (or now, while one works). Null when no times are known,
 * as in chats from before 23 Dec 2026: nothing is guessed. */
export function agentClock(agents: ResearchAgentActivity[], now: number): { start: number; total: number; rows: AgentClockRow[] } | null {
  const known = agents.filter((agent) => agent.startedAt && (agent.endedAt || agent.state === 'running'));
  if (!known.length) return null;
  const begin = (agent: ResearchAgentActivity) => Date.parse(agent.startedAt!), finish = (agent: ResearchAgentActivity) => Math.max(begin(agent), agent.endedAt ? Date.parse(agent.endedAt) : now);
  const start = Math.min(...known.map(begin)), total = Math.max(1000, Math.max(...known.map(finish)) - start);
  return { start, total, rows: known.map((agent) => ({ agent, from: (begin(agent) - start) / total, width: (finish(agent) - begin(agent)) / total, ms: finish(agent) - begin(agent) })) };
}
