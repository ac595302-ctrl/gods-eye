// SYNTHETIC transport for the Codex and OpenCode views. No engine, network or model call: it replays schema-shaped
// native frames (agentFrames.ts) through the production protocol adapters, so the view draws exactly what the adapters
// produce. Approvals and questions pause the replay until the view replies, as the engines do.
import type { AgentClient } from '../../../src/features/external-apps/ui/agents/agentClient';
import { diffStats, type AgentCapabilities, type AgentEngineId, type AgentEvent, type AgentFileChange, type AgentItem, type AgentProject, type AgentReview, type AgentSessionSummary } from '../../../src/shared/agentSessions';
import type { ResearchEngineStatus } from '../../../src/shared/externalResearch';
import { codexNotification, codexServerRequest } from '../../../src/features/ask-ai/runtime/agentProtocol/codexProtocol';
import { openCodeEvent, openCodeStreamContext } from '../../../src/features/ask-ai/runtime/agentProtocol/openCodeProtocol';
import { codexTurnFrames, openCodeTurnFrames, OPENCODE_FIXTURE_SESSION } from './agentFrames';

type Options = { unavailable?: boolean; offline?: boolean; failSend?: boolean; frameDelayMs?: number; approvals?: boolean };
type Session = AgentSessionSummary & { items: AgentItem[]; turns: number; changes?: AgentFileChange[] };
export type AgentFixtureHandle = {
  calls: string[];
  /** Adds a session holding `messages` user/assistant messages (history read through the adapters). */
  seed(engine: AgentEngineId, title: string, messages: number): string;
  /** Streams `turns` complete turns into a session as live events, as fast as the cadence allows. */
  stream(engine: AgentEngineId, sessionId: string, turns: number): Promise<void>;
  setOffline(value: boolean): void;
  /** The drawn example (a1): two projects, chats in each state, and one chat with changes that wait. Returns its id. */
  example(engine: AgentEngineId, firstTitle?: string): string;
};
const changed = (path: string, diff: string): AgentFileChange => ({ path, change: 'update', diff, ...diffStats(diff), version: `v-${path}` });
const EXAMPLE = [changed('colors.css', '@@ -1,3 +1,6 @@\n :root {\n-  --page: white;\n+  --page: light-dark(white, #0b1220);\n+  --text: light-dark(#111, #e8f0fb);\n+  --line: light-dark(#ddd, #22314a);\n+  color-scheme: light dark;\n }'),
  changed('page.js', '@@ -4,4 +4,5 @@\n const page = document.body;\n-page.className = "day";\n+const night = matchMedia("(prefers-color-scheme: dark)");\n+page.className = night.matches ? "night" : "day";\n draw(page);')];

const MODELS = (engine: AgentEngineId) => [
  ...(engine === 'opencode' ? [{ id: 'openrouter/fixture-free', name: 'Fixture Free', provider: 'openrouter', efforts: ['low', 'medium'], defaultEffort: 'medium', free: true }, { id: 'opencode/fixture-paid', name: 'Fixture Paid', provider: 'opencode', efforts: ['low', 'medium'], defaultEffort: 'medium', price: { input: 0.1, output: 0.5 }, context: 200_000 }] : []),
  { id: `${engine}-fixture-large`, name: 'Fixture model (large)', provider: engine, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  { id: `${engine}-fixture-small`, name: 'Fixture model (small)', provider: engine, efforts: ['low', 'medium'], defaultEffort: 'low' },
];
const paragraph = (index: number) => `Turn ${index}: the feed digest draft keeps **${20 + index % 30}** stories, reads only the Global Feed index and waits for your consent. `
  + 'Sources stay linked to their canonical records; nothing runs until you confirm it in the automation review. '.repeat(3);

export function createAgentMockClient(options: Options = {}): { client: AgentClient; handle: AgentFixtureHandle } {
  const calls: string[] = [];
  const sessions: Record<AgentEngineId, Session[]> = { codex: [], opencode: [] };
  const listeners = new Map<string, Set<(events: AgentEvent[]) => void>>();
  const waiting = new Map<string, () => void>();
  const running = new Map<string, { cancelled: boolean }>();
  let offline = Boolean(options.offline), sequence = 0;
  const projects: AgentProject[] = [];
  const summary = ({ items: _items, turns: _turns, changes: _changes, ...rest }: Session): AgentSessionSummary => rest;
  const find = (engine: AgentEngineId, id: string) => { const session = sessions[engine].find(item => item.id === id); if (!session) throw new Error('This chat is not available.'); return session; };
  const reviewOf = (session: Session): AgentReview => ({ files: session.changes ?? [], place: session.copy ? 'copy' : 'project', ...(session.projectId ? { project: projects.find(project => project.id === session.projectId) } : {}), ...(session.copy ? { copy: session.copy } : {}) });
  const key = (engine: AgentEngineId, id: string) => `${engine}:${id}`;
  const emit = (engine: AgentEngineId, id: string, events: AgentEvent[]) => { if (!events.length) return; const session = sessions[engine].find(item => item.id === id); if (session) { session.updatedAt = Date.now(); for (const event of events) if (event.type === 'turn') session.state = event.state; } for (const listener of listeners.get(key(engine, id)) || []) listener(events); };
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  async function replay(engine: AgentEngineId, session: Session, question: string) {
    const turn = ++session.turns, run = { cancelled: false };
    running.set(key(engine, session.id), run);
    session.state = 'running';
    const context = openCodeStreamContext(OPENCODE_FIXTURE_SESSION);
    const frames = engine === 'codex' ? codexTurnFrames(question, turn) : openCodeTurnFrames(question, turn);
    for (const frame of frames) {
      if (run.cancelled) return;
      if (engine === 'codex') {
        const native = frame as ReturnType<typeof codexTurnFrames>[number];
        if (native.id !== undefined) {
          const item = codexServerRequest(native.method, native.id, native.params);
          if (!item || (item.kind === 'approval' && options.approvals === false)) continue;
          emit(engine, session.id, [{ type: 'item', item }]);
          await new Promise<void>(resolve => waiting.set(key(engine, String(native.id)), resolve));
        } else emit(engine, session.id, codexNotification(native.method, native.params));
      } else {
        const events = openCodeEvent(frame, context);
        const request = events.find((event): event is Extract<AgentEvent, { type: 'item' }> => event.type === 'item' && (event.item.kind === 'approval' || event.item.kind === 'question'));
        if (request && request.item.kind === 'approval' && options.approvals === false) continue;
        emit(engine, session.id, events);
        if (request && 'replyId' in request.item) await new Promise<void>(resolve => waiting.set(key(engine, request.item.kind === 'approval' || request.item.kind === 'question' ? request.item.replyId : ''), resolve));
      }
      await delay(options.frameDelayMs ?? 35);
    }
    session.state = 'completed';
    running.delete(key(engine, session.id));
  }

  const client: AgentClient = {
    async capabilities(engine): Promise<AgentCapabilities> {
      calls.push(`capabilities ${engine}`);
      if (options.unavailable) return { engine, available: false, reason: `${engine === 'codex' ? 'Codex' : 'OpenCode'} is not installed on this computer (fixture).`, send: false, interrupt: false, steer: false, compact: false, plan: false, questions: false, approvals: false, tools: [] };
      return { engine, available: true, send: true, interrupt: true, steer: engine === 'codex', compact: true, plan: true, questions: true, approvals: options.approvals !== false, tools: ['memory_search', 'memory_read', 'feed_search', 'feed_read'],
        access: ['ask', 'copy', 'read'], holdsCommands: true, rewind: true, fork: true, review: true, terminal: true, commands: ['new', 'review', 'diff', 'plan', 'init', 'compact', 'fork', 'rename'].map(name => ({ name, text: name === 'compact' ? 'Shorten the chat to free context' : name === 'new' ? 'Start a new chat' : `Fixture text of ${name}`, source: 'view' as const })) };
    },
    async engine(engine): Promise<ResearchEngineStatus> { calls.push(`engine ${engine}`); return { id: engine, installed: true, authenticated: true, accountLabel: 'Fixture account', models: MODELS(engine) }; },
    async list(engine, query = {}) { calls.push(`list ${engine}`); const text = (query.search || '').toLowerCase(); return { projects, sessions: sessions[engine].filter(chat => Boolean(chat.archived) === Boolean(query.archived) && chat.title.toLowerCase().includes(text)).map(summary).sort((a, b) => b.updatedAt - a.updatedAt) }; },
    watch(engine) { calls.push(`watch ${engine}`); return () => undefined; },
    async folders(_engine, path) { return path.startsWith('~/') ? [{ name: 'weather-page', path: '~/weather-page' }, { name: 'notes', path: '~/notes' }] : []; },
    async addProject(engine, path) { calls.push(`project ${engine} ${path}`); if (path === '~/' || path === '/') throw new Error('Choose a folder inside your home folder, not the home folder itself.'); const project = { id: `project-${projects.length + 1}`, name: path.replace(/\/$/, '').split('/').pop()!, path }; projects.push(project); return project; },
    async removeProject(_engine, id) { projects.splice(projects.findIndex(project => project.id === id), 1); },
    async change(engine, id, change) { calls.push(`change ${engine} ${id} ${JSON.stringify(change)}`); const session = find(engine, id); if (change.title) session.title = change.title; if (change.archived !== undefined) session.archived = change.archived; if (change.access) session.access = change.access; return summary(session); },
    async fork(engine, id) { calls.push(`fork ${engine} ${id}`); const first = find(engine, id), session: Session = { ...first, id: `${engine}-session-${++sequence}`, title: `${first.title} (2)`, updatedAt: Date.now(), parentId: id }; sessions[engine].unshift(session); return summary(session); },
    async remove(engine, id, withCopy) { calls.push(`remove ${engine} ${id} ${withCopy}`); sessions[engine] = sessions[engine].filter(session => session.id !== id); },
    async removeCopy(engine, id) { calls.push(`remove-copy ${engine} ${id}`); const session = find(engine, id); delete session.copy; delete session.changed; session.changes = []; session.access = 'read'; return summary(session); },
    async rewind(engine, id, item) { calls.push(`rewind ${engine} ${id} ${item}`); const session = find(engine, id), at = session.items.findIndex(entry => entry.id === item); if (at >= 0) session.items = session.items.slice(0, at); emit(engine, id, [{ type: 'rewind', before: item }]); },
    async review(engine, id) { calls.push(`review ${engine} ${id}`); return reviewOf(find(engine, id)); },
    async decide(engine, id, action, files) {
      calls.push(`decide ${engine} ${id} ${action} ${files.map(file => `${file.path}@${file.version}`).join(',')}`);
      const session = find(engine, id), gone = new Set(files.map(file => file.path)); session.changes = (session.changes ?? []).filter(file => !gone.has(file.path)); if (session.changes.length) session.changed = session.changes.length; else delete session.changed;
      const card = session.items.find((item): item is Extract<AgentItem, { kind: 'fileChange' }> => item.kind === 'fileChange' && item.decision === 'open');
      if (card) { const left = card.files.filter(file => !gone.has(file.path)), next: AgentItem = { ...card, files: left.length ? left : card.files, decision: left.length ? 'open' : action === 'keep' ? 'kept' : 'undone' }; session.items = session.items.map(item => item.id === card.id ? next : item); emit(engine, id, [{ type: 'item', item: next }, { type: 'sessions', sessions: [summary(session)] }]); }
      return reviewOf(session);
    },
    async folder(_engine, _id, path) { return path ? [{ name: 'page.js', folder: false, size: 120 }] : [{ name: 'src', folder: true }, { name: 'index.html', folder: false, size: 90 }, { name: 'colors.css', folder: false, size: 80 }]; },
    async file(_engine, _id, path) { return path.endsWith('.html') ? { path, kind: 'page', size: 90, text: '<body style="font:20px system-ui;padding:40px"><h1>Weather</h1><p>Synthetic preview page.</p></body>' } : { path, kind: 'text', size: 80, text: ':root {\n  --page: white;\n}\n' }; },
    async terminal(engine, id, onText) { calls.push(`terminal ${engine} ${id}`); return { run: async line => { calls.push(`terminal-run ${line}`); setTimeout(() => onText(line === 'npm test' ? '14 tests, 14 passed in 3.1 s\nAll tests passed\n' : '\n'), 20); }, close: () => { calls.push('terminal-close'); } }; },
    async upload(file) { calls.push(`upload ${file.name}`); return { id: `file-${++sequence}`, name: file.name, size: file.size, mime: file.type, kind: 'text' }; },
    removeUpload(id) { calls.push(`remove-upload ${id}`); },
    async open(engine, id) { calls.push(`open ${engine} ${id}`); const session = sessions[engine].find(item => item.id === id); if (!session) throw new Error('This chat is not available.'); return { items: session.items, olderAvailable: false, session: summary(session) }; },
    async create(engine, input = {}) { calls.push(`create ${engine} ${JSON.stringify(input)}`); const session: Session = { id: `${engine}-session-${++sequence}`, engine, title: 'New chat', updatedAt: Date.now(), state: 'idle', access: input.access ?? 'read', ...(input.projectId ? { projectId: input.projectId } : {}), items: [], turns: 0 }; if (!input.sideOf) sessions[engine].unshift(session); else sessions[engine].push({ ...session, archived: true }); return summary(session); },
    async send(engine, id, input) {
      calls.push(`send ${engine} ${id} ${input.model} ${input.effort || '-'} ${input.mode} ${input.text}`);
      if (options.failSend) throw new Error('The engine refused the turn (fixture failure).');
      const session = sessions[engine].find(item => item.id === id)!;
      if (session.title === 'New chat') { session.title = input.text.slice(0, 60); emit(engine, id, [{ type: 'sessions', sessions: [summary(session)] }]); }
      void replay(engine, session, input.text);
    },
    async interrupt(engine, id) {
      calls.push(`interrupt ${engine} ${id}`);
      const run = running.get(key(engine, id)); if (!run) return;
      run.cancelled = true; running.delete(key(engine, id));
      for (const [pending, resume] of waiting) if (pending.startsWith(`${engine}:`)) { waiting.delete(pending); resume(); }
      const session = sessions[engine].find(item => item.id === id)!; session.state = 'interrupted';
      emit(engine, id, engine === 'codex' ? codexNotification('turn/completed', { turn: { id: `turn_fixture_${session.turns}`, status: 'interrupted', error: null } })
        : openCodeEvent({ type: 'session.error', properties: { sessionID: OPENCODE_FIXTURE_SESSION, error: { name: 'MessageAbortedError', data: {} } } }, openCodeStreamContext(OPENCODE_FIXTURE_SESSION)));
    },
    async compact(engine, id) {
      calls.push(`compact ${engine} ${id}`);
      emit(engine, id, engine === 'codex' ? codexNotification('thread/compacted', { threadId: 'thr_fixture', turnId: `compact-${Date.now()}` })
        : openCodeEvent({ type: 'message.part.updated', properties: { sessionID: OPENCODE_FIXTURE_SESSION, part: { id: `prt_compact_${Date.now()}`, sessionID: OPENCODE_FIXTURE_SESSION, messageID: 'msg_c', type: 'compaction', auto: false } } }, openCodeStreamContext(OPENCODE_FIXTURE_SESSION)));
    },
    async reply(engine, _id, replyId, reply) { calls.push(`reply ${engine} ${replyId} ${JSON.stringify(reply)}`); const resume = waiting.get(key(engine, replyId)); waiting.delete(key(engine, replyId)); resume?.(); },
    subscribe(engine, id, onEvents, onState) {
      calls.push(`subscribe ${engine} ${id}`);
      const set = listeners.get(key(engine, id)) ?? new Set(); listeners.set(key(engine, id), set);
      if (offline) { queueMicrotask(() => onState('offline')); return () => undefined; }
      set.add(onEvents); queueMicrotask(() => onState('open'));
      return () => { set.delete(onEvents); };
    },
  };

  const handle: AgentFixtureHandle = {
    calls,
    seed(engine, title, messages) {
      const id = `${engine}-seeded-${++sequence}`, items: AgentItem[] = [];
      for (let index = 0; index < messages; index++) items.push(index % 2 === 0 ? { id: `${id}-u${index}`, kind: 'user', text: `Question ${index / 2 + 1}: how should the digest treat duplicate stories?` } : { id: `${id}-a${index}`, kind: 'assistant', state: 'completed', text: paragraph(index) });
      sessions[engine].push({ id, engine, title, updatedAt: Date.now() - 3_600_000 * (sessions[engine].length + 1), items, turns: 0 });
      return id;
    },
    async stream(engine, id, turns) {
      for (let turn = 0; turn < turns; turn++) {
        const base = `${id}-live${turn}`;
        emit(engine, id, [{ type: 'turn', turnId: base, state: 'running' }, { type: 'item', item: { id: `${base}-u`, kind: 'user', text: `Live question ${turn + 1}` } }]);
        for (const piece of paragraph(turn).match(/.{1,24}/g) || []) { emit(engine, id, [{ type: 'delta', id: `${base}-a`, kind: 'assistant', text: piece }]); await delay(2); }
        emit(engine, id, [{ type: 'item', item: { id: `${base}-a`, kind: 'assistant', state: 'completed', text: paragraph(turn) } }, { type: 'turn', turnId: base, state: 'completed' }]);
      }
    },
    setOffline(value) { offline = value; },
    example(engine, firstTitle) {
      const now = Date.now(), hour = 3_600_000;
      projects.push({ id: 'weather', name: 'Weather page', path: '~/weather-page' }, { id: 'eye', name: 'God\'s Eye', path: '~/gods-eye' });
      const row = (title: string, ago: number, rest: Partial<Session> = {}) => { const id = `${engine}-example-${++sequence}`; sessions[engine].push({ id, engine, title, updatedAt: now - ago, state: 'completed', access: 'read', items: [], turns: 0, ...rest }); return id; };
      const turnId = 'example-turn', done = { turnId, state: 'completed' as const };
      const id = row(firstTitle ?? 'Add a night mode', 1000, { projectId: 'weather', access: 'copy', waiting: 'approval', changed: 2, changes: EXAMPLE, copy: { path: '/copies/weather-page', branch: 'gods-eye/add-a-night-mode', createdAt: now }, usage: { used: 36_000, window: 200_000, ...(engine === 'opencode' ? { cost: 0 } : { allowance: [{ usedPercent: 34, minutes: 300 }] }) }, items: [
        { id: 'user:example-turn', turnId, tookMs: 130_000, kind: 'user', text: firstTitle ? `${firstTitle}\n\nCheck the source details and explain what the alert means before proposing any action.` : 'Add a night mode that follows the Mac setting' },
        { id: 'e-read', ...done, kind: 'command', command: 'cat', output: '', looks: ['index.html', 'colors.css', 'page.js', 'draw.js', 'data.js', 'notes.md'].map(name => ({ what: 'read' as const, name })) },
        { id: 'e-change', ...done, kind: 'fileChange', files: EXAMPLE }, { id: 'e-test', ...done, kind: 'command', command: "/bin/zsh -lc 'npm test'", output: '14 tests, 14 passed in 3.1 s\n', exitCode: 0 },
        { id: 'e-answer', ...done, kind: 'assistant', text: 'The page now follows the Mac. I kept your day colors and added one set for the night.' },
        { id: 'e-card', ...done, kind: 'fileChange', files: EXAMPLE, decision: 'open' },
        { id: 'e-ask', turnId, kind: 'approval', request: 'command', title: 'Run a command', detail: 'npm run build', state: 'pending', replyId: 'e-ask', place: 'copy', always: true, expiresAt: now + 600_000 } ] });
      row('Fix the wind arrows', 2 * hour, { projectId: 'weather', changed: 2 }); row('Read the week\'s alerts', 5 * 60_000, { projectId: 'eye', state: 'running', startedAt: now - 250_000 }); row('Why the map is slow', 26 * hour, { projectId: 'eye' }); row('Plan the Discord page', 74 * hour, { projectId: 'eye' });
      row('Draft a letter', 30 * hour); row('Compare two routes', 100 * hour);
      return id;
    },
  };
  return { client, handle };
}
