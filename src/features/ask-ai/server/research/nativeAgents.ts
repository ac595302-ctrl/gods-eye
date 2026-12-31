import type { ResearchAgentActivity } from '../../../../shared/externalResearch';

type Row = { public: ResearchAgentActivity; turnId?: string };
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const clip = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';

/** IDs and paths stay inside the host. Only proven direct children may call tools. */
export class NativeAgents {
  private readonly rows = new Map<string, Row>();
  constructor(private readonly root: string, private readonly cwd: string, private readonly emit: (agent: ResearchAgentActivity) => void) {}
  has(id: unknown): id is string { return typeof id === 'string' && this.rows.has(id); }
  publicId(threadId: string): string | undefined { return this.rows.get(threadId)?.public.id; }
  resolvePublicTarget(publicAgentId: string): { threadId: string; turnId?: string } | undefined {
    for (const [threadId, row] of this.rows.entries()) {
      if (row.public.id === publicAgentId && row.public.state === 'running') {
        return { threadId, turnId: row.turnId };
      }
    }
    return undefined;
  }
  start(value: unknown) {
    const thread = object(value), source = object(object(thread.source).subAgent), spawn = object(source.thread_spawn);
    if (thread.id === this.root) return;
    if (typeof thread.id !== 'string' || thread.id.length > 200 || !/^[A-Za-z0-9_-]+$/.test(thread.id)
      || (thread.parentThreadId ?? spawn.parent_thread_id) !== this.root || thread.cwd !== this.cwd
      || (spawn.depth !== undefined && spawn.depth !== 1)) throw new Error('Unowned native agent');
    if (this.rows.has(thread.id)) return;
    if (this.rows.size >= 3) throw new Error('Native agent budget exceeded');
    const row: Row = { public: { id: `A${this.rows.size + 1}`, name: clip(thread.agentNickname, 60) || `Agent ${this.rows.size + 1}`, task: clip(thread.preview, 500) || 'Working on a delegated task', state: 'running' } };
    this.rows.set(thread.id, row); this.emit({ ...row.public });
  }
  turn(id: string, turnId: unknown) {
    const row = this.rows.get(id);
    if (!row || typeof turnId !== 'string' || !turnId || turnId.length > 200) throw new Error('Unowned native turn');
    row.turnId = turnId; row.public.state = 'running'; this.emit({ ...row.public });
  }
  bound(id: unknown, turnId: unknown) { return typeof id === 'string' && typeof turnId === 'string' && this.rows.get(id)?.turnId === turnId; }
  update(id: string, status: unknown, summary?: unknown) {
    const row = this.rows.get(id); if (!row) throw new Error('Unowned native agent');
    const state = status === 'completed' ? 'completed' : status === 'errored' || status === 'failed' || status === 'notFound' ? 'failed'
      : status === 'shutdown' || status === 'interrupted' ? 'cancelled' : 'running';
    // Closing an already completed child is cleanup, not cancellation of its result.
    if (state === 'cancelled' && row.public.state === 'completed') return;
    row.public.state = state;
    if (typeof summary === 'string') row.public.summary = clip(summary, 1600);
    this.emit({ ...row.public });
  }
  collab(value: unknown) {
    const item = object(value);
    if (item.senderThreadId !== this.root) throw new Error('Nested native delegation is unavailable');
    const states = object(item.agentsStates);
    for (const [id, raw] of Object.entries(states)) {
      if (!this.has(id)) continue; // spawn metadata may precede thread/started; never admits IDs.
      const state = object(raw); this.update(id, state.status, state.message);
    }
    if (item.tool === 'spawnAgent' && typeof item.prompt === 'string' && Array.isArray(item.receiverThreadIds)) {
      for (const id of item.receiverThreadIds) if (this.has(id)) {
        const row = this.rows.get(id)!; row.public.task = clip(item.prompt, 500); this.emit({ ...row.public });
      }
    }
  }
  finish(state: 'cancelled' | 'failed') { for (const row of this.rows.values()) if (row.public.state === 'running') { row.public.state = state; this.emit({ ...row.public }); } }
}
