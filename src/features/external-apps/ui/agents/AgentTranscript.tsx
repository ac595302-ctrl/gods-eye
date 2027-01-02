import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Brain, Check, ChevronRight, Circle, Copy, CopyCheck, Database, FolderGit2, ListChecks, OctagonX, Pencil, PencilLine, Play, RotateCcw, Search, Server, UserRound } from 'lucide-react';
import { SafeMarkdown } from '../../../../components/common/SafeMarkdown';
import type { AgentFileChange, AgentItem, AgentTranscript as Transcript } from '../../../../shared/agentSessions';
import type { AgentReply } from './agentClient';
import { answerBy, blocksOf, count, diffRows, duration, fileName, plainCommand, stepOf, workLines, type AgentBlock, type StepIcon, type StepLine } from './agentWords';

/** Estimated row height before a row is measured. Only rows near the viewport mount, so a long chat stays light. */
const ESTIMATE = 76, MARGIN = 900, DIFF_LINES = 14, DIFF_MORE = 300;
const ICONS: Record<StepIcon, typeof Search> = { look: Search, change: PencilLine, run: Server, memory: Database, think: Brain, plan: ListChecks, copy: FolderGit2, stop: OctagonX, helper: UserRound };

export interface ChatActions {
  name: string;
  onReply(item: AgentItem, reply: AgentReply): void;
  onDecide(action: 'keep' | 'undo', files: AgentFileChange[]): void;
  onAskChange(file: AgentFileChange): void;
  /** Absent where the engine cannot go back. */
  onEdit?(item: string, text: string): void;
  onReview?(): void;
  onContinue(): void;
  /** Opens the list of models. */
  onChooseModel?(): void;
  /** The model in use is one of OpenCode's free ones, which share one allowance. */
  freeModel?: boolean;
  busy: boolean;
}

/** A used-up limit: the same try has no use before it ends, so another model is offered, and Continue only from then on
 * (owner, 23 Dec 2026: "does it need a paid plan?"). */
function Limit({ until, actions }: { until: number; actions: ChatActions }) {
  const [, again] = useState(0), left = until - Date.now(), over = until > 0 && left <= 0;
  useEffect(() => { if (left <= 0 || left > 86_400_000) return undefined; const timer = setTimeout(() => again(value => value + 1), left + 500); return () => clearTimeout(timer); }, [left]);
  const clock = until ? new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '';
  return <div className="agent-ended"><span>{over ? 'The limit has ended.' : `${actions.freeModel ? 'You need no paid plan. OpenCode gives its free models one shared allowance. ' : ''}${clock ? `It opens again at ${clock}.` : 'The provider does not say when it opens again.'}`}</span>
    {!over && actions.onChooseModel && <button type="button" className="ge-btn ge-btn-small" onClick={actions.onChooseModel}>Choose another model</button>}
    {(over || !until) && <button type="button" className="ge-btn ge-btn-small" onClick={actions.onContinue}><Play size={14} strokeWidth={1.5} aria-hidden="true" />{over ? 'Continue' : 'Try again'}</button>}</div>;
}
export function Stats({ file }: { file: Pick<AgentFileChange, 'additions' | 'deletions'> }) { return <span className="agent-stats"><b>+{file.additions}</b> <i>−{file.deletions}</i></span>; }
export function Diff({ file, limit = DIFF_LINES }: { file: AgentFileChange; limit?: number }) {
  const rows = useMemo(() => diffRows(file), [file]), [shown, setShown] = useState(limit);
  if (!rows.length) return <p className="agent-quiet agent-diff-none">{file.binary ? 'This file is not text, so its change cannot be shown.' : file.change === 'delete' ? 'The file was deleted.' : file.movedTo ? 'The file has a new name only.' : 'The engine gave no text for this change.'}</p>;
  return <div className="agent-diff" tabIndex={0} role="group" aria-label={`Changed lines of ${file.path}`}>
    {rows.slice(0, shown).map((row, index) => <div key={index} data-line={row.kind === 'same' ? undefined : row.kind}>{row.text || ' '}</div>)}
    {rows.length > shown && <button type="button" className="agent-more" onClick={() => setShown(value => value + DIFF_MORE)}>Show {count(Math.min(DIFF_MORE, rows.length - shown), 'more line')}</button>}
  </div>;
}
const changeWord = (file: AgentFileChange) => file.movedTo ? `${file.path} to ${file.movedTo}` : file.path;

function FileCard({ file, actions }: { file: AgentFileChange; actions: ChatActions }) {
  return <section className="ge-card agent-file" aria-label={`Change of ${file.path}`}>
    <header title={changeWord(file)}><strong>{fileName(file.movedTo ?? file.path)}</strong>{file.change !== 'update' && <span className="agent-quiet">{file.change === 'add' ? 'New file' : 'Deleted'}</span>}<Stats file={file} /></header>
    <Diff file={file} />
    <footer><button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={actions.busy} onClick={() => actions.onDecide('keep', [file])}>Keep it</button>
      <button type="button" className="ge-btn ge-btn-small" disabled={actions.busy} onClick={() => actions.onDecide('undo', [file])}>Undo</button>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => actions.onAskChange(file)}>Ask for a change</button></footer>
  </section>;
}
function Changes({ item, actions }: { item: Extract<AgentItem, { kind: 'fileChange' }>; actions: ChatActions }) {
  if (item.decision !== 'open') return <div className="agent-settled">{item.files.map(file => <p key={file.path}>{item.decision === 'kept' ? <Check size={15} strokeWidth={1.5} /> : <RotateCcw size={15} strokeWidth={1.5} />}{item.decision === 'kept' ? 'You kept' : item.decision === 'undone' ? 'You undid' : 'Changed again later:'} {file.path}<Stats file={file} /></p>)}</div>;
  const rest = item.files.length - 3;
  return <div className="agent-files">{item.files.slice(0, rest > 0 ? 2 : 3).map(file => <FileCard key={file.path} file={file} actions={actions} />)}
    {rest > 0 && <button type="button" className="ge-btn" onClick={actions.onReview}>Review all {item.files.length} files</button>}</div>;
}

/** A request of the engine. The answer belongs to this one request; text in a file or a result can never press it. */
export function Request({ item, actions }: { item: Extract<AgentItem, { kind: 'approval' }>; actions: ChatActions }) {
  const command = item.request === 'command', place = item.place === 'copy' ? 'its copy' : 'your project', waits = item.state === 'pending';
  const settled = item.state === 'approved' ? item.byRule ? 'Allowed by your "Always here" for this chat.' : 'You said yes.' : item.state === 'declined' ? 'You said no.' : 'No answer came in time. It did not happen.';
  return <div className="ge-card agent-request" data-state={item.state} role="group" aria-label={item.title}>
    <div>
      {item.detail && <code>{item.detail}</code>}
      <p>{command ? `${actions.name} wants to run this in ${place}.` : item.request === 'fileChange' ? `${actions.name} wants to change ${item.files?.length ? count(item.files.length, 'file') : 'a file'} in ${place}.` : `${actions.name} wants to search this folder.`}</p>
      {item.reason && <p className="agent-quiet">It says why: {item.reason}</p>}
      {waits && item.expiresAt && <p className="agent-quiet">{answerBy(item.expiresAt)}</p>}
    </div>
    {waits ? <div className="agent-request-buttons">
      <button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={() => actions.onReply(item, { decision: 'approve' })}>{command ? 'Run once' : 'Yes, once'}</button>
      {item.always && <button type="button" className="ge-btn ge-btn-small" title="This exact command, in this chat only, until the app closes" onClick={() => actions.onReply(item, { decision: 'always' })}>Always here</button>}
      <button type="button" className="ge-btn ge-btn-small" onClick={() => actions.onReply(item, { decision: 'decline' })}>No</button>
    </div> : <p className="agent-request-done">{settled}</p>}
    {waits && item.files?.map(file => <div className="agent-request-file" key={file.path}><header><strong>{changeWord(file)}</strong><Stats file={file} /></header><Diff file={file} /></div>)}
  </div>;
}

function Question({ item, actions }: { item: Extract<AgentItem, { kind: 'question' }>; actions: ChatActions }) {
  const [answers, setAnswers] = useState<Record<string, string[]>>({}), [own, setOwn] = useState<Record<string, string>>({});
  const waits = item.state === 'pending', complete = item.questions.every(question => answers[question.id]?.length || own[question.id]?.trim());
  return <div className="ge-card agent-question" role="group" aria-label={`Question from ${actions.name}`}>
    {item.questions.map(question => <fieldset key={question.id} disabled={!waits}>
      <legend>{question.question}</legend>
      <div className="agent-options">{question.options.map(option => { const chosen = answers[question.id]?.includes(option.label) ?? false;
        return <button type="button" key={option.label} aria-pressed={chosen} onClick={() => setAnswers(current => ({ ...current, [question.id]: question.multiple ? chosen ? current[question.id].filter(value => value !== option.label) : [...(current[question.id] || []), option.label] : [option.label] }))}><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</button>; })}</div>
      {question.custom && waits && <label className="ge-field"><input aria-label={`Your own answer: ${question.question}`} type={question.secret ? 'password' : 'text'} placeholder="Or type your own answer" value={own[question.id] || ''} onChange={event => setOwn(current => ({ ...current, [question.id]: event.target.value }))} /></label>}
    </fieldset>)}
    {waits ? <footer><button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={!complete} onClick={() => actions.onReply(item, { answers: Object.fromEntries(item.questions.map(question => [question.id, own[question.id]?.trim() ? [own[question.id].trim()] : answers[question.id] || []])) })}>Send the answer</button>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => actions.onReply(item, { dismiss: true })}>Skip</button></footer> : <p className="agent-quiet">{item.state === 'answered' ? 'You answered.' : 'Skipped.'}</p>}
  </div>;
}

/** Seconds that pass, for the one row that works now. One timer; none when nothing works. */
function useClock(running: boolean, every = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!running) return; let timer = setTimeout(function tick() { setNow(Date.now()); timer = setTimeout(tick, every); }, every); return () => clearTimeout(timer); }, [running, every]);
  return now;
}
export { useClock };
function Line({ line }: { line: StepLine }) { const Icon = ICONS[line.icon]; return <><Icon size={16} strokeWidth={1.5} aria-hidden="true" /><span data-tone={line.tone}>{line.text}{line.note && <small>{line.note}</small>}</span></>; }
function StepDetail({ item }: { item: AgentItem }) {
  if (item.kind === 'reasoning') return <p>{item.text}</p>;
  if (item.kind === 'plan') return <ol className="agent-plan">{item.steps.map((step, index) => <li key={index} data-status={step.status}>{step.status === 'completed' ? <Check size={14} aria-hidden="true" /> : <Circle size={14} strokeWidth={1.5} aria-hidden="true" />}<span>{step.step}</span><span className="sr-only">{step.status === 'completed' ? ' (done)' : step.status === 'inProgress' ? ' (now)' : ' (later)'}</span></li>)}</ol>;
  if (item.kind === 'fileChange') return <>{item.files.map(file => <div key={file.path}><p>{file.path} <Stats file={file} /></p><Diff file={file} /></div>)}</>;
  if (item.kind === 'command') return <pre>{`% ${plainCommand(item.command)}\n`}{item.output}{item.tail !== undefined && <>{`\n(${item.omitted?.toLocaleString('en-US')} characters are left out here)\n`}{item.tail}</>}</pre>;
  return null;
}
const hasDetail = (item: AgentItem) => item.kind === 'reasoning' ? Boolean(item.text) : item.kind === 'plan' || item.kind === 'fileChange' || item.kind === 'command';
function Work({ block, transcript, running }: { block: AgentBlock; transcript: Transcript; running: boolean }) {
  const [open, setOpen] = useState(false), [step, setStep] = useState<string | null>(null), now = useClock(running);
  const { run } = transcript, mine = running || Boolean(block.turnId) && run.turnId === block.turnId;
  const lines = useMemo(() => workLines(block.items), [block]), last = block.items.at(-1)!;
  const asked = transcript.items.get(`user:${block.turnId}`), kept = asked?.kind === 'user' ? asked.tookMs : undefined;
  const took = kept !== undefined && !running ? kept : mine && run.startedAt ? (running ? now : run.endedAt ?? now) - run.startedAt : undefined;
  return <div className="agent-work">
    <button type="button" className="agent-work-head" aria-expanded={open} onClick={() => setOpen(value => !value)}>{running ? took === undefined ? 'Working' : `Working for ${duration(took)}` : took === undefined ? count(block.items.length, 'step') : `Worked for ${duration(took)}`}<ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" /></button>
    {open ? <ul>{block.items.map(item => <li key={item.id}>{hasDetail(item) ? <button type="button" aria-expanded={step === item.id} onClick={() => setStep(value => value === item.id ? null : item.id)}><Line line={stepOf(item)} /></button> : <div><Line line={stepOf(item)} /></div>}
      {step === item.id && <div className="agent-step-detail"><StepDetail item={item} /></div>}</li>)}</ul>
      : <ul>{lines.map((line, index) => <li key={index}><div><Line line={line} /></div></li>)}{running && 'state' in last && last.state === 'running' && <li data-now><div><Line line={stepOf(last)} /></div></li>}</ul>}
  </div>;
}

function User({ item, actions }: { item: Extract<AgentItem, { kind: 'user' }>; actions: ChatActions }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null) return <form className="agent-user-edit ge-composer" onSubmit={event => { event.preventDefault(); if (draft.trim()) { actions.onEdit?.(item.id, draft.trim()); setDraft(null); } }}>
    <textarea autoFocus aria-label="Change your message" value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setDraft(null); } }} />
    <p className="agent-quiet">The chat goes back to this message. Changed files stay as they are.</p>
    <footer><button type="submit" className="ge-btn ge-btn-small ge-btn-primary" disabled={!draft.trim()}>Send again</button><button type="button" className="ge-btn ge-btn-small" onClick={() => setDraft(null)}>Cancel</button></footer>
  </form>;
  return <div className="agent-user"><div className="agent-user-message">
    {actions.onEdit && !actions.busy && <button type="button" className="agent-row-act" aria-label="Change and send again" title="Change and send again" onClick={() => setDraft(item.text)}><Pencil size={14} strokeWidth={1.5} /></button>}
    <p>{item.text}</p></div>{item.files?.length ? <small>{item.files.join(', ')}</small> : null}</div>;
}
function Answer({ text, truncated, done }: { text: string; truncated?: boolean; done: boolean }) {
  const [copied, setCopied] = useState(false), root = useRef<HTMLDivElement>(null);
  const copy = () => { void root.current?.ownerDocument.defaultView?.navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }, () => undefined); };
  return <div className="agent-answer" ref={root}><SafeMarkdown>{text}</SafeMarkdown>{truncated && <p className="agent-quiet">The rest of this answer is too long for this view. The engine keeps all of it.</p>}
    {done && <button type="button" className="agent-row-act" aria-label={copied ? 'Copied' : 'Copy the answer'} title={copied ? 'Copied' : 'Copy the answer'} onClick={copy}>{copied ? <CopyCheck size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}</button>}</div>;
}

type RowProps = { block: AgentBlock; actions: ChatActions; transcript?: Transcript; running: boolean; observer: ResizeObserver | null };
/** `transcript` is given to work rows only, so the other rows are not drawn again while an answer streams. */
const Row = memo(function Row({ block, actions, transcript, running, observer }: RowProps) {
  const element = useRef<HTMLDivElement>(null), item = block.items[0];
  useLayoutEffect(() => { const node = element.current; if (!node || !observer) return; observer.observe(node); return () => observer.unobserve(node); }, [observer]);
  const content = block.kind === 'work' ? <Work block={block} transcript={transcript!} running={running} />
    : item.kind === 'user' ? <User item={item} actions={actions} />
    : item.kind === 'assistant' ? <Answer text={item.text} truncated={item.truncated} done={item.state === 'completed'} />
    : item.kind === 'plan' ? <section className="ge-card agent-plan-card" aria-label="Plan"><h3>Plan</h3><SafeMarkdown>{item.text}</SafeMarkdown></section>
    : item.kind === 'fileChange' ? <Changes item={item} actions={actions} />
    : item.kind === 'approval' ? <Request item={item} actions={actions} />
    : item.kind === 'question' ? <Question item={item} actions={actions} />
    : item.kind === 'notice' ? <p className="agent-notice" data-tone={item.tone} role={item.tone === 'error' ? 'alert' : undefined}>{item.text === 'Context compacted.' ? 'The chat was shortened to free context.' : item.text}</p> : null;
  return <div ref={element} data-item-id={block.key} className="agent-row" data-kind={block.kind}>{content}</div>;
});

/** Windowed log: rows outside the viewport plus MARGIN are not mounted. Heights are measured once per change with one
 * shared ResizeObserver. While the reader is at the bottom, new output keeps the view there. */
export default function AgentTranscript({ transcript, actions, empty, label, older }: { transcript: Transcript; actions: ChatActions; empty: React.ReactNode; label: string; older?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null), heights = useRef(new Map<string, number>()), pinned = useRef(true), frame = useRef(0), known = useRef(new Map<string, AgentBlock>());
  const [measured, setMeasured] = useState(0), [view, setView] = useState({ top: 0, height: 800 });
  const observer = useMemo(() => typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
    let changed = false;
    for (const entry of entries) { const node = entry.target as HTMLElement, id = node.dataset.itemId, height = Math.round(node.offsetHeight); if (id && height && heights.current.get(id) !== height) { heights.current.set(id, height); changed = true; } }
    if (changed && !frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; setMeasured(value => value + 1); });
  }) : null, []);
  useEffect(() => () => { observer?.disconnect(); cancelAnimationFrame(frame.current); }, [observer]);
  const blocks = useMemo(() => { const next = blocksOf(transcript, known.current); known.current = new Map(next.map(block => [block.key, block])); return next; }, [transcript]);
  const offsets = useMemo(() => { const result = new Float64Array(blocks.length + 1); for (let index = 0; index < blocks.length; index++) result[index + 1] = result[index] + (heights.current.get(blocks[index].key) ?? ESTIMATE); return result; }, [blocks, measured]);
  const total = offsets[blocks.length] || 0;
  let start = 0;
  { let low = 0, high = blocks.length; const target = view.top - MARGIN; while (low < high) { const middle = (low + high) >> 1; if (offsets[middle + 1] < target) low = middle + 1; else high = middle; } start = low; }
  let end = start;
  while (end < blocks.length && offsets[end] < view.top + view.height + MARGIN) end++;
  useLayoutEffect(() => { const element = scroller.current; if (element && pinned.current) element.scrollTop = element.scrollHeight; });
  useEffect(() => {
    const element = scroller.current; if (!element) return;
    const update = () => { pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48; setView(current => current.top === element.scrollTop && current.height === element.clientHeight ? current : { top: element.scrollTop, height: element.clientHeight }); };
    update(); element.addEventListener('scroll', update, { passive: true });
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null; resize?.observe(element);
    return () => { element.removeEventListener('scroll', update); resize?.disconnect(); };
  }, []);
  const { run } = transcript, working = run.state === 'running', lastWork = blocks.filter(block => block.kind === 'work').at(-1);
  return <div ref={scroller} className="agent-transcript" role="log" aria-label={label} aria-live="polite" aria-relevant="additions">
    {(older || transcript.dropped > 0) && blocks.length > 0 && <p className="agent-quiet agent-older">Older messages of this chat are not shown here. The engine still knows them.</p>}
    {blocks.length ? <div className="agent-rows" style={{ paddingTop: offsets[start], paddingBottom: Math.max(0, total - offsets[end]) }}>
      {blocks.slice(start, end).map(block => <Row key={block.key} block={block} actions={actions} observer={observer} running={working && block === lastWork && (block.turnId ?? run.turnId) === run.turnId} {...(block.kind === 'work' ? { transcript } : {})} />)}
    </div> : empty}
    {working && ['user', 'fileChange', 'notice', 'plan'].includes(blocks.at(-1)?.kind ?? '') && <p className="agent-quiet agent-waiting" role="status">Working</p>}
    {!working && blocks.length > 0 && run.state === 'failed' && run.limitUntil !== undefined && <Limit until={run.limitUntil} actions={actions} />}
    {!working && blocks.length > 0 && run.limitUntil === undefined && (run.state === 'interrupted' || run.state === 'failed') && <div className="agent-ended"><span>{run.state === 'interrupted' ? 'You stopped it.' : run.error ? `It stopped: ${run.error}` : 'It stopped by a fault.'}</span><button type="button" className="ge-btn ge-btn-small" onClick={actions.onContinue}><Play size={14} strokeWidth={1.5} aria-hidden="true" />Continue</button></div>}
  </div>;
}
