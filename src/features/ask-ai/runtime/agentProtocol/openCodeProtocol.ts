import { diffStats, type AgentEvent, type AgentFileChange, type AgentItem, type AgentItemState, type AgentPlanStep, type AgentQuestion } from '../../../../shared/agentSessions';

/**
 * `opencode serve` (HTTP + `/event` stream) -> the shared agent item model. Pure, like codexProtocol.ts.
 * Shapes: the OpenAPI document served by opencode 1.18.30 (`GET /doc`, scratch HOME), captured 27 Nov 2026:
 * Event union, Part union (text, reasoning, tool, patch, ...), PermissionRequest, QuestionRequest, Todo, SnapshotFileDiff.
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

/** Per-session decoding context: message roles and part kinds, needed because deltas carry only ids. */
export interface OpenCodeStreamContext { sessionId: string; roles: Map<string, 'user' | 'assistant'>; parts: Map<string, 'assistant' | 'reasoning' | 'user'> }
export const openCodeStreamContext = (sessionId: string): OpenCodeStreamContext => ({ sessionId, roles: new Map(), parts: new Map() });

const SHELL_TOOLS = new Set(['bash', 'shell']);
function toolState(status: unknown): AgentItemState {
  return status === 'completed' ? 'completed' : status === 'error' ? 'failed' : 'running';
}
function snapshotFiles(diffs: unknown): AgentFileChange[] {
  return list(diffs).map(obj).filter(diff => text(diff.file) || text(diff.path)).map(diff => {
    const patch = text(diff.patch), counted = diffStats(patch);
    return { path: text(diff.file) || text(diff.path), change: diff.status === 'added' ? 'add' : diff.status === 'deleted' ? 'delete' : 'update', diff: patch,
      additions: typeof diff.additions === 'number' ? diff.additions : counted.additions, deletions: typeof diff.deletions === 'number' ? diff.deletions : counted.deletions };
  });
}

/** One message part. Step markers, snapshots and agent switches carry no reader-facing content. */
export function openCodePart(raw: unknown, role: 'user' | 'assistant' = 'assistant'): AgentItem | null {
  const part = obj(raw), id = text(part.id);
  if (!id) return null;
  const done = Boolean(obj(part.time).end);
  switch (part.type) {
    case 'text':
      if (part.synthetic === true || part.ignored === true) return null;
      return role === 'user' ? { id, kind: 'user', text: text(part.text) } : { id, kind: 'assistant', text: text(part.text), state: done ? 'completed' : 'running' };
    case 'reasoning': return { id, kind: 'reasoning', text: text(part.text), state: done ? 'completed' : 'running' };
    case 'tool': {
      const state = obj(part.state), input = obj(state.input), tool = text(part.tool);
      if (SHELL_TOOLS.has(tool)) return { id, kind: 'command', command: text(input.command) || text(state.title), output: text(state.output) || text(obj(state.metadata).output),
        exitCode: typeof obj(state.metadata).exit === 'number' ? obj(state.metadata).exit as number : null, state: toolState(state.status) };
      return { id, kind: 'tool', name: tool, summary: text(state.title) || brief(input), state: toolState(state.status), ...(state.status === 'error' ? { detail: text(state.error) } : {}) };
    }
    case 'patch': return { id, kind: 'tool', name: 'patch', summary: `Changed ${list(part.files).length} file${list(part.files).length === 1 ? '' : 's'}: ${list(part.files).map(text).slice(0, 4).join(', ')}`, state: 'completed' };
    case 'subtask': return { id, kind: 'tool', name: `agent.${text(part.agent) || 'subtask'}`, summary: text(part.description) || brief(part.prompt), state: 'running' };
    case 'compaction': return { id, kind: 'notice', tone: 'info', text: 'Context compacted.' };
    case 'retry': return { id, kind: 'notice', tone: 'info', text: `Retrying (attempt ${typeof part.attempt === 'number' ? part.attempt : '?'})` };
    default: return null;
  }
}

function questions(raw: unknown): AgentQuestion[] {
  return list(raw).map(obj).map((question, index) => ({ id: String(index), header: text(question.header), question: text(question.question),
    options: list(question.options).map(obj).map(option => ({ label: text(option.label), description: text(option.description) })),
    ...(question.multiple ? { multiple: true } : {}), ...(question.custom ? { custom: true } : {}) }));
}
function todoSteps(todos: unknown): AgentPlanStep[] {
  return list(todos).map(obj).map(todo => ({ step: text(todo.content), status: todo.status === 'completed' ? 'completed' as const : todo.status === 'in_progress' ? 'inProgress' as const : 'pending' as const }));
}

/** One `/event` record. Events for other sessions return nothing (one `opencode serve` can hold several). */
export function openCodeEvent(raw: unknown, context: OpenCodeStreamContext): AgentEvent[] {
  const event = obj(raw), props = obj(event.properties), type = text(event.type);
  const sessionId = text(props.sessionID) || text(obj(props.part).sessionID) || text(obj(props.info).sessionID);
  if (sessionId !== context.sessionId) return [];
  switch (type) {
    case 'message.updated': {
      const info = obj(props.info), messageId = text(info.id);
      if (info.role === 'user' || info.role === 'assistant') context.roles.set(messageId, info.role);
      const error = obj(info.error);
      if (info.role === 'assistant' && error.name) return [{ type: 'item', item: { id: `error:${messageId}`, kind: 'notice', tone: 'error', text: text(obj(error.data).message) || text(error.name) } }];
      return [];
    }
    case 'message.part.updated': {
      const part = obj(props.part), role = context.roles.get(text(part.messageID)) ?? 'assistant';
      const item = openCodePart(part, role);
      if (!item) return [];
      if (item.kind === 'assistant' || item.kind === 'reasoning' || item.kind === 'user') context.parts.set(item.id, item.kind);
      return [{ type: 'item', item }];
    }
    case 'message.part.delta': {
      if (props.field !== 'text') return [];
      const kind = context.parts.get(text(props.partID)) ?? (context.roles.get(text(props.messageID)) === 'user' ? 'user' : 'assistant');
      return kind === 'user' ? [] : [{ type: 'delta', id: text(props.partID), kind, text: text(props.delta) }];
    }
    case 'permission.asked': {
      const id = text(props.id);
      return [{ type: 'item', item: { id: `request:${id}`, kind: 'approval', request: 'permission', replyId: id, state: 'pending', title: `Allow ${text(props.permission) || 'an action'}`,
        detail: list(props.patterns).map(text).join('\n') || brief(props.metadata, 400) } }];
    }
    case 'permission.replied': {
      const id = text(props.requestID);
      return [{ type: 'item', item: { id: `request:${id}`, kind: 'approval', request: 'permission', replyId: id, state: props.reply === 'reject' ? 'declined' : 'approved', title: 'Permission', detail: '' } }];
    }
    case 'question.asked': {
      const id = text(props.id);
      return [{ type: 'item', item: { id: `request:${id}`, kind: 'question', replyId: id, state: 'pending', questions: questions(props.questions) } }];
    }
    case 'todo.updated': return [{ type: 'item', item: { id: `todos:${sessionId}`, kind: 'plan', text: '', steps: todoSteps(props.todos), state: 'running' } }];
    case 'session.diff': return [{ type: 'item', item: { id: `diff:${sessionId}`, kind: 'fileChange', files: snapshotFiles(props.diff), state: 'completed' } }];
    case 'session.status': {
      const status = obj(props.status);
      return status.type === 'busy' ? [{ type: 'turn', turnId: sessionId, state: 'running' }] : status.type === 'idle' ? [{ type: 'turn', turnId: sessionId, state: 'completed' }] : [];
    }
    case 'session.idle': return [{ type: 'turn', turnId: sessionId, state: 'completed' }];
    case 'session.error': {
      const error = obj(props.error), aborted = error.name === 'MessageAbortedError';
      return [{ type: 'turn', turnId: sessionId, state: aborted ? 'interrupted' : 'failed', ...(aborted ? {} : { error: text(obj(error.data).message) || text(error.name) || 'OpenCode reported an error.' }) }];
    }
    default: return [];
  }
}

/** Reply bodies. `always` is not offered in the first release. */
export const openCodePermissionReply = (decision: 'approve' | 'decline') => ({ reply: decision === 'approve' ? 'once' : 'reject' });
export const openCodeQuestionReply = (item: Extract<AgentItem, { kind: 'question' }>, answers: Record<string, string[]>) => ({ answers: item.questions.map(question => answers[question.id] ?? []) });

/** A `GET /session/{id}/message` page ({ info, parts }[]) as items, oldest first. */
export function openCodeMessagesToItems(messages: unknown): AgentItem[] {
  return list(messages).map(obj).flatMap(message => {
    const role = obj(message.info).role === 'user' ? 'user' as const : 'assistant' as const;
    return list(message.parts).map(part => openCodePart(part, role)).filter((item): item is AgentItem => item !== null)
      .map(item => item.kind === 'assistant' || item.kind === 'reasoning' ? { ...item, state: 'completed' as const } : item);
  });
}
