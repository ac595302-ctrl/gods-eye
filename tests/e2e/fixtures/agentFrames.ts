// SYNTHETIC protocol frames. Shapes follow the schemas generated from the installed engines on 27 Nov 2026
// (codex-cli `app-server generate-ts --experimental`; opencode 1.18.30 `GET /doc`). They are written from those schemas,
// not recorded from a live model turn: qualification makes no model call. Text, paths and ids are invented.

export type CodexFrame = { method: string; params: Record<string, unknown>; id?: number };
const thread = 'thr_fixture', turn = 'turn_fixture_1';
const diff = [
  'diff --git a/src/features/automation/runtime/feedDigest.ts b/src/features/automation/runtime/feedDigest.ts',
  'index 1111111..2222222 100644', '--- a/src/features/automation/runtime/feedDigest.ts', '+++ b/src/features/automation/runtime/feedDigest.ts',
  '@@ -1,4 +1,6 @@', ' export const DIGEST_HOUR = 7;', '-export const DIGEST_LIMIT = 20;', '+export const DIGEST_LIMIT = 40;', '+/** Morning digest keeps the 40 most-read stories. */', '+export const DIGEST_ORDER = "read";', ' export {};',
  'diff --git a/docs/automations/digest.md b/docs/automations/digest.md', 'new file mode 100644', 'index 0000000..3333333', '--- /dev/null', '+++ b/docs/automations/digest.md',
  '@@ -0,0 +1,2 @@', '+# Morning digest', '+Runs at 07:00 local time.', '',
].join('\n');

export const codexTurnFrames = (question = 'Draft a morning feed digest automation.', index = 1): CodexFrame[] => {
  const t = index === 1 ? turn : `turn_fixture_${index}`, p = `${index}`;
  return [
    { method: 'turn/started', params: { threadId: thread, turn: { id: t, items: [], status: 'inProgress', error: null } } },
    { method: 'item/started', params: { threadId: thread, turnId: t, startedAtMs: 1, item: { type: 'userMessage', id: `u${p}`, clientId: null, content: [{ type: 'text', text: question, text_elements: [] }] } } },
    { method: 'item/completed', params: { threadId: thread, turnId: t, completedAtMs: 2, item: { type: 'userMessage', id: `u${p}`, clientId: null, content: [{ type: 'text', text: question, text_elements: [] }] } } },
    { method: 'thread/status/changed', params: { threadId: thread, status: { type: 'active', activeFlags: [] } } },
    { method: 'item/reasoning/summaryTextDelta', params: { threadId: thread, turnId: t, itemId: `r${p}`, delta: 'Checking which feed sources the digest may read', summaryIndex: 0 } },
    { method: 'item/reasoning/summaryTextDelta', params: { threadId: thread, turnId: t, itemId: `r${p}`, delta: ' and the existing automation consent flow.', summaryIndex: 0 } },
    { method: 'item/completed', params: { threadId: thread, turnId: t, completedAtMs: 3, item: { type: 'reasoning', id: `r${p}`, summary: ['Checking which feed sources the digest may read and the existing automation consent flow.'], content: [] } } },
    { method: 'turn/plan/updated', params: { threadId: thread, turnId: t, explanation: 'Three steps; nothing runs until you confirm.', plan: [
      { step: 'Search Unified Memory for prior digest settings', status: 'completed' }, { step: 'Read the feed categories in scope', status: 'inProgress' }, { step: 'Draft the automation for your review', status: 'pending' }] } },
    { method: 'item/started', params: { threadId: thread, turnId: t, startedAtMs: 4, item: { type: 'dynamicToolCall', id: `tool${p}`, namespace: null, tool: 'memory_search', arguments: { query: 'morning digest' }, status: 'inProgress', contentItems: null, success: null, durationMs: null } } },
    { method: 'item/completed', params: { threadId: thread, turnId: t, completedAtMs: 5, item: { type: 'dynamicToolCall', id: `tool${p}`, namespace: null, tool: 'memory_search', arguments: { query: 'morning digest' }, status: 'completed', contentItems: [], success: true, durationMs: 210 } } },
    { method: 'item/started', params: { threadId: thread, turnId: t, startedAtMs: 6, item: { type: 'commandExecution', id: `cmd${p}`, pluginId: null, scriptPath: null, command: 'rg -n "DIGEST_" src/features/automation', cwd: '/workspace', processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null } } },
    { method: 'item/commandExecution/outputDelta', params: { threadId: thread, turnId: t, itemId: `cmd${p}`, delta: 'src/features/automation/runtime/feedDigest.ts:1:export const DIGEST_HOUR = 7;\n' } },
    { method: 'item/commandExecution/outputDelta', params: { threadId: thread, turnId: t, itemId: `cmd${p}`, delta: 'src/features/automation/runtime/feedDigest.ts:2:export const DIGEST_LIMIT = 20;\n' } },
    { method: 'item/completed', params: { threadId: thread, turnId: t, completedAtMs: 7, item: { type: 'commandExecution', id: `cmd${p}`, pluginId: null, scriptPath: null, command: 'rg -n "DIGEST_" src/features/automation', cwd: '/workspace', processId: null, source: 'agent', status: 'completed', commandActions: [],
      aggregatedOutput: 'src/features/automation/runtime/feedDigest.ts:1:export const DIGEST_HOUR = 7;\nsrc/features/automation/runtime/feedDigest.ts:2:export const DIGEST_LIMIT = 20;\n', exitCode: 0, durationMs: 38 } } },
    { method: 'turn/diff/updated', params: { threadId: thread, turnId: t, diff } },
    { method: 'item/fileChange/requestApproval', id: 70 + index, params: { threadId: thread, turnId: t, itemId: `fc${p}`, startedAtMs: 8, reason: 'Write the digest limit and a short note.', grantRoot: null } },
    { method: 'item/tool/requestUserInput', id: 80 + index, params: { threadId: thread, turnId: t, itemId: `q${p}`, isBlocking: true, autoResolutionMs: null, questions: [
      { id: 'when', header: 'Schedule', question: 'When should the digest run?', isOther: true, isSecret: false, options: [{ label: '07:00 daily', description: 'Before the working day' }, { label: '18:00 daily', description: 'End of day' }] }] } },
    { method: 'item/agentMessage/delta', params: { threadId: thread, turnId: t, itemId: `a${p}`, delta: 'Here is a draft. It reads the **Global Feed** index only, ' } },
    { method: 'item/agentMessage/delta', params: { threadId: thread, turnId: t, itemId: `a${p}`, delta: 'keeps the 40 most-read stories, and waits for your consent ' } },
    { method: 'item/agentMessage/delta', params: { threadId: thread, turnId: t, itemId: `a${p}`, delta: 'in the automation review before it runs.' } },
    { method: 'item/completed', params: { threadId: thread, turnId: t, completedAtMs: 9, item: { type: 'agentMessage', id: `a${p}`, text: 'Here is a draft. It reads the **Global Feed** index only, keeps the 40 most-read stories, and waits for your consent in the automation review before it runs.', phase: 'final_answer', memoryCitation: null, delivery: null, questions: null } } },
    { method: 'turn/completed', params: { threadId: thread, turn: { id: t, items: [], status: 'completed', error: null } } },
  ];
};

export type OpenCodeFrame = { type: string; properties: Record<string, unknown> };
const session = 'ses_fixture';
export const openCodeTurnFrames = (question = 'List the automations that read the feed.', index = 1): OpenCodeFrame[] => {
  const p = `${index}`, user = `msg_u${p}`, assistant = `msg_a${p}`;
  return [
    { type: 'message.updated', properties: { sessionID: session, info: { id: user, sessionID: session, role: 'user', time: { created: 1 } } } },
    { type: 'message.part.updated', properties: { sessionID: session, time: 1, part: { id: `prt_u${p}`, sessionID: session, messageID: user, type: 'text', text: question } } },
    { type: 'session.status', properties: { sessionID: session, status: { type: 'busy' } } },
    { type: 'message.updated', properties: { sessionID: session, info: { id: assistant, sessionID: session, role: 'assistant', time: { created: 2 } } } },
    { type: 'message.part.updated', properties: { sessionID: session, time: 2, part: { id: `prt_r${p}`, sessionID: session, messageID: assistant, type: 'reasoning', text: '', time: { start: 2 } } } },
    { type: 'message.part.delta', properties: { sessionID: session, messageID: assistant, partID: `prt_r${p}`, field: 'text', delta: 'The automation store lists each run with its consent window.' } },
    { type: 'message.part.updated', properties: { sessionID: session, time: 3, part: { id: `prt_t${p}`, sessionID: session, messageID: assistant, type: 'tool', callID: 'call1', tool: 'feed_search', state: { status: 'running', input: { query: 'automation' }, time: { start: 3 } } } } },
    { type: 'message.part.updated', properties: { sessionID: session, time: 4, part: { id: `prt_t${p}`, sessionID: session, messageID: assistant, type: 'tool', callID: 'call1', tool: 'feed_search', state: { status: 'completed', input: { query: 'automation' }, output: '3 results', title: 'Search the feed for "automation"', metadata: {}, time: { start: 3, end: 4 } } } } },
    { type: 'message.part.updated', properties: { sessionID: session, time: 5, part: { id: `prt_b${p}`, sessionID: session, messageID: assistant, type: 'tool', callID: 'call2', tool: 'bash', state: { status: 'completed', input: { command: 'ls src/features/automation' }, output: 'runtime\nserver\nui\n', title: 'ls src/features/automation', metadata: { exit: 0 }, time: { start: 5, end: 6 } } } } },
    { type: 'todo.updated', properties: { sessionID: session, todos: [{ content: 'Find automations that read the feed', status: 'completed', priority: 'high' }, { content: 'Summarise their schedules', status: 'in_progress', priority: 'medium' }] } },
    { type: 'permission.asked', properties: { id: `per_${p}`, sessionID: session, permission: 'edit', patterns: ['src/features/automation/runtime/feedDigest.ts'], metadata: {}, always: ['*'] } },
    { type: 'question.asked', properties: { id: `que_${p}`, sessionID: session, questions: [{ header: 'Scope', question: 'Include paused automations?', options: [{ label: 'Yes', description: 'List every automation' }, { label: 'No', description: 'Only active ones' }] }] } },
    { type: 'message.part.updated', properties: { sessionID: session, time: 7, part: { id: `prt_a${p}`, sessionID: session, messageID: assistant, type: 'text', text: '', time: { start: 7 } } } },
    { type: 'message.part.delta', properties: { sessionID: session, messageID: assistant, partID: `prt_a${p}`, field: 'text', delta: 'Two automations read the feed: ' } },
    { type: 'message.part.delta', properties: { sessionID: session, messageID: assistant, partID: `prt_a${p}`, field: 'text', delta: 'the morning digest and the cyber watch.' } },
    { type: 'message.part.updated', properties: { sessionID: session, time: 8, part: { id: `prt_a${p}`, sessionID: session, messageID: assistant, type: 'text', text: 'Two automations read the feed: the morning digest and the cyber watch.', time: { start: 7, end: 8 } } } },
    { type: 'session.diff', properties: { sessionID: session, diff: [{ file: 'src/features/automation/runtime/feedDigest.ts', patch: '@@ -2 +2 @@\n-export const DIGEST_LIMIT = 20;\n+export const DIGEST_LIMIT = 40;\n', additions: 1, deletions: 1, status: 'modified' }] } },
    { type: 'message.part.updated', properties: { sessionID: 'ses_other', time: 9, part: { id: 'prt_x', sessionID: 'ses_other', messageID: 'msg_x', type: 'text', text: 'Another session.' } } },
    { type: 'session.idle', properties: { sessionID: session } },
  ];
};
export const CODEX_FIXTURE_THREAD = thread;
export const OPENCODE_FIXTURE_SESSION = session;
