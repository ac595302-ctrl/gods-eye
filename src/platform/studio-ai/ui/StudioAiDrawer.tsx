import { noJson } from '../../../shared/noJson';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../lazyView';
import { AlertTriangle, ArrowUp, Check, FileText, Globe, LoaderCircle, Presentation, ShieldAlert, Sheet, Square, X, type LucideIcon } from 'lucide-react';
import CatalogModelControl from '../../../features/ask-ai/ui/research/CatalogModelControl';
import type { ResearchCitation, ResearchEngineId, ResearchEngineStatus } from '../../../shared/externalResearch';
import { useAppStore } from '../../../store/useAppStore';
import { cellAddress, parseAddress } from '../../sheets/shared/sheetDocument';
import type { ProposedChangeItem, StudioChangeProposal } from '../shared/studioPlan';
import { useOwnerWindow } from '../../windows/ownerWindow';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { useStudioWorkspaceOthers, type StudioWorkspaceEntry, type StudioWorkspaceKind } from './studioWorkspace';
import { numbersInText } from '../shared/studioTools';
import './studioAiDrawer.css';

/** The drawing of a change loads only when a change has one. */
const DrawingChange = lazy(() => import('./DrawingChange'));

export type StudioAiDrawerProps = {
  target: StudioWorkspaceKind;
  getDocument: () => unknown;
  /** This item's key in the Report Studio workspace, so the other open items can be offered to read. */
  workspaceKey?: string;
  /** `count` is the number of listed changes applied, as the list and the Apply button show them (a block of cells is one). */
  onApplySelected: (proposal: StudioChangeProposal, acceptedIds: ReadonlySet<string>, count: number) => void;
  onPreviewChange?: (proposal: StudioChangeProposal | null, selectedIds: ReadonlySet<string>) => void;
  onFocusCitation?: (citationTarget: string) => void;
  /** Starting points from the item itself; without them, the general ones for its kind. */
  ideas?: () => ReadonlyArray<{ text: string; why?: string }>;
  /** The text and the sources behind a proposed drawing. */
  drawingSources?: () => { text: string; citations: ResearchCitation[] };
  onClose: () => void;
};

/** Starting points: each fills the request field; nothing runs until Preview. */
const SUGGESTIONS: Record<StudioWorkspaceKind, string[]> = {
  sheet: [
    'Add a totals row under each table',
    'Add a column with the change between the last two columns',
  ],
  document: [
    'Write a short summary section from this document',
    'Make the long paragraphs shorter',
  ],
  deck: [
    'Make a slide with the key figures in this deck',
    'Add a summary slide at the end',
  ],
  report: [
    'Write a short summary at the start of this report',
    'Make the long sections shorter',
  ],
};

const KIND_WORDS: Record<StudioWorkspaceKind, string> = { sheet: 'sheet', document: 'document', deck: 'deck', report: 'report' };
const KIND_ICONS: Record<StudioWorkspaceKind, LucideIcon> = { sheet: Sheet, document: FileText, deck: Presentation, report: FileText };
/** The server reads at most this many other items in full. */
const MAX_ALSO = 7;
/** A little under the route's body limit, so a request that is too large gets a plain reason before it is sent. */
const MAX_BODY_CHARS = 11_500_000;

/** Other items the request names by title: these are read without a click. */
function namedIn(prompt: string, others: StudioWorkspaceEntry[]): Set<string> {
  const text = prompt.toLowerCase();
  const named = new Set<string>();
  for (const entry of others) {
    const title = entry.title().trim().toLowerCase();
    if (title.length >= 4 && text.includes(title)) named.add(entry.key);
  }
  return named;
}

/** "(new section)", "(empty)" and the like mark an addition: there is no earlier text to strike out. */
function isRealBefore(text: string): boolean {
  const value = text.trim();
  return Boolean(value) && !/^\((?:new|no|empty)\b[^)]*\)$/i.test(value);
}

/** Report text carries live data and scenes as fenced JSON with internal IDs; a change card names them instead. */
function readableChangeText(text: string, keptNames: string[] = []): string {
  let kept = 0;
  return text
    .replace(/```godseye-(dataset|scene)\s*\n([\s\S]*?)```/g, (_whole, kind: string, body: string) => {
      let title = '';
      let view = '';
      try {
        const parsed = JSON.parse(body) as { title?: unknown; view?: unknown };
        title = typeof parsed.title === 'string' ? parsed.title.trim() : '';
        view = typeof parsed.view === 'string' ? parsed.view : '';
      } catch { /* an unreadable block is still named by its kind */ }
      const name = kind === 'scene' ? 'Drawing' : view === 'chart' ? 'Live chart' : view === 'table' ? 'Live table' : 'Live data';
      return `[${name}${title ? ` “${title}”` : ''}]`;
    })
    // A kept chart or table is a token in the new text; it takes the name it had in the old text, in order.
    .replace(/\[visual\]/g, () => keptNames[kept++] ?? '[Chart or table, kept]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function blockNames(text: string): string[] {
  return readableChangeText(text).match(/\[(?:Live chart|Live table|Live data|Drawing)[^\]]*\]/g) ?? [];
}

type GroupedChangeRow = {
  key: string;
  itemIds: string[];
  summary: string;
  place: string;
};

function formatRangeBounds(addresses: string[]): string {
  let minR = Infinity;
  let maxR = -Infinity;
  let minC = Infinity;
  let maxC = -Infinity;
  for (const addr of addresses) {
    const parsed = parseAddress(addr);
    if (!parsed) continue;
    if (parsed.row < minR) minR = parsed.row;
    if (parsed.row > maxR) maxR = parsed.row;
    if (parsed.column < minC) minC = parsed.column;
    if (parsed.column > maxC) maxC = parsed.column;
  }
  if (!Number.isFinite(minR)) return addresses[0] ?? 'A1';
  const start = cellAddress(minR, minC);
  const end = cellAddress(maxR, maxC);
  return start === end ? start : `${start}:${end}`;
}

function groupProposalItems(proposal: StudioChangeProposal): GroupedChangeRow[] {
  const rows: GroupedChangeRow[] = [];
  const items = proposal.items;

  let i = 0;
  while (i < items.length) {
    const item = items[i];
    if (proposal.target === 'sheet' && item.operation.tool === 'set_cells') {
      const sheetName = item.operation.sheet || 'Sheet1';
      const group: ProposedChangeItem[] = [];
      const addresses: string[] = [];
      while (i < items.length) {
        const cur = items[i];
        if (cur.operation.tool !== 'set_cells' || (cur.operation.sheet || 'Sheet1') !== sheetName) break;
        group.push(cur);
        addresses.push(...Object.keys(cur.operation.cells));
        i += 1;
      }
      const range = formatRangeBounds(addresses);
      const count = addresses.length || group.length;
      const single = count === 1 && group.length === 1;
      const summary = single
        ? `Set ${addresses[0]} to ${group[0].afterText}`
        : `Fill ${count} cells`;
      rows.push({
        key: `grp:${sheetName}:${range}:${group[0].id}`,
        itemIds: group.map(g => g.id),
        summary,
        place: `${sheetName} · ${range}`,
      });
      continue;
    }

    rows.push({
      key: item.id,
      itemIds: [item.id],
      summary: item.label,
      place: item.place ?? (proposal.target === 'sheet' ? 'Sheet' : proposal.target === 'deck' ? 'End of deck' : proposal.target === 'report' ? 'End of report' : 'End of document'),
    });
    i += 1;
  }

  return rows;
}

type AuditNotice = {
  key: string;
  text: string;
  citationTarget?: string;
};

function buildAuditNotices(proposal: StudioChangeProposal): AuditNotice[] {
  const out: AuditNotice[] = [];
  if (proposal.audit.formulaAudit && !proposal.audit.formulaAudit.ok) {
    proposal.audit.formulaAudit.newErrors.forEach((err, idx) => {
      out.push({ key: `ferr-${idx}`, text: `Formula error ${err.code} in ${err.sheet} · ${err.address}` });
    });
    proposal.audit.formulaAudit.circularRefs.forEach((cyc, idx) => {
      out.push({ key: `fcyc-${idx}`, text: `Circular reference in ${cyc.sheet} · ${cyc.address}` });
    });
    proposal.audit.formulaAudit.proseMismatches.forEach((mis, idx) => {
      out.push({ key: `fmis-${idx}`, text: `Value ${mis.proseValue} does not match ${mis.cellRef} (${mis.cellValue})` });
    });
  }
  if (proposal.audit.numberCheck && !proposal.audit.numberCheck.ok) {
    proposal.audit.numberCheck.unsourced.forEach((u, idx) => {
      out.push({ key: `num-${idx}`, text: `${u.text} in ${u.location} is not in the document or your request` });
    });
  }
  if (proposal.audit.citationCheck && !proposal.audit.citationCheck.ok) {
    const missingSourceLabels: string[] = [];
    const otherCitationIssues: Array<{ text: string; target?: string }> = [];
    for (const raw of proposal.audit.citationCheck.issues) {
      const missingMatch = /^Citation "(.+?)" has no URL, dataset reference, or source note\.$/i.exec(raw);
      if (missingMatch) {
        missingSourceLabels.push(missingMatch[1]);
        continue;
      }
      if (/has an empty label/i.test(raw)) {
        otherCitationIssues.push({ text: 'A citation has an empty title', target: '' });
        continue;
      }
      if (/references unknown citation/i.test(raw)) {
        otherCitationIssues.push({ text: 'Document text points to a missing citation', target: '' });
        continue;
      }
      otherCitationIssues.push({ text: raw.replace(/\b(?:blk|cit|doc|deck)-[0-9a-f-]+\b/gi, 'item') });
    }
    if (missingSourceLabels.length === 1) {
      out.push({
        key: 'cit-missing-0',
        text: `1 citation has no link or source note: ${missingSourceLabels[0]}`,
        citationTarget: missingSourceLabels[0],
      });
    } else {
      missingSourceLabels.forEach((label, idx) => {
        out.push({
          key: `cit-missing-${idx}`,
          text: `Citation '${label}' has no link or source note`,
          citationTarget: label,
        });
      });
    }
    otherCitationIssues.forEach((issue, idx) => {
      out.push({ key: `cit-other-${idx}`, text: issue.text, citationTarget: issue.target });
    });
  }
  return out;
}

/** Web research for AI Assist (16 Dec 2026): on until the person turns it off; kept between visits. */
const WEB_CHOICE_KEY = 'gods-eye.studio-ai.web';
function readWebChoice(): boolean {
  try { return localStorage.getItem(WEB_CHOICE_KEY) !== 'off'; } catch { return true; }
}

export default function StudioAiDrawer({
  target,
  getDocument,
  workspaceKey,
  onApplySelected,
  onPreviewChange,
  onFocusCitation,
  ideas,
  drawingSources,
  onClose,
}: StudioAiDrawerProps) {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [proposal, setProposal] = useState<StudioChangeProposal | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [showHidden, setShowHidden] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(0);
  // The request on screen and what it read (owner, 11 Dec 2026: AI Assist should look like a modern agent, showing its
  // request, its steps and each change). Every step shown is a real state: nothing is invented while the model works.
  const [asked, setAsked] = useState<{ text: string; reads: string[]; model: string; seconds?: number } | null>(null);
  const [applied, setApplied] = useState<{ count: number; text: string } | null>(null);
  const ownerWindow = useOwnerWindow();
  // Other open items: chosen ones (or ones the request names) are read in full; the rest go as titles and outlines.
  const others = useStudioWorkspaceOthers(workspaceKey);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [web, setWebState] = useState(readWebChoice);
  const setWeb = (next: boolean) => { setWebState(next); try { localStorage.setItem(WEB_CHOICE_KEY, next ? 'on' : 'off'); } catch { /* the choice lasts this session */ } };
  const named = useMemo(() => namedIn(prompt, others), [prompt, others]);
  const reading = others.filter(entry => chosen[entry.key] ?? named.has(entry.key));
  const requestRef = useRef<AbortController | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  // Read when the panel opens and again after a change was applied, not on each typed letter.
  const starts = useMemo<ReadonlyArray<{ text: string; why?: string }>>(() => { const own = ideas?.() ?? []; return own.length ? own : SUGGESTIONS[target].map(text => ({ text })); }, [applied, target]); // eslint-disable-line react-hooks/exhaustive-deps
  const [failedDrawings, setFailedDrawings] = useState<ReadonlySet<string>>(new Set());

  // Shared model & reasoning catalog (passive read-only discovery; never runs a model on open).
  const [engines, setEngines] = useState<ResearchEngineStatus[]>([]);
  const [engineId, setEngineId] = useState<ResearchEngineId>('codex');
  const [modelId, setModelId] = useState('');
  const [effortId, setEffortId] = useState('');
  const [enginesLoading, setEnginesLoading] = useState(false);
  const [enginesError, setEnginesError] = useState('');

  const previewCallbackRef = useRef(onPreviewChange);
  previewCallbackRef.current = onPreviewChange;

  const loadEngines = useCallback(async () => {
    setEnginesLoading(true);
    setEnginesError('');
    try {
      const response = await fetch('/api/connectors/research/engines', { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`Could not load models (${response.status}).`);
      const data = (await response.json()) as { engines?: ResearchEngineStatus[] };
      const list = Array.isArray(data.engines) ? data.engines : [];
      setEngines(list);
      const preferred = list.find(item => item.authenticated && !item.disabled && item.models?.length) ?? list[0];
      if (preferred) {
        setEngineId(cur => (list.some(e => e.id === cur) ? cur : preferred.id));
      }
    } catch (problem) {
      setEnginesError(problem instanceof Error ? problem.message : 'Could not load available models.');
    } finally {
      setEnginesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEngines();
  }, [loadEngines]);

  const engineIds = useMemo<ResearchEngineId[]>(
    () => (engines.length ? engines.map(item => item.id) : ['codex']),
    [engines],
  );
  const selectedEngine = useMemo(
    () => engines.find(item => item.id === engineId) ?? engines[0] ?? null,
    [engines, engineId],
  );
  const selectedModel = useMemo(() => {
    const models = selectedEngine?.models ?? [];
    return models.find(m => m.id === modelId) ?? models[0] ?? null;
  }, [selectedEngine, modelId]);
  const selectedEffort = effortId || selectedModel?.defaultEffort || selectedModel?.efforts?.[0] || '';

  const acceptedIds = useMemo(
    () => new Set(Object.entries(selected).filter(([, ok]) => ok).map(([id]) => id)),
    [selected],
  );

  // Sync live inline preview in Sheet grid / Document page / Deck filmstrip & stage.
  useEffect(() => {
    previewCallbackRef.current?.(proposal, acceptedIds);
  }, [proposal, acceptedIds]);

  useEffect(() => () => {
    previewCallbackRef.current?.(null, new Set());
  }, []);

  const groupedRows = useMemo(() => (proposal ? groupProposalItems(proposal) : []), [proposal]);
  const auditNotices = useMemo(() => (proposal ? buildAuditNotices(proposal) : []), [proposal]);

  // While a preview runs: the elapsed time, once a second.
  useEffect(() => {
    if (!loading) return;
    const timer = startVisibilityOwnedInterval(() => setNow(Date.now()), 1000, { ownerWindow, runOnResume: true });
    return () => timer.stop();
  }, [loading, ownerWindow]);
  useEffect(() => () => requestRef.current?.abort(), []);

  const canPreview = Boolean(selectedEngine && selectedModel) && !loading && prompt.trim().length > 0;

  const requestProposal = async () => {
    const query = prompt.trim();
    if (!query || !selectedEngine || !selectedModel) return;
    const controller = new AbortController();
    requestRef.current = controller;
    const began = Date.now();
    setLoading(true);
    setStartedAt(began);
    setNow(began);
    setError('');
    setApplied(null);
    setAsked({
      text: query,
      reads: [`this ${KIND_WORDS[target]}`, ...reading.slice(0, MAX_ALSO).map(entry => `${KIND_WORDS[entry.kind]} “${entry.title().trim() || `Untitled ${KIND_WORDS[entry.kind]}`}”`)],
      model: [selectedModel.name, selectedEffort].filter(Boolean).join(' · '),
    });
    try {
      const read = new Set(reading.slice(0, MAX_ALSO).map(entry => entry.key));
      // A report may need to revalidate its exact source permissions before
      // its words can leave this Mac. Check both the active and selected tabs.
      const document = await getDocument();
      const also = [];
      for (const entry of others.filter(entry => read.has(entry.key))) {
        controller.signal.throwIfAborted();
        also.push({ kind: entry.kind, document: await entry.read() });
      }
      controller.signal.throwIfAborted();
      const body = JSON.stringify({
        target,
        prompt: query,
        document,
        ...(read.size ? { also } : {}),
        ...(others.length > read.size ? { index: others.filter(entry => !read.has(entry.key)).slice(0, 12).map(entry => ({ kind: entry.kind, title: entry.title().slice(0, 300), outline: entry.outline().slice(0, 40).map(line => line.slice(0, 300)) })) } : {}),
        engine: selectedEngine.id,
        model: selectedModel.id,
        ...(selectedEffort ? { effort: selectedEffort } : {}),
        ...(web ? { web: true } : {}),
      });
      if (body.length > MAX_BODY_CHARS) throw new Error(read.size ? 'This request is too large to send. Choose fewer items to read.' : `This ${KIND_WORDS[target]} is too large to send to a model.`);
      const response = await fetch('/api/studio-ai/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        signal: controller.signal,
        body,
      });
      if (!response.ok) {
        const body = (await response.json().catch(noJson)) as { error?: string };
        throw new Error(body.error || `Could not build preview (${response.status}).`);
      }
      const { proposal: next } = (await response.json()) as { proposal: StudioChangeProposal };
      setProposal(next);
      const nextSel: Record<string, boolean> = {};
      for (const item of next.items) nextSel[item.id] = true;
      setSelected(nextSel);
      setAsked(cur => (cur ? { ...cur, seconds: Math.max(1, Math.round((Date.now() - began) / 1000)) } : cur));
      setPrompt('');
    } catch (problem) {
      if (controller.signal.aborted) setError('Stopped. Nothing was changed.');
      else setError(problem instanceof Error ? problem.message : 'Could not build preview.');
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      setLoading(false);
    }
  };

  const elapsed = loading ? Math.max(0, Math.round((now - startedAt) / 1000)) : 0;

  const discardProposal = () => {
    setAsked(null);
    setProposal(null);
    setSelected({});
    setError('');
    setShowHidden(false);
    setFailedDrawings(new Set());
  };

  const applyProposal = () => {
    if (!proposal || acceptedIds.size === 0) return;
    try {
      onApplySelected(proposal, acceptedIds, selectedRowCount);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The changes could not be applied.');
      return;
    }
    setApplied({ count: selectedRowCount, text: asked?.text ?? '' });
    setAsked(null);
    setProposal(null);
    setSelected({});
  };

  const selectedRowCount = groupedRows.filter(row => row.itemIds.some(id => selected[id])).length;

  const drawn = useMemo(() => { if (!proposal?.items.some(item => item.operation.tool === 'insert_report_drawing')) return null; const from = drawingSources?.() ?? { text: '', citations: [] }; return { citations: from.citations, known: [...numbersInText(from.text), ...(proposal.knownNumbers ?? [])] }; }, [proposal]); // eslint-disable-line react-hooks/exhaustive-deps
  const itemsById = useMemo(() => new Map((proposal?.items ?? []).map(item => [item.id, item])), [proposal]);
  const allSelected = groupedRows.length > 0 && groupedRows.every(row => row.itemIds.every(id => selected[id] || failedDrawings.has(id)));
  const readList = proposal?.reads?.length ? proposal.reads : asked?.reads ?? [];

  return (
    <aside
      className="ge-sheet-find ge-sheet-cf is-docked ge-ai-panel"
      aria-label="AI Assist preview"
      data-testid="studio-ai-drawer"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="ge-sheet-cf-head ge-ai-head">
        <h2>AI Assist</h2>
        <button type="button" className="ge-sheet-find-icon" aria-label="Close AI Assist" onClick={onClose}>
          <X size={15} strokeWidth={1.75} />
        </button>
      </header>

      <div className="ge-sheet-cf-body ge-ai-body">
        {!asked && !proposal && !loading && (
          <section className="ge-ai-intro" aria-label="Suggestions">
            {applied ? (
              <p className="ge-ai-applied" role="status">
                <Check size={13} strokeWidth={2} aria-hidden="true" />
                <span>Applied {applied.count} {applied.count === 1 ? 'change' : 'changes'}{applied.text ? ` for “${applied.text}”` : ''}.</span>
              </p>
            ) : (
              <p>Say what to change. You see each change before it goes into the {KIND_WORDS[target]}.</p>
            )}
            {!prompt.trim() && (
              <div className="ge-ai-chips">
                {starts.map(({ text, why }) => (
                  <button
                    key={text}
                    type="button"
                    className="ge-ai-start"
                    disabled={loading}
                    onClick={() => { setPrompt(text); promptRef.current?.focus(); }}
                  >
                    <span>{text}</span>
                    {why && <small>{why}</small>}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {asked && (
          <div className="ge-ai-thread">
            <p className="ge-ai-request"><span className="sr-only">Your request: </span>{asked.text}</p>

            <div className="ge-ai-agent">
              <div className="ge-ai-agent-label">
                <span>{asked.model || 'AI Assist'}{asked.seconds ? ` · ${asked.seconds} s` : ''}</span>
              </div>
              <ol className="ge-ai-steps" aria-label="What AI Assist did">
                <li data-state="done">
                  <Check size={13} strokeWidth={2} aria-hidden="true" />
                  <span data-testid={proposal ? 'ai-reads' : undefined}>Read: {readList.join(' · ')}</span>
                </li>
                {proposal?.web && (
                  <li data-state="done" data-testid="ai-web">
                    <Globe size={13} strokeWidth={2} aria-hidden="true" />
                    <span>
                      {proposal.web.pages.length
                        ? `Searched the web (${proposal.web.searches} ${proposal.web.searches === 1 ? 'search' : 'searches'}) and opened:`
                        : `Searched the web (${proposal.web.searches} ${proposal.web.searches === 1 ? 'search' : 'searches'}); no page was opened.`}
                      {proposal.web.pages.length > 0 && (
                        <span className="ge-ai-web-pages">
                          {proposal.web.pages.map(page => (
                            <a key={page.url} href={page.url} target="_blank" rel="noreferrer">{page.title}</a>
                          ))}
                        </span>
                      )}
                    </span>
                  </li>
                )}
                {proposal?.webOff && (
                  <li data-state="warn">
                    <Globe size={13} strokeWidth={2} aria-hidden="true" />
                    <span>{proposal.webOff}</span>
                  </li>
                )}
                <li data-state={loading ? 'working' : proposal ? 'done' : 'stopped'} role={loading ? 'status' : undefined}>
                  {loading
                    ? <LoaderCircle size={13} strokeWidth={2} className="ge-ai-spin" aria-hidden="true" />
                    : proposal ? <Check size={13} strokeWidth={2} aria-hidden="true" /> : <X size={13} strokeWidth={2} aria-hidden="true" />}
                  <span>
                    {loading
                      ? `Drafting changes · ${elapsed} s`
                      : proposal
                        ? `Drafted ${groupedRows.length} ${groupedRows.length === 1 ? 'change' : 'changes'}`
                        : 'No changes drafted'}
                  </span>
                </li>
                {proposal && (
                  <li data-state={auditNotices.length ? 'warn' : 'done'}>
                    {auditNotices.length
                      ? <AlertTriangle size={13} strokeWidth={1.75} aria-hidden="true" />
                      : <Check size={13} strokeWidth={2} aria-hidden="true" />}
                    <span data-testid="ai-checks-status">
                      {auditNotices.length ? `${auditNotices.length} ${auditNotices.length === 1 ? 'check needs' : 'checks need'} a look` : 'Checks passed'}
                    </span>
                  </li>
                )}
              </ol>

              {proposal && auditNotices.length > 0 && (
                <div className="ge-ai-checks" role="status">
                  {auditNotices.map(notice =>
                    notice.citationTarget !== undefined && onFocusCitation ? (
                      <div
                        key={notice.key}
                        role="link"
                        tabIndex={0}
                        className="ge-ai-check-link"
                        onClick={() => onFocusCitation(notice.citationTarget!)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onFocusCitation(notice.citationTarget!);
                          }
                        }}
                      >
                        <AlertTriangle size={13} strokeWidth={1.75} className="ge-ai-warn-icon" />
                        <span>{notice.text}</span>
                      </div>
                    ) : (
                      <div key={notice.key} className="ge-ai-check-warn">
                        <AlertTriangle size={13} strokeWidth={1.75} className="ge-ai-warn-icon" />
                        <span>{notice.text}</span>
                      </div>
                    ),
                  )}
                </div>
              )}

              {proposal?.hiddenContentWarning && (
                <div className="ge-ai-hidden-block" role="status">
                  <div className="ge-ai-hidden-head">
                    <ShieldAlert size={13} strokeWidth={1.75} className="ge-ai-warn-icon" />
                    <span>
                      {proposal.hiddenContentWarning.count} hidden{' '}
                      {proposal.hiddenContentWarning.count === 1 ? 'item' : 'items'} excluded from AI context
                    </span>
                    <button type="button" className="ge-ai-inline-link" onClick={() => setShowHidden(v => !v)}>
                      {showHidden ? 'Hide' : 'Inspect'}
                    </button>
                  </div>
                  {showHidden && (
                    <ul className="ge-ai-hidden-list">
                      {proposal.hiddenContentWarning.items.map((item, idx) => (
                        <li key={idx}>
                          {item.location}: {item.excerpt}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {proposal && proposal.receipts.length > 0 && (
                <div className="ge-ai-receipts">
                  <div className="ge-ai-section-label">Calculations</div>
                  {proposal.receipts.map(r => (
                    <div key={r.receiptId}>
                      {r.operation} of {r.column}: {r.value} ({r.rowCount} {r.rowCount === 1 ? 'row' : 'rows'})
                    </div>
                  ))}
                </div>
              )}

              {proposal?.summary && <p className="ge-ai-summary">{proposal.summary}</p>}
            </div>

            {proposal && (
              <section className="ge-ai-changes" aria-label="Proposed changes">
                <div className="ge-ai-proposal-meta">
                  <strong>Proposed changes</strong>
                  <span>{selectedRowCount} of {groupedRows.length} selected</span>
                  {groupedRows.length > 1 && (
                    <button
                      type="button"
                      className="ge-ai-inline-link"
                      onClick={() => setSelected(() => {
                        const next: Record<string, boolean> = {};
                        for (const row of groupedRows) for (const id of row.itemIds) next[id] = !allSelected && !failedDrawings.has(id);
                        return next;
                      })}
                    >
                      {allSelected ? 'Select none' : 'Select all'}
                    </button>
                  )}
                </div>
                <ul className="ge-ai-list" aria-label="Proposed changes">
                  {groupedRows.map(row => {
                    const checked = row.itemIds.every(id => Boolean(selected[id]));
                    const items = row.itemIds.map(id => itemsById.get(id)).filter((item): item is ProposedChangeItem => Boolean(item));
                    return (
                      <li key={row.key} className="ge-ai-card" data-off={checked ? undefined : 'true'}>
                        <label className="ge-ai-row" data-testid="ai-change-row">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={row.itemIds.some(id => failedDrawings.has(id))}
                            onChange={e => {
                              const nextVal = e.target.checked;
                              setSelected(cur => {
                                const updated = { ...cur };
                                for (const id of row.itemIds) updated[id] = nextVal;
                                return updated;
                              });
                            }}
                          />
                          <span className="ge-ai-row-text">
                            <span className="ge-ai-row-summary">{row.summary}</span>
                            <span className="ge-ai-row-place">{row.place}</span>
                          </span>
                        </label>
                        {items.length > 1 && items.every(item => item.operation.tool === 'set_cells') ? (
                          // A block of cells reads as a small table: the cell, then its new value (an old value struck out).
                          <div className="ge-ai-diff ge-ai-diff-cells">
                            {items.map(item => (
                              <div key={item.id} className="ge-ai-diff-cell">
                                <span className="ge-ai-diff-where">{item.operation.tool === 'set_cells' ? Object.keys(item.operation.cells).join(', ') : ''}</span>
                                <span>
                                  {isRealBefore(item.beforeText) && <s className="ge-ai-diff-before"><span className="sr-only">Before: </span>{item.beforeText}</s>}
                                  {isRealBefore(item.beforeText) && ' '}
                                  <span className="ge-ai-diff-value"><span className="sr-only">After: </span>{item.afterText}</span>
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : items[0]?.operation.tool === 'insert_report_drawing' && drawn ? (
                          failedDrawings.has(items[0].id)
                            ? <p className="ge-ai-drawing-note">This drawing does not run, so it is not selected. Ask for it again.</p>
                            : <Suspense fallback={null}><DrawingChange code={items[0].operation.code} title={items[0].operation.title} citations={drawn.citations} known={drawn.known} onFailed={() => { const id = items[0].id; setFailedDrawings(current => new Set(current).add(id)); setSelected(current => ({ ...current, [id]: false })); }} /></Suspense>
                        ) : items.some(item => item.afterText.trim() || isRealBefore(item.beforeText)) && (
                          <div className="ge-ai-diff">
                            {items.map(item => (
                              <div key={item.id} className="ge-ai-diff-pair">
                                {items.length > 1 && item.operation.tool === 'set_cells' && (
                                  <span className="ge-ai-diff-where">{Object.keys(item.operation.cells).join(', ')}</span>
                                )}
                                {isRealBefore(item.beforeText) && (
                                  <p className="ge-ai-diff-before"><span className="sr-only">Before: </span>{readableChangeText(item.beforeText)}</p>
                                )}
                                {item.afterText.trim() && (
                                  <p className="ge-ai-diff-after"><span className="sr-only">After: </span>{readableChangeText(item.afterText, blockNames(item.beforeText))}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        )}

        {error && (
          <div className="ge-ai-error" role="alert">
            <AlertTriangle size={13} strokeWidth={1.75} className="ge-ai-warn-icon" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="ge-ai-dock">
        {proposal && (
          <div className="ge-ai-apply-bar">
            <button type="button" className="ge-sheet-filter-button" onClick={discardProposal}>
              Discard
            </button>
            <button
              type="button"
              className="ge-sheet-filter-button is-primary"
              disabled={acceptedIds.size === 0}
              onClick={applyProposal}
            >
              Apply {selectedRowCount} {selectedRowCount === 1 ? 'change' : 'changes'}
            </button>
          </div>
        )}

        <div className="ge-composer ge-ai-composer">
          {others.length > 0 && !proposal && (
            <section className="ge-ai-reads-pick" aria-label="Also read">
              <span className="ge-ai-section-label">Also read</span>
              {others.map(entry => {
                const on = reading.some(item => item.key === entry.key);
                const Icon = KIND_ICONS[entry.kind];
                const title = entry.title().trim() || `Untitled ${KIND_WORDS[entry.kind]}`;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    className="ge-ai-chip ge-ai-read-chip"
                    aria-pressed={on}
                    disabled={loading || (!on && reading.length >= MAX_ALSO)}
                    title={on ? `AI Assist reads this ${KIND_WORDS[entry.kind]} too` : `Let AI Assist read this ${KIND_WORDS[entry.kind]} too`}
                    onClick={() => setChosen(cur => ({ ...cur, [entry.key]: !on }))}
                  >
                    <Icon size={12} strokeWidth={1.75} aria-hidden="true" />
                    <span>{title}</span>
                  </button>
                );
              })}
            </section>
          )}
          <textarea
            ref={promptRef}
            aria-label="What to change"
            className="ge-ai-prompt"
            rows={1}
            placeholder={proposal ? 'Ask for a different change' : `What should change in this ${KIND_WORDS[target]}?`}
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => {
              // Enter sends, as in every message field of the app; Shift and Enter begins a new line.
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (canPreview) void requestProposal();
            }}
          />
          <div className="ge-composer-row">
            <button
              type="button"
              className="ge-composer-quiet ge-ai-web"
              aria-label="Web"
              aria-pressed={web}
              disabled={loading}
              title={web ? 'Web search is on: the model may look up public facts that this change needs' : 'Web search is off: the model works only from what it reads here'}
              onClick={() => setWeb(!web)}
            >
              <Globe size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <div className="ge-ai-model-slot">
              <CatalogModelControl
                label="Model and reasoning"
                place="Studio assistant" chosen={{ model: modelId, effort: effortId }}
                engines={engines}
                engineIds={engineIds}
                engineId={engineId}
                engine={selectedEngine}
                model={selectedModel}
                effort={selectedEffort}
                disabled={loading}
                loading={enginesLoading}
                error={enginesError}
                onRetry={() => void loadEngines()}
                onEngine={id => { setEngineId(id); setModelId(''); setEffortId(''); }}
                onModel={id => { setModelId(id); if (id !== selectedModel?.id) setEffortId(''); }}
                onEffort={value => { setModelId(cur => cur || selectedModel?.id || ''); setEffortId(value); }}
                onManage={() => useAppStore.getState().openWindow('external-apps', 'External Apps')}
              />
            </div>
            {loading ? (
              <button key="stop" type="button" className="ge-composer-send" aria-label="Stop" title="Stop" onClick={() => requestRef.current?.abort()}>
                <Square size={12} strokeWidth={2.25} aria-hidden="true" />
              </button>
            ) : (
              <button key="send" type="button" className="ge-composer-send" aria-label="Preview" title="Preview the changes" disabled={!canPreview} onClick={() => void requestProposal()}>
                <ArrowUp size={17} strokeWidth={2.25} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
