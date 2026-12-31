import { diffStats, splitUnifiedDiff, type AgentEvent, type AgentFileChange, type AgentItem, type AgentItemState, type AgentQuestion, type AgentRunState } from '../../../../shared/agentSessions';

/**
 * Codex app-server (JSON-RPC) -> the shared agent item model. Pure: no process, no I/O, so the server, the unit tests
 * and the browser fixture's mock transport run the same translation.
 * Shapes: `codex app-server generate-ts --experimental` from codex-cli 0.166.0-alpha (v2 ThreadItem, ServerNotification,
 * ServerRequest), captured 27 Nov 2026 with a scratch CODEX_HOME.
 */
type Json = Record<string, unknown>;
const obj = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
/** Tool arguments as readable text ("morning digest", "id: abc · offset: 2"), not raw JSON. */
const brief = (value: unknown, limit = 160): string => {
  // Shown whole (no ellipsis); a very long argument is described by its size instead of being cut.
  const clip = (raw: string) => raw.length > limit * 8 ? `${raw.length.toLocaleString()} characters` : raw;
  if (typeof value === 'string') return clip(value);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value).filter(([, field]) => ['string', 'number', 'boolean'].includes(typeof field));
    if (entries.length) return clip(entries.length === 1 ? String(entries[0][1]) : entries.map(([key, field]) => `${key}: ${field}`).join(' · '));
  }
  try { return clip(JSON.stringify(value) ?? ''); } catch { return ''; }
};

function itemState(status: unknown): AgentItemState {
  return status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : status === 'declined' ? 'declined' : 'running';
}
function turnState(status: unknown): AgentRunState {
  return status === 'completed' ? 'completed' : status === 'interrupted' ? 'interrupted' : status === 'failed' ? 'failed' : 'running';
}
/** Codex sends the whole text of a new or a deleted file, and a unified diff only for an update. */
const wholeFile = (content: string, sign: '+' | '-') => {
  const lines = content.replace(/\n$/, '').split('\n');
  return content ? `@@ ${sign === '+' ? `-0,0 +1,${lines.length}` : `-1,${lines.length} +0,0`} @@\n${lines.map(line => sign + line).join('\n')}` : '';
};
export function codexFileChanges(changes: unknown): AgentFileChange[] {
  return list(changes).map(obj).filter(change => text(change.path)).map(change => {
    const kind = obj(change.kind), raw = text(change.diff);
    const diff = (kind.type === 'add' || kind.type === 'delete') && !/^@@ -\d/m.test(raw) && !/^(?:diff --git|--- )/.test(raw) ? wholeFile(raw, kind.type === 'add' ? '+' : '-') : raw;
    return { path: text(change.path), change: kind.type === 'add' ? 'add' : kind.type === 'delete' ? 'delete' : 'update',
      ...(text(kind.move_path) ? { movedTo: text(kind.move_path) } : {}), diff, ...diffStats(diff) };
  });
}

/** A command that only looked: Codex sorts its own commands into files read, searches and folder lists. */
function looks(actions: unknown): { looks?: Array<{ what: 'read' | 'search' | 'list'; name: string }> } {
  const known = list(actions).map(obj);
  if (!known.length || known.some(action => !['read', 'search', 'listFiles'].includes(text(action.type)))) return {};
  return { looks: known.slice(0, 40).map(action => ({ what: action.type === 'read' ? 'read' as const : action.type === 'search' ? 'search' as const : 'list' as const, name: text(action.name) || text(action.query) || text(action.path) })) };
}
/** One native ThreadItem. Kinds without a reader-facing meaning (hook prompts, raw function outputs) return null. */
export function codexThreadItem(raw: unknown, turnId?: string): AgentItem | null {
  const item = obj(raw), id = text(item.id);
  if (!id) return null;
  const base = { id, ...(turnId ? { turnId } : {}) };
  switch (item.type) {
    case 'userMessage': {
      const parts = list(item.content).map(obj).map(part => part.type === 'text' ? text(part.text) : part.type === 'image' || part.type === 'localImage' ? '[image]' : part.type === 'mention' ? `@${text(part.name)}` : '').filter(Boolean);
      return { ...base, kind: 'user', text: parts.join('\n') };
    }
    case 'agentMessage': return { ...base, kind: 'assistant', text: text(item.text), state: 'completed', ...(item.phase === 'final_answer' ? { phase: 'final' as const } : item.phase === 'commentary' ? { phase: 'commentary' as const } : {}) };
    case 'reasoning': return { ...base, kind: 'reasoning', text: (list(item.summary).map(text).filter(Boolean).join('\n\n') || list(item.content).map(text).join('\n\n')), state: 'completed' };
    case 'plan': return { ...base, kind: 'plan', text: text(item.text), steps: [], state: 'completed' };
    case 'commandExecution': return { ...base, kind: 'command', command: text(item.command), ...(text(item.cwd) ? { cwd: text(item.cwd) } : {}), output: text(item.aggregatedOutput), ...looks(item.commandActions),
      exitCode: typeof item.exitCode === 'number' ? item.exitCode : null, durationMs: typeof item.durationMs === 'number' ? item.durationMs : null, state: itemState(item.status) };
    case 'fileChange': return { ...base, kind: 'fileChange', files: codexFileChanges(item.changes), state: itemState(item.status) };
    case 'mcpToolCall': return { ...base, kind: 'tool', name: `${text(item.server)}.${text(item.tool)}`, summary: brief(item.arguments), state: itemState(item.status), ...(obj(item.error).message ? { detail: text(obj(item.error).message) } : {}) };
    case 'dynamicToolCall': return { ...base, kind: 'tool', name: text(item.tool), summary: brief(item.arguments), state: item.status === 'completed' && item.success === false ? 'failed' : itemState(item.status) };
    case 'webSearch': return { ...base, kind: 'tool', name: 'web_search', summary: text(item.query) || brief(item.action), state: 'completed' };
    case 'collabAgentToolCall': return { ...base, kind: 'tool', name: `agent.${text(item.tool)}`, summary: brief(item.prompt || ''), state: item.status === 'completed' ? 'completed' : item.status === 'failed' ? 'failed' : 'running' };
    case 'contextCompaction': return { ...base, kind: 'notice', tone: 'info', text: 'Context compacted.' };
    default: return null;
  }
}

/** Server notifications. Unknown and informational methods return no event. */
export function codexNotification(method: string, rawParams: unknown): AgentEvent[] {
  const params = obj(rawParams), turnId = text(params.turnId);
  switch (method) {
    case 'turn/started': return [{ type: 'turn', turnId: text(obj(params.turn).id), state: 'running' }];
    case 'turn/completed': {
      const turn = obj(params.turn), error = text(obj(turn.error).message);
      return [{ type: 'turn', turnId: text(turn.id), state: turnState(turn.status), ...(error ? { error } : {}) }];
    }
    case 'item/started': case 'item/completed': {
      const item = codexThreadItem(params.item, turnId);
      // A started message has no text yet; its deltas create it. Only a completed one replaces the streamed copy.
      if (!item || method === 'item/started' && (item.kind === 'assistant' || item.kind === 'reasoning' || item.kind === 'plan')) return [];
      return [{ type: 'item', item: method === 'item/started' && 'state' in item && item.state === 'completed' ? { ...item, state: 'running' } as AgentItem : item }];
    }
    case 'item/agentMessage/delta': return [{ type: 'delta', id: text(params.itemId), kind: 'assistant', text: text(params.delta), turnId }];
    case 'item/reasoning/summaryTextDelta': case 'item/reasoning/textDelta': return [{ type: 'delta', id: text(params.itemId), kind: 'reasoning', text: text(params.delta), turnId }];
    case 'item/plan/delta': return [{ type: 'delta', id: text(params.itemId), kind: 'plan', text: text(params.delta), turnId }];
    case 'item/commandExecution/outputDelta': return [{ type: 'delta', id: text(params.itemId), kind: 'command', text: text(params.delta), turnId }];
    case 'turn/plan/updated': return [{ type: 'item', item: { id: `plan:${turnId}`, turnId, kind: 'plan', text: '', ...(text(params.explanation) ? { explanation: text(params.explanation) } : {}),
      steps: list(params.plan).map(obj).map(step => ({ step: text(step.step), status: step.status === 'completed' ? 'completed' as const : step.status === 'inProgress' ? 'inProgress' as const : 'pending' as const })), state: 'running' } }];
    case 'turn/diff/updated': return [{ type: 'item', item: { id: `diff:${turnId}`, turnId, kind: 'fileChange', files: splitUnifiedDiff(text(params.diff)), state: 'running' } }];
    case 'thread/compacted': return [{ type: 'item', item: { id: `compacted:${turnId || Date.now()}`, kind: 'notice', tone: 'info', text: 'Context compacted.' } }];
    case 'error': {
      if (params.willRetry === true) return [];
      return [{ type: 'item', item: { id: `error:${turnId}`, turnId, kind: 'notice', tone: 'error', text: text(obj(params.error).message) || 'Codex reported an error.' } }];
    }
    default: return [];
  }
}

/** Requests that wait for the operator. The reply id is the JSON-RPC id, as text. */
export function codexServerRequest(method: string, id: unknown, rawParams: unknown): AgentItem | null {
  const params = obj(rawParams), replyId = String(id), itemId = text(params.itemId), turnId = text(params.turnId);
  const base = { id: `request:${replyId}`, ...(turnId ? { turnId } : {}), replyId, state: 'pending' as const };
  const reason = text(params.reason);
  if (method === 'item/commandExecution/requestApproval') return { ...base, kind: 'approval', request: 'command', title: 'Run a command', detail: text(params.command) || itemId, ...(text(params.cwd) ? { reason: [reason, `in ${text(params.cwd)}`].filter(Boolean).join(' ') } : reason ? { reason } : {}) };
  if (method === 'item/fileChange/requestApproval') return { ...base, kind: 'approval', request: 'fileChange', title: 'Apply file changes', detail: text(params.grantRoot) ? `Write under ${text(params.grantRoot)}` : '', ...(reason ? { reason } : {}) };
  if (method === 'item/permissions/requestApproval') return { ...base, kind: 'approval', request: 'permission', title: 'Grant a permission', detail: brief(params.permissions ?? params, 400), ...(reason ? { reason } : {}) };
  if (method === 'item/tool/requestUserInput') {
    const questions: AgentQuestion[] = list(params.questions).map(obj).map(question => ({ id: text(question.id), header: text(question.header), question: text(question.question),
      options: list(question.options).map(obj).map(option => ({ label: text(option.label), description: text(option.description) })), ...(question.isOther ? { custom: true } : {}), ...(question.isSecret ? { secret: true } : {}) }));
    return { ...base, kind: 'question', questions };
  }
  return null;
}

/** JSON-RPC results for the requests above. "Always allow" (acceptForSession) is not offered in the first release. */
export const codexApprovalResult = (decision: 'approve' | 'decline') => ({ decision: decision === 'approve' ? 'accept' : 'decline' });
export const codexQuestionResult = (answers: Record<string, string[]>) => ({ answers: Object.fromEntries(Object.entries(answers).map(([id, values]) => [id, { answers: values }])) });

/** A `thread/turns/list` page (oldest first) as items, for reopening a thread from the engine's own storage. */
export function codexTurnsToItems(turns: unknown): AgentItem[] {
  return list(turns).map(obj).flatMap(turn => list(turn.items).map(item => codexThreadItem(item, text(turn.id))).filter((item): item is AgentItem => item !== null));
}
