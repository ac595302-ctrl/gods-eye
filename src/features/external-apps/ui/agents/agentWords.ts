import type { AgentFileChange, AgentItem, AgentSessionSummary, AgentTranscript } from '../../../../shared/agentSessions';

/** Plain words and groups for the Codex and OpenCode views. Pure: no React, no styles, no network. */
export const ENGINE_NAMES = { codex: 'Codex', opencode: 'OpenCode' } as const;
export const fileName = (path: string) => path.split('/').filter(Boolean).pop() || path;
export const count = (number: number, word: string) => `${number.toLocaleString('en-US')} ${word}${number === 1 ? '' : 's'}`;
export const listed = (names: readonly string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000)), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : minutes ? `${minutes} min${seconds % 60 ? ` ${seconds % 60} s` : ''}` : `${seconds} s`;
}
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** Today: the time. This week: the day. Before: the date. */
export function dayWord(at: number, now: number): string {
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight.getTime() - at) / 86_400_000);
  return days <= 0 ? clock(at) : days === 1 ? 'Yesterday' : days < 7 ? new Date(at).toLocaleDateString('en-GB', { weekday: 'long' })
    : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}
export function chatLine(chat: AgentSessionSummary, now: number): { text: string; waits?: boolean } {
  if (chat.waiting) return { text: chat.waiting === 'question' ? 'Asks you a question' : 'Waits for your yes', waits: true };
  if (chat.state === 'running') { const minutes = Math.floor((now - (chat.startedAt ?? now)) / 60_000); return { text: minutes > 0 ? `Working, ${minutes} min` : 'Working' }; }
  if (chat.changed) return { text: `Done, ${count(chat.changed, 'file')}` };
  if (chat.state === 'failed') return { text: 'Stopped by a fault' };
  return { text: dayWord(chat.updatedAt, now) };
}
export const answerBy = (at: number) => `Without an answer by ${clock(at)} it is a no.`;
export const money = (value: number) => `$${value > 0 && value < 0.01 ? value.toFixed(4) : value.toFixed(2)}`;

// ---------------------------------------------------------------- steps in plain words

export type StepIcon = 'look' | 'change' | 'run' | 'memory' | 'think' | 'plan' | 'copy' | 'stop' | 'helper';
export interface StepLine { icon: StepIcon; text: string; note?: string; tone?: 'bad' }
/** The shell that an engine puts around a command is not shown. */
export const plainCommand = (command: string) => command.replace(/^(?:\/\S*\/)?(?:zsh|bash|sh)\s+-l?c\s+/, '').replace(/^(['"])([\s\S]*)\1$/, '$2');
const TESTS = /\b(?:test|tests|vitest|jest|pytest|mocha|rspec|phpunit|ctest)\b/;
/** Counts only when the output of a test command states them. */
export function testResult(command: string, output: string): { passed: number; failed: number } | null {
  if (!TESTS.test(command)) return null;
  const last = (pattern: RegExp) => { const found = [...output.matchAll(pattern)].at(-1); return found ? Number(found[1].replace(/,/g, '')) : undefined; };
  const passed = last(/(?:^|[^\w.])(\d[\d,]*) (?:tests? )?pass(?:ed|ing)\b/gim) ?? last(/^\W*pass(?:ed)?:? (\d+)\s*$/gim);
  const failed = last(/(?:^|[^\w.])(\d[\d,]*) (?:tests? )?fail(?:ed|ing|ures?)?\b/gim) ?? last(/^\W*fail(?:ed)?:? (\d+)\s*$/gim);
  return passed === undefined && failed === undefined ? null : { passed: passed ?? 0, failed: failed ?? 0 };
}
const READ = new Set(['read', 'list', 'ls', 'glob', 'grep']), CHANGE = new Set(['edit', 'write', 'patch', 'multiedit', 'apply_patch']);
const bare = (name: string) => name.replace(/^gods[-_]?eye[._]/i, '');
const about = (text: string) => text ? `: ${text}` : '';
export function stepOf(item: AgentItem): StepLine {
  switch (item.kind) {
    case 'reasoning': return { icon: 'think', text: item.state === 'running' ? 'Thinking' : 'Thought about it' };
    case 'assistant': return { icon: 'think', text: item.text };
    case 'plan': { const done = item.steps.filter(step => step.status === 'completed').length; return { icon: 'plan', text: `Plan: ${done} of ${count(item.steps.length, 'step')} done` }; }
    case 'fileChange': return { icon: 'change', text: `${item.state === 'running' ? 'Changes' : item.state === 'completed' ? 'Changed' : 'Did not change'} ${listed(item.files.map(file => fileName(file.path)))}`, ...(item.state === 'failed' ? { tone: 'bad' as const } : {}) };
    case 'command': {
      if (item.looks?.length) return { icon: 'look', text: looked(item.looks) };
      const command = plainCommand(item.command), tests = testResult(command, item.output + (item.tail ?? '')), running = item.state === 'running';
      if (item.state === 'declined') return { icon: 'stop', text: `Did not run ${command}` };
      if (tests) return { icon: 'run', text: `Ran the tests: ${tests.failed ? `${tests.failed} failed, ` : ''}${tests.passed} passed`, ...(tests.failed ? { tone: 'bad' as const } : {}) };
      const bad = item.state === 'failed' || Boolean(item.exitCode);
      return { icon: 'run', text: `${running ? 'Runs' : 'Ran'} ${command || 'a command'}`, ...(bad ? { note: item.exitCode ? `It ended with fault ${item.exitCode}.` : 'It ended with a fault.', tone: 'bad' as const } : {}) };
    }
    case 'tool': {
      const name = bare(item.name), bad = item.state === 'failed' ? { tone: 'bad' as const, ...(item.detail ? { note: item.detail } : {}) } : {}, running = item.state === 'running';
      if (name === 'copy') return { icon: 'copy', text: running ? 'Makes its copy of the project' : item.state === 'failed' ? 'Could not make its copy' : 'Made its copy of the project', ...(item.detail ? { note: item.detail } : {}), ...(item.state === 'failed' ? { tone: 'bad' as const } : {}) };
      if (name === 'refused') return { icon: 'stop', text: `Not allowed${about(plainCommand(item.summary))}`, ...(item.detail ? { note: item.detail } : {}) };
      if (name === 'memory_search') return { icon: 'memory', text: `Looked in Memory${about(item.summary)}`, ...bad };
      if (name === 'memory_read') return { icon: 'memory', text: 'Read a record from Memory', ...bad };
      if (name === 'feed_search' || name === 'feed_read') return { icon: 'memory', text: name === 'feed_read' ? 'Read a story from the feed' : `Looked in the feed${about(item.summary)}`, ...bad };
      if (name === 'live_search' || name === 'live_map') return { icon: 'look', text: `${name === 'live_map' ? 'Read the live map' : 'Looked at live sources'}${about(item.summary)}`, ...bad };
      if (READ.has(name)) return { icon: 'look', text: `${name === 'read' ? 'Read' : name === 'grep' ? 'Searched the files for' : 'Looked for files in'} ${name === 'read' ? fileName(item.summary) : item.summary}`, ...bad };
      if (CHANGE.has(name)) return { icon: 'change', text: `Changed ${fileName(item.summary)}`, ...bad };
      if (name.startsWith('agent.') || name === 'task') return { icon: 'helper', text: `Asked a helper${about(item.summary)}`, ...bad };
      if (/^web/.test(name)) return { icon: 'look', text: `Looked on the web${about(item.summary)}`, ...bad };
      return { icon: 'run', text: `Used ${name.replace(/[._]/g, ' ')}${about(item.summary)}`, ...bad };
    }
    default: return { icon: 'think', text: '' };
  }
}
function looked(looks: ReadonlyArray<{ what: string; name: string }>): string {
  const files = [...new Set(looks.filter(look => look.what === 'read').map(look => fileName(look.name)))], searches = looks.filter(look => look.what === 'search').length, folders = looks.filter(look => look.what === 'list').length;
  const parts = [...(files.length ? [files.length < 3 ? listed(files) : count(files.length, 'file')] : [])];
  const text = parts.length ? `Read ${parts[0]}` : '';
  const more = [...(searches ? [`searched ${searches === 1 ? 'once' : count(searches, 'time')}`] : []), ...(folders && !files.length && !searches ? ['looked in the folder'] : [])];
  const whole = [text, ...more].filter(Boolean).join(' and ');
  return whole.charAt(0).toUpperCase() + whole.slice(1);
}
/** The few lines under "Worked for …": what was read, what changed and what ran. Each step is one press away. */
export function workLines(items: readonly AgentItem[]): StepLine[] {
  const looks: Array<{ what: string; name: string }> = [], changed = new Set<string>(), runs: StepLine[] = [], rest: StepLine[] = [];
  let memory = 0;
  for (const item of items) {
    if (item.kind === 'command' && item.looks?.length) { looks.push(...item.looks); continue; }
    if (item.kind === 'fileChange') { if (item.state === 'completed') for (const file of item.files) changed.add(fileName(file.path)); continue; }
    if (item.kind === 'command') { runs.push(stepOf(item)); continue; }
    if (item.kind !== 'tool') { if (item.kind === 'plan') rest.push(stepOf(item)); continue; }
    const name = bare(item.name);
    if (item.state === 'failed' && name !== 'copy') { rest.push(stepOf(item)); continue; }
    if (READ.has(name)) looks.push({ what: name === 'read' ? 'read' : name === 'grep' ? 'search' : 'list', name: item.summary });
    else if (CHANGE.has(name)) changed.add(fileName(item.summary));
    else if (/^(memory|feed)_/.test(name)) memory++;
    else rest.push(stepOf(item));
  }
  const tests = runs.filter(line => line.text.startsWith('Ran the tests')), others = runs.filter(line => !line.text.startsWith('Ran the tests'));
  return [...rest.filter(line => line.icon === 'copy'), ...(looks.length ? [{ icon: 'look' as const, text: looked(looks) }] : []), ...(memory ? [{ icon: 'memory' as const, text: `Looked in your records ${memory === 1 ? 'once' : count(memory, 'time')}` }] : []),
    ...(changed.size ? [{ icon: 'change' as const, text: changed.size < 4 ? `Changed ${listed([...changed])}` : `Changed ${count(changed.size, 'file')}` }] : []),
    ...(others.length > 2 ? [{ icon: 'run' as const, text: `Ran ${count(others.length, 'command')}`, ...(others.some(line => line.tone) ? { note: `${others.filter(line => line.tone).length} ended with a fault.` } : {}) }] : others), ...tests.slice(-1), ...rest.filter(line => line.icon !== 'copy')];
}

// ---------------------------------------------------------------- rows of the conversation

export interface AgentBlock { key: string; kind: AgentItem['kind'] | 'work'; items: AgentItem[]; /** A finished turn states how long it worked. */ turnId?: string }
const isStep = (item: AgentItem) => item.kind === 'reasoning' || item.kind === 'tool' || item.kind === 'command' || item.kind === 'fileChange' && !item.decision || item.kind === 'plan' && !item.text || item.kind === 'assistant' && item.phase === 'commentary';
/** Steps that follow each other are one row. A row whose items did not change keeps its identity, so it is not drawn again. */
export function blocksOf(transcript: AgentTranscript, previous: ReadonlyMap<string, AgentBlock> = new Map()): AgentBlock[] {
  const blocks: AgentBlock[] = [];
  let work: AgentBlock | null = null;
  for (const id of transcript.order) {
    const item = transcript.items.get(id)!;
    if (isStep(item)) {
      if (item.kind === 'reasoning' && !item.text && item.state !== 'running') continue;
      if (work && work.turnId === item.turnId) work.items.push(item); else blocks.push(work = { key: `work:${id}`, kind: 'work', items: [item], ...(item.turnId ? { turnId: item.turnId } : {}) });
      continue;
    }
    work = null;
    blocks.push({ key: id, kind: item.kind, items: [item], ...(item.turnId ? { turnId: item.turnId } : {}) });
  }
  return blocks.map(block => { const old = previous.get(block.key); return old && old.items.length === block.items.length && old.items.every((item, index) => item === block.items[index]) ? old : block; });
}

// ---------------------------------------------------------------- a diff as numbered lines

export interface DiffRow { kind: 'same' | 'add' | 'del' | 'gap'; number?: number; text: string }
export function diffRows(file: Pick<AgentFileChange, 'diff'>): DiffRow[] {
  const rows: DiffRow[] = [];
  let before = 1, after = 1, inside = false;
  for (const line of file.diff.split('\n')) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) { before = Number(hunk[1]); after = Number(hunk[2]); if (rows.length) rows.push({ kind: 'gap', text: '' }); inside = true; continue; }
    if (!inside && /^(diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|similarity index|rename (?:from|to) )/.test(line)) continue;
    if (line.startsWith('\\')) continue;
    if (line.startsWith('+')) rows.push({ kind: 'add', number: after++, text: line.slice(1) });
    else if (line.startsWith('-')) rows.push({ kind: 'del', number: before++, text: line.slice(1) });
    else if (line || inside) { rows.push({ kind: 'same', number: after++, text: line.slice(1) }); before++; }
  }
  while (rows.length && rows.at(-1)!.kind === 'same' && !rows.at(-1)!.text) rows.pop();
  return rows;
}
/** A note on a line, as one message for the engine. */
export const noteMessage = (path: string, row: DiffRow, note: string) => `In ${path}, ${row.kind === 'del' ? 'the removed line' : 'line'} ${row.number}${row.text.trim() ? ` (${row.text.trim()})` : ''}: ${note.trim()}`;
/** A word-boundary preview of the stored title. The conversation still exposes the complete title. */
export function chatTitlePreview(title: string, limit: number): string {
  const normalized = title.trim().replace(/\s+/g, ' ');
  if (normalized.length <= limit) return normalized;
  // Prefer a complete leading phrase when the saved prompt includes one.
  const parenthetical = normalized.indexOf(' (');
  if (parenthetical >= 20 && parenthetical < limit) return normalized.slice(0, parenthetical);
  const clause = [...normalized.slice(0, limit + 1).matchAll(/[.:;!?](?=\s)|\s[—–]\s/g)].find(match => (match.index ?? 0) >= 20);
  if (clause?.index !== undefined) return normalized.slice(0, clause.index).trim();
  const words = normalized.split(' ');
  const preview: string[] = [];
  let length = 0;
  for (const word of words) {
    if (length + word.length + (preview.length ? 1 : 0) > limit) break;
    preview.push(word);
    length += word.length + (preview.length > 1 ? 1 : 0);
  }
  return preview.join(' ') || 'Chat title';
}
