import {useAppStore} from '../../../../store/useAppStore';
import CatalogModelControl from './CatalogModelControl';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bot, Plus, RefreshCw, X } from 'lucide-react';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import type { ResearchProvider, ResearchRunRequest } from '../../../../shared/externalResearch';
import type { SavedResearchConversation } from '../../../../shared/researchConversations';
import type { AutomationCreateInput, AutomationReceipt, AutomationSchedule, ResearchAutomationTaskDto } from '../../server/research/automationStore';
import { researchClient, type ResearchEnginesResponse } from './researchClient';
import { conversationClient } from './conversationClient';
import { automationClient, type AutomationClient } from './automationClient';
import {failedRuns,type FailedRun} from './automationFailures';
import DictationControl from '../../../../components/ai/DictationControl';
import { appendDictation } from '../../../../shared/dictation';
import { askFirst } from '../../../../shared/ui/askFirst';
import DateField from '../../../../components/ui/DateField';

type Tab = 'delegates' | 'schedules';
type Props = { client?: AutomationClient; initialOpen?: boolean;
  /** The panel as a place of its own, without a button or a drawer (Intel Search, 20 Dec 2026). It stays mounted while
   * another place is in front, so a question that is being written is kept. */
  page?: 'shown' | 'hidden' };

const utcToday = () => new Date().toISOString().slice(0, 10);
/** A daily time in UTC as the clock on this computer shows it today. */
const localClock = (utc: string) => { const [hours, minutes] = utc.split(':').map(Number), at = new Date(); at.setUTCHours(hours || 0, minutes || 0, 0, 0); return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
const localDateTimeMinimum = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const uuid = () => {
  if (!globalThis.crypto?.randomUUID) throw new Error('A secure request ID is unavailable in this browser.');
  return globalThis.crypto.randomUUID();
};
const readyEngines = (value: ResearchEnginesResponse | null) => value?.engines.filter((engine) => engine.installed && engine.authenticated && !engine.disabled) ?? [];
const formatTime = (value: string | null | undefined) => value ? new Date(value).toLocaleString() : '—';
const isTerminal = (task: ResearchAutomationTaskDto) => ['completed', 'failed', 'cancelled', 'expired'].includes(task.status);

function Receipt({ receipt }: { receipt: AutomationReceipt }) {
  return <li className="automation-receipt" data-state={receipt.status}>
    <div className="automation-receipt-heading"><span className="automation-state" data-state={receipt.status}>{receipt.status}</span><time dateTime={receipt.finishedAt}>{formatTime(receipt.finishedAt)}</time></div>
    <p className="automation-receipt-question">{receipt.question}</p>
    {receipt.error && <p className="automation-receipt-error">{receipt.error}</p>}
    {receipt.answer && <p className="automation-receipt-answer">{receipt.answer}</p>}
    {receipt.citations.length > 0 && <p className="automation-receipt-meta">{receipt.citations.length} cited source{receipt.citations.length === 1 ? '' : 's'}: {receipt.citations.map((item) => `${item.provider.toUpperCase()} · ${item.title}`).join(' · ')}</p>}
    {receipt.traces.length > 0 && <details><summary>Tool trace · {receipt.traces.length}</summary><ul>{receipt.traces.map((trace) => <li key={trace.id}><strong>{trace.tool}</strong> · {trace.summary}{trace.error ? ` · ${trace.error}` : ''}</li>)}</ul></details>}
  </li>;
}

function TaskCard({ task, onAction, busy }: { task: ResearchAutomationTaskDto; onAction(id: string, action: 'pause' | 'resume' | 'cancel'): void; busy: boolean }) {
  return <article className="automation-task" data-state={task.status}>
    <header className="automation-task-header">
      <div><span className="automation-task-kind">{task.kind === 'delegation' ? 'Questions' : task.schedule.type === 'once' ? 'Once' : task.schedule.type === 'daily' ? 'Every day' : 'At an interval'}</span><h4>{task.title}</h4></div>
      <span className="automation-state" data-state={task.status}>{task.status}</span>
    </header>
    <p className="automation-task-question">{task.kind === 'delegation' ? `${task.questions.length} question${task.questions.length === 1 ? '' : 's'}` : task.request.question}</p>
    <div className="automation-task-meta">
      <span>{task.request.scope.providers.length ? `Reads ${task.request.scope.providers.map((provider) => provider === 'gmail' ? 'Gmail' : provider === 'x' ? 'X' : provider).join(' and ')}` : 'No private sources'}</span>
      <span>{task.status === 'running' ? 'Running now' : task.status === 'active' ? `Next: ${formatTime(task.nextRunAt)}` : `Permission ended: ${formatTime(task.consent.expiresAt)}`}</span>
    </div>
    {task.runHistory.length > 0 && <details className="automation-history" open={task.status === 'running'}>
      <summary>{task.runHistory.length === 1 ? '1 run' : `Last ${task.runHistory.length} runs`}</summary>
      <ol>{[...task.runHistory].reverse().map((receipt) => <Receipt key={receipt.id} receipt={receipt} />)}</ol>
    </details>}
    <footer className="automation-task-actions">
      {task.kind === 'schedule' && task.status === 'active' && <button type="button" disabled={busy} onClick={() => onAction(task.id, 'pause')}>Pause</button>}
      {task.kind === 'schedule' && task.status === 'paused' && <button type="button" disabled={busy} onClick={() => onAction(task.id, 'resume')}>Resume</button>}
      {!isTerminal(task) && <button type="button" className="automation-cancel" disabled={busy} onClick={() => onAction(task.id, 'cancel')}>Cancel</button>}
    </footer>
  </article>;
}

export default function AutomationPanel({ client = automationClient, initialOpen = false, page }: Props) {
  const [drawerOpen, setOpen] = useState(initialOpen), open = page ? page === 'shown' : drawerOpen;
  const drawerRef = useRef<HTMLElement>(null);
  const [drawerPlacement, setDrawerPlacement] = useState({ top: 8, left: 8, width: 420, maxHeight: 600 });
  const [tab, setTab] = useState<Tab>('delegates');
  const [tasks, setTasks] = useState<ResearchAutomationTaskDto[]>([]);
  const [conversations, setConversations] = useState<SavedResearchConversation[]>([]);
  const [researchSnapshot, setResearchSnapshot] = useState<ResearchEnginesResponse | null>(null);
  const [conversationId, setConversationId] = useState('');
  const [engineId, setEngineId] = useState('');
  const [modelId, setModelId] = useState('');
  const [effort, setEffort] = useState('');
  const [providers, setProviders] = useState<ResearchProvider[]>([]);
  const [gmailLabel, setGmailLabel] = useState('');
  const [dateFrom, setDateFrom] = useState(utcToday);
  const [dateTo, setDateTo] = useState(utcToday);
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState(['']);
  const [scheduleQuestion, setScheduleQuestion] = useState('');
  const [dictating, setDictating] = useState(false);
  const [scheduleType, setScheduleType] = useState<AutomationSchedule['type']>('once');
  const [onceAt, setOnceAt] = useState(localDateTimeMinimum);
  const [dailyAt, setDailyAt] = useState('09:00');
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [consentDays, setConsentDays] = useState(1);
  const [processingConsent, setProcessingConsent] = useState(false);
  const [loading, setLoading] = useState(false), [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Intent-loading replaces the lightweight trigger once. Restore the same
  // keyboard focus that an ordinary click on the already-loaded trigger keeps.
  useLayoutEffect(() => { if (initialOpen) triggerRef.current?.focus(); }, [initialOpen]);
  const requestEpochRef = useRef(0);
  const refreshSequenceRef = useRef(0);
  const refreshControllerRef = useRef<AbortController | null>(null);
  const controllersRef = useRef(new Set<AbortController>());

  const abortRequests = useCallback(() => {
    requestEpochRef.current += 1;
    refreshSequenceRef.current += 1;
    for (const controller of controllersRef.current) controller.abort();
    controllersRef.current.clear();
    refreshControllerRef.current = null;
  }, []);

  const startRequest = useCallback(() => {
    const controller = new AbortController();
    const epoch = requestEpochRef.current;
    controllersRef.current.add(controller);
    return {
      controller,
      isCurrent: () => epoch === requestEpochRef.current && !controller.signal.aborted,
      release: () => {
        controllersRef.current.delete(controller);
        if (refreshControllerRef.current === controller) refreshControllerRef.current = null;
      },
    };
  }, []);

  const engines = useMemo(() => readyEngines(researchSnapshot), [researchSnapshot]);
  const selectedEngine = engines.find((engine) => engine.id === engineId) ?? engines[0];
  const selectedModel = selectedEngine?.models.find((model) => model.id === modelId) ?? selectedEngine?.models[0];
  const gmailLabels = researchSnapshot?.scope.gmail.labelIds ?? [];
  const canUseGmail = researchSnapshot?.scope.gmail.granted === true && gmailLabels.length > 0;
  const canUseX = researchSnapshot?.scope.x.granted === true;
  const selectedChat = conversations.find((chat) => chat.id === conversationId);

  const refresh = useCallback(async () => {
    refreshControllerRef.current?.abort();
    const owner = startRequest();
    const sequence = ++refreshSequenceRef.current;
    refreshControllerRef.current = owner.controller;
    setLoading(true); setError('');
    try {
      const [nextTasks, chats, enginesStatus] = await Promise.all([
        client.list(owner.controller.signal), conversationClient.list(owner.controller.signal), researchClient.getEngines(owner.controller.signal),
      ]);
      if (!owner.isCurrent() || sequence !== refreshSequenceRef.current) return;
      setTasks(nextTasks);
      setConversations(chats.conversations);
      setResearchSnapshot(enginesStatus);
      setConversationId((current) => current || chats.conversations[0]?.id || '');
      const usable = readyEngines(enginesStatus);
      setEngineId((current) => usable.some((engine) => engine.id === current) ? current : usable[0]?.id || '');
    } catch (caught) {
      if (owner.isCurrent() && sequence === refreshSequenceRef.current) setError(caught instanceof Error ? caught.message : 'Automations could not be refreshed.');
    } finally {
      owner.release();
      if (owner.isCurrent() && sequence === refreshSequenceRef.current) setLoading(false);
    }
  }, [client, startRequest]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    return abortRequests;
  }, [open, refresh, abortRequests]);

  const ownerWindow = useOwnerWindow();
  useLayoutEffect(() => {
    if (!open || page) return;
    const placeDrawer = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const triggerRect = trigger.getBoundingClientRect();
      const researchPanel = trigger.closest('.research-panel') || trigger.closest('.window-body');
      const panelRect = researchPanel?.getBoundingClientRect();
      const bounds = panelRect && panelRect.width > 0 && panelRect.height > 0
        ? panelRect
        : { left: 0, right: ownerWindow.innerWidth, top: 0, bottom: ownerWindow.innerHeight, width: ownerWindow.innerWidth, height: ownerWindow.innerHeight };
      const inset = Math.min(8, bounds.width / 2, bounds.height / 2);
      const width = Math.max(1, Math.min(420, bounds.width - inset * 2));
      let left = Math.max(bounds.left + inset, Math.min(triggerRect.right - width, bounds.right - inset - width));
      let top = Math.max(bounds.top + inset, triggerRect.bottom + 8);
      let maxHeight = Math.min(ownerWindow.innerHeight * 0.78, bounds.bottom - inset - top);
      if (maxHeight < 180) {
        top = bounds.top + inset;
        maxHeight = Math.min(ownerWindow.innerHeight * 0.78, bounds.bottom - inset * 2);
      }
      // A fixed element is placed from its frame: in a window that is the window's body, not the screen's corner.
      const drawer = drawerRef.current, drawn = drawer?.getBoundingClientRect(), style = drawer && ownerWindow.getComputedStyle(drawer);
      if (drawn && style) { left -= drawn.left - parseFloat(style.left); top -= drawn.top - parseFloat(style.top); }
      setDrawerPlacement({ top, left, width, maxHeight: Math.max(120, maxHeight) });
    };
    placeDrawer();
    ownerWindow.addEventListener('resize', placeDrawer);
    ownerWindow.addEventListener('scroll', placeDrawer, true);
    return () => {
      ownerWindow.removeEventListener('resize', placeDrawer);
      ownerWindow.removeEventListener('scroll', placeDrawer, true);
    };
  }, [open, page, ownerWindow]);

  useEffect(() => {
    if (!selectedEngine?.models.some((model) => model.id === modelId)) setModelId(selectedEngine?.models[0]?.id || '');
  }, [selectedEngine, modelId]);
  useEffect(() => {
    if (!selectedModel?.efforts.includes(effort)) setEffort(selectedModel?.defaultEffort || selectedModel?.efforts[0] || '');
  }, [selectedModel, effort]);
  useEffect(() => { if (!gmailLabels.includes(gmailLabel)) setGmailLabel(gmailLabels[0] || ''); }, [gmailLabel, gmailLabels.join('\u0000')]);

  const updateProvider = (provider: ResearchProvider, checked: boolean) => {
    setProviders((current) => checked ? [...new Set([...current, provider])] : current.filter((item) => item !== provider));
  };

  const baseRequest = (question: string): ResearchRunRequest => {
    if (!selectedChat) throw new Error('Choose a saved chat for grouping.');
    if (!selectedEngine || !selectedModel) throw new Error('Choose an installed, signed-in research engine and model.');
    if (providers.includes('gmail') && (!canUseGmail || !gmailLabel)) throw new Error('Allow Gmail and choose a label in External Apps first.');
    if (providers.includes('x') && !canUseX) throw new Error('Allow X in External Apps first.');
    const from = Date.parse(`${dateFrom}T00:00:00Z`), until = Date.parse(`${dateTo}T00:00:00Z`) + 86_400_000;
    if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until || until - from > 31 * 86_400_000) throw new Error('Choose a valid date range of at most 31 days.');
    return {
      conversationId: selectedChat.id,
      requestKey: uuid(),
      engine: selectedEngine.id,
      model: selectedModel.id,
      ...(effort ? { effort } : {}),
      question,
      scope: {
        providers: providers.slice(),
        ...(providers.includes('gmail') ? { gmailLabel } : {}),
        dateFrom, dateTo, allowExternalProcessing: true,
      },
    };
  };

  const createTask = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setNotice('');
    if (!processingConsent) { setError('Allow the prompt to be sent before you start.'); return; }
    if (!selectedChat) { setError('Choose a saved chat for grouping.'); return; }
    let owner: ReturnType<typeof startRequest> | undefined;
    try {
      const consentDurationHours = consentDays * 24;
      let input: AutomationCreateInput;
      if (tab === 'delegates') {
        const childQuestions = questions.map((question) => question.trim()).filter(Boolean);
        if (!childQuestions.length || childQuestions.length > 3) throw new Error('Add one to three independent research questions.');
        input = { kind: 'delegation', ...(title.trim() ? { title: title.trim() } : {}), request: baseRequest(childQuestions[0]), questions: childQuestions, consentConfirmed: true, consentDurationHours };
      } else {
        const taskQuestion = scheduleQuestion.trim();
        if (!taskQuestion) throw new Error('Enter the question this schedule should research.');
        let schedule: AutomationSchedule;
        if (scheduleType === 'once') {
          if (!onceAt) throw new Error('Choose a future run time.');
          schedule = { type: 'once', runAt: new Date(onceAt).toISOString() };
        } else if (scheduleType === 'daily') schedule = { type: 'daily', timeUtc: dailyAt };
        else schedule = { type: 'interval', intervalMinutes: Number(intervalMinutes) };
        input = { kind: 'schedule', ...(title.trim() ? { title: title.trim() } : {}), request: baseRequest(taskQuestion), schedule, consentConfirmed: true, consentDurationHours };
      }
      owner = startRequest();
      setLoading(true); setCreating(true);
      try {
        const created = await client.create(input, owner.controller.signal);
        if (!owner.isCurrent()) return;
        setTasks((current) => [created, ...current.filter((task) => task.id !== created.id)]);
        setTitle(''); setQuestions(['']); setScheduleQuestion(''); setProcessingConsent(false);
        setNotice(tab === 'delegates' ? 'The questions are in the queue. They run one after the other while God\'s Eye is open.' : 'Schedule saved. It runs while God\'s Eye is open and the permission lasts.');
      } finally {
        owner.release();
        setCreating(false);
        if (owner.isCurrent()) setLoading(false);
      }
    } catch (caught) { if (!owner || owner.isCurrent()) setError(caught instanceof Error ? caught.message : 'Automation could not be created.'); }
  };

  const taskAction = async (id: string, action: 'pause' | 'resume' | 'cancel') => {
    if (action === 'cancel' && !await askFirst({ near: triggerRef.current, title: 'Cancel this automation?', detail: 'A research call that runs now stops too.', yes: 'Cancel automation', no: 'Keep it', danger: true })) return;
    const owner = startRequest();
    setBusyId(id); setError(''); setNotice('');
    try {
      const task = action === 'cancel' ? await client.cancel(id, owner.controller.signal) : await client.setAction(id, action, owner.controller.signal);
      if (!owner.isCurrent()) return;
      setTasks((current) => current.map((item) => item.id === id ? task : item));
    } catch (caught) { if (owner.isCurrent()) setError(caught instanceof Error ? caught.message : 'Automation state could not be updated.'); }
    finally { owner.release(); if (owner.isCurrent()) setBusyId(''); }
  };

  const closeDrawer = () => {
    abortRequests(); setLoading(false); setBusyId(''); setOpen(false); setError(''); setNotice('');
  };
  useEffect(() => {
    if (!open || page) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      abortRequests(); setLoading(false); setBusyId(''); setOpen(false); setError(''); setNotice('');
      triggerRef.current?.focus();
    };
    // Capture on window before ResearchPanel's React handler can consume Escape.
    ownerWindow.addEventListener('keydown', closeOnEscape, true);
    return () => ownerWindow.removeEventListener('keydown', closeOnEscape, true);
  }, [open, page, abortRequests, ownerWindow]);
  const toggleDrawer = () => {
    if (open) closeDrawer();
    else { setOpen(true); setError(''); setNotice(''); }
  };

  const tasksForTab = tasks.filter((task) => task.kind === (tab === 'delegates' ? 'delegation' : 'schedule'));
  const failures = failedRuns(tasks);
  // Fills the form only. Running still needs the operator's consent and Save, so nothing is sent twice by accident.
  const askAgain = (run: FailedRun) => {
    setTab(run.kind === 'delegation' ? 'delegates' : 'schedules');
    if (run.kind === 'delegation') setQuestions([run.question]);
    else setScheduleQuestion(run.question);
    setProcessingConsent(false);
    setNotice('Question filled in below. Review it, then confirm to run it again.');
  };
  return <div className="automation-panel" data-open={open} data-page={page}>
    {!page && <button ref={triggerRef} type="button" className="automation-trigger" aria-label="Tasks and schedules" aria-expanded={open} aria-controls="research-automations-drawer" onClick={toggleDrawer} title="Tasks & schedules"><Bot size={16} aria-hidden="true" /><span className="automation-trigger-label">Tasks</span>{tasks.some((task) => task.status === 'running') && <span className="automation-live-dot" aria-label="A worker is running" />}</button>}
    {(open || page) && <section ref={drawerRef} id="research-automations-drawer" className={page ? 'automation-page' : 'automation-drawer'} hidden={!open} aria-label="Research automations" style={page ? undefined : { top: `${drawerPlacement.top}px`, left: `${drawerPlacement.left}px`, width: `min(420px, ${drawerPlacement.width}px)`, maxHeight: `${drawerPlacement.maxHeight}px` }}>
      <header className="automation-drawer-header"><div><h3>Tasks &amp; schedules</h3></div><button type="button" onClick={() => void refresh()} aria-label="Refresh automations" disabled={loading}><RefreshCw size={14} className={loading ? 'automation-spin' : ''} /></button>{!page && <button type="button" onClick={closeDrawer} aria-label="Close automations"><X size={15} /></button>}</header>
      <p className="automation-policy-note">A run reads your question and the sources you allow, not this chat. Schedules run while God's Eye is open.</p>
      <div className="automation-tabs ge-tabs" role="tablist" aria-label="Automation type">
        <button type="button" role="tab" className="ge-tab" aria-selected={tab === 'delegates'} onClick={() => { setTab('delegates'); setProcessingConsent(false); }}>Questions</button>
        <button type="button" role="tab" className="ge-tab" aria-selected={tab === 'schedules'} onClick={() => { setTab('schedules'); setProcessingConsent(false); }}>Schedules</button>
      </div>
      <div className="automation-drawer-scroll">
        {failures.length > 0 && <section className="automation-failures" aria-label="Failed runs">
          <h4>Failed runs <span>{failures.length}</span></h4>
          <ul>{failures.map((run) => <li key={run.id}>
            <div><strong title={run.question}>{run.question}</strong><small>{run.taskTitle} · {formatTime(run.finishedAt)}{run.steps ? ` · ${run.steps} step${run.steps === 1 ? '' : 's'}` : ''}{run.sources ? ` · ${run.sources} source${run.sources === 1 ? '' : 's'}` : ''}</small><p>{run.error}</p></div>
            <button type="button" className="ge-btn ge-btn-small" onClick={() => askAgain(run)}>Ask again</button>
          </li>)}</ul>
        </section>}
        <form className="automation-create" onSubmit={(event) => { if (dictating) { event.preventDefault(); return; } void createTask(event); }}>
          <label>Saved chat group<select value={conversationId} onChange={(event) => setConversationId(event.target.value)} disabled={loading || !conversations.length} required>
            <option value="">{conversations.length ? 'Choose saved chat' : loading ? 'Reading your chats…' : error ? 'Your chats could not be read' : 'No saved chats found'}</option>
            {conversations.map((chat) => <option key={chat.id} value={chat.id}>{chat.title}</option>)}
          </select></label>
          {!conversations.length && !loading && !error && <p className="automation-inline-note">Save a chat in Intel Search first; it only groups runs and is not read or changed.</p>}
          <label>Name<input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={tab === 'delegates' ? 'e.g. Port status follow-ups' : 'e.g. Daily market pulse'} /></label>

          {tab === 'delegates' ? <div className="automation-question-list">
            {questions.map((question, index) => <div key={index} className="automation-question"><label>{questions.length > 1 ? `Question ${index + 1}` : 'Question'}<textarea maxLength={4000} rows={2} value={question} onChange={(event) => setQuestions((current) => current.map((value, item) => item === index ? event.target.value : value))} placeholder="What should this run find out?" /></label><DictationControl disabled={loading} sessionKey={`${tab}:${conversationId}:${index}`} onBusyChange={setDictating} onTranscript={text => setQuestions(current => current.map((value, item) => item === index ? appendDictation(value, text) : value))} /></div>)}
            {questions.length < 3 && <button type="button" className="automation-add" onClick={() => setQuestions((current) => [...current, ''])}><Plus size={14} />Add a question</button>}
          </div> : <>
            <div className="automation-question"><label>Research question<textarea maxLength={4000} rows={3} value={scheduleQuestion} onChange={(event) => setScheduleQuestion(event.target.value)} placeholder="What should each run check?" /></label><DictationControl disabled={loading} sessionKey={`${tab}:${conversationId}`} onBusyChange={setDictating} onTranscript={text => setScheduleQuestion(current => appendDictation(current, text))} /></div>
            <label>Frequency<select value={scheduleType} onChange={(event) => setScheduleType(event.target.value as AutomationSchedule['type'])}><option value="once">Once</option><option value="daily">Daily (UTC)</option><option value="interval">Interval</option></select></label>
            {scheduleType === 'once' && <label>Run at (your local time)<input type="datetime-local" min={localDateTimeMinimum()} value={onceAt} onChange={(event) => setOnceAt(event.target.value)} /></label>}
            {scheduleType === 'daily' && <label>Daily time (UTC)<input type="time" value={dailyAt} onChange={(event) => setDailyAt(event.target.value)} /><small>{localClock(dailyAt)} your time</small></label>}
            {scheduleType === 'interval' && <label>Interval in minutes<input type="number" min={15} max={525600} step={1} value={intervalMinutes} onChange={(event) => setIntervalMinutes(Number(event.target.value))} /><small>15 minutes or more. A missed run is skipped.</small></label>}
          </>}

          <CatalogModelControl label="Task model and reasoning" engines={engines} engine={selectedEngine||null} model={selectedModel||null} effort={effort} disabled={loading||Boolean(busyId)} onEngine={setEngineId} onModel={setModelId} onEffort={setEffort} onManage={()=>useAppStore.getState().openWindow('external-apps','External Apps')}/>
          <div className="automation-grid-two"><label>From (UTC)<DateField aria-label="From (UTC)" value={dateFrom} onValueChange={setDateFrom} /></label><label>Through (UTC)<DateField aria-label="Through (UTC)" value={dateTo} onValueChange={setDateTo} /></label></div>
          <fieldset className="automation-sources"><legend>Private sources, off by default</legend>
            <label><input type="checkbox" checked={providers.includes('gmail')} disabled={!canUseGmail} onChange={(event) => updateProvider('gmail', event.target.checked)} />Gmail{canUseGmail ? '' : ', not allowed yet in External Apps'}</label>
            {providers.includes('gmail') && <label>Approved label<select value={gmailLabel} onChange={(event) => setGmailLabel(event.target.value)}>{gmailLabels.map((label) => <option key={label} value={label}>{label}</option>)}</select></label>}
            <label><input type="checkbox" checked={providers.includes('x')} disabled={!canUseX} onChange={(event) => updateProvider('x', event.target.checked)} />X{canUseX ? '' : ', not allowed yet in External Apps'}</label>
          </fieldset>
          <label>Permission lasts<select value={consentDays} onChange={(event) => setConsentDays(Number(event.target.value))}>{Array.from({ length: 7 }, (_, index) => index + 1).map((days) => <option key={days} value={days}>{days} day{days === 1 ? '' : 's'}</option>)}</select></label>
          <label className="automation-consent"><input type="checkbox" checked={processingConsent} onChange={(event) => setProcessingConsent(event.target.checked)} /><span>Send this prompt and the sources I chose to the selected engine until the permission ends.</span></label>
          <button type="submit" className="ge-btn ge-btn-primary automation-create-button" disabled={dictating || loading || !processingConsent || !selectedChat || !selectedModel}>{creating ? 'Saving…' : tab === 'delegates' ? 'Run questions' : 'Save schedule'}</button>
        </form>
        <section className="automation-task-list" aria-label={tab === 'delegates' ? 'Question runs' : 'Schedules'}>
          <h4 className="automation-list-heading">{tab === 'delegates' ? 'Runs' : 'Saved schedules'}{tasksForTab.length > 0 && <span>{tasksForTab.length}</span>}</h4>
          {!tasksForTab.length && <p className="automation-empty">{tab === 'delegates' ? 'No question has run yet.' : 'No schedule is saved yet.'}</p>}
          {tasksForTab.map((task) => <TaskCard key={task.id} task={task} onAction={(id, action) => void taskAction(id, action)} busy={busyId === task.id || loading} />)}
        </section>
      </div>
      {notice && <p className="automation-feedback" role="status">{notice}</p>}
      {error && <p className="automation-feedback automation-feedback-error" role="alert">{error}</p>}
    </section>}
  </div>;
}
