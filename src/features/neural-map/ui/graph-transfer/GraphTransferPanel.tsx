import { useEffect, useLayoutEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Download, Globe2, X } from 'lucide-react';
import { invalidatedSources, isSeenMedia, listenForMemoryChanges } from '../../../unified-memory/runtime/worldMemoryInvalidation';
import GraphTransferPreview from './GraphTransferPreview';
import {
  CANDIDATE_BLOCK_TEXT, GRAPH_TRANSFER_FORMATS, TRANSFER_BLOCK_TEXT, candidateBlock, graphTransferTargetKey, validPreview,
  type DeliverGraphTransfer, type GraphTransferCandidate, type GraphTransferFormat, type GraphTransferInput,
  type GraphTransferMode, type GraphTransferPolicy, type GraphTransferPreview as Preview, type GraphTransferScope,
  type GraphTransferTarget, type MapDestination, type PrepareGraphTransfer, type TransferBlock,
} from './graphTransferModel';
import './graphTransfer.css';

interface Props {
  mode: GraphTransferMode;
  destination: MapDestination;
  picker: ReactNode;
  desktop: boolean;
  temporary(input:GraphTransferInput,signal:AbortSignal):ReturnType<DeliverGraphTransfer>;
  /** Changes on owner/window/workspace/filter/loaded-generation changes. */
  viewKey: string;
  candidates: readonly GraphTransferCandidate[];
  initialScope: GraphTransferScope;
  prepare: PrepareGraphTransfer;
  deliver: DeliverGraphTransfer;
  onClose(): void;
  /** The host may open from a menu item that unmounts after selection. */
  returnFocus?(): void;
}

type DeliveryResult = 'display-opened' | 'file-saved' | 'download-started';
type Phase = { state: 'idle' } | (
  { key: string } & (
    { state: 'preparing' | 'delivering' | 'cancelled' | 'unknown' }
    | { state: 'ready'; preview: Preview }
    | { state: 'blocked' | 'delivery-blocked'; reason: TransferBlock }
    | { state: 'completed'; result: DeliveryResult }
  )
);

const DESTINATIONS = {
  'world-map': ['World Map','Show recorded places on a removable layer. Unlocated records stay in the list.'],
  'intel-search': ['Intel Search','Review context separately. It stays out of AI requests.'],
  report: ['Report Studio','Review before adding a figure, records and citations to a report.'],
  sheet: ['Spreadsheet','Review before adding a protected worksheet in a new workbook.'],
} as const;

const SCOPE_LABELS: Record<GraphTransferScope, string> = {
  visible: 'Filtered map',
  selection: 'Selection',
  branch: 'Branch in view',
};
const COVERAGE_TEXT: Record<GraphTransferCandidate['coverage'], string> = {
  'loaded-view': 'Records and recorded relationships currently shown by the map filters.',
  'partial-view': 'The loaded records and links matching the current filters.',
  'focused-story': 'The records in this focused Story and its recorded relationships.',
  'explicit-selection': 'Includes recorded links between checked records. An inspected link includes its two endpoints.',
  'resolved-branch': 'Includes the parent, loaded descendants across all hierarchies in this view, and their links.',
};

const RESULT_TEXT: Record<DeliveryResult, string> = {
  'display-opened': 'Opened for review. Nothing was inserted automatically.',
  'file-saved': 'The verified graph file was saved.',
  'download-started': 'The verified graph download started. Check Downloads for the file.',
};

export default function GraphTransferPanel({ mode, destination:initialDestination, picker, desktop, temporary, viewKey, candidates, initialScope, prepare, deliver, onClose, returnFocus }: Props) {
  const [destination,setDestination] = useState(initialDestination);
  const titleId = useId();
  const scopeName = useId();
  const panel = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(returnFocus);
  restoreFocus.current = returnFocus;
  const [scope, setScope] = useState(initialScope);
  const [format, setFormat] = useState<GraphTransferFormat>('json');
  const [policy, setPolicy] = useState<GraphTransferPolicy>('factual-default');
  const [phase, setPhase] = useState<Phase>({ state: 'idle' });
  const operation = useRef<{ kind: 'prepare' | 'deliver'; key: string; controller: AbortController } | null>(null);
  const held = useRef<AbortController | null>(null);
  const retire = () => { held.current?.abort(); held.current = null; };
  const candidate = candidates.find(item => item.scope === scope);
  const target: GraphTransferTarget = mode === 'share' ? { kind: 'display', destination } : { kind: 'export', format };
  const input: GraphTransferInput | undefined = candidate && { viewKey, candidate, policy, target };
  const contextKey = JSON.stringify([viewKey, candidate?.key, scope, policy, graphTransferTargetKey(target)]);
  const active: Phase = ('key' in phase && phase.key === contextKey) || phase.state === 'completed' || phase.state === 'unknown' || phase.state === 'delivery-blocked' ? phase : { state: 'idle' };
  const preparing = active.state === 'preparing';
  // A delivery stays single-flight even if the parent graph changes during the operation.
  const delivering = phase.state === 'delivering';
  const isDone = active.state === 'completed' || active.state === 'unknown';
  const optionsLocked = delivering || isDone || active.state === 'ready';
  // A short window often requires scrolling to the last option. Start the
  // new preview at its heading, without moving it again on a data refresh.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [optionsLocked, active.state]);
  const expiry = active.state === 'ready' ? active.preview.expiresAt : undefined;
  const canPrepare = (desktop || mode === 'share') && !!input && !candidateBlock(input.candidate) && !preparing && !delivering;
  const [destinationLabel, explanation] = destination==='neural-map' ? ['Neural Map','Open the graph for review.'] : DESTINATIONS[destination];
  const canRequest = mode==='share' && desktop && destination!=='world-map' && destination!=='neural-map' &&
    !!candidate?.operatorOnly && candidate.records<=12 && candidate.relationships<=20;
  const formatOption = GRAPH_TRANSFER_FORMATS.find(option => option.id === format)!;

  useEffect(() => {
    const current = panel.current;
    const before = current?.ownerDocument.activeElement as HTMLElement | null;
    titleRef.current?.focus({ preventScroll: true });
    return () => {
      operation.current?.controller.abort();
      operation.current = null;
      if (restoreFocus.current) restoreFocus.current();
      else if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    return () => {
      retire();
      const job = operation.current;
      if (job?.key !== contextKey) return;
      job.controller.abort();
      // Delivery completion may be uncertain. Keep its single-flight latch until the
      // host adapter returns a bounded result, even if the map generation changes.
      if (job.kind === 'prepare') operation.current = null;
    };
  }, [contextKey]);

  useEffect(() => {
    setPhase(previous => 'key' in previous && previous.key !== contextKey
      && previous.state !== 'delivering' && previous.state !== 'completed' && previous.state !== 'unknown' && previous.state !== 'delivery-blocked'
      ? { state: 'idle' } : previous);
  }, [contextKey]);

  const includesSource=active.state==='ready'?active.preview.includesSource:undefined;
  // Preview rows carry approved labels. Retire them immediately on withdrawal,
  // even if the visible graph and record revisions have not changed. Delivery
  // owns its own final check and single-flight completion state.
  useLayoutEffect(() => {
    const owners = new Set([window, panel.current?.ownerDocument.defaultView ?? window]);
    const release = listenForMemoryChanges();
    const invalidate = (event: Event) => {
      const job = operation.current;
      if (isSeenMedia(event) || job?.kind === 'deliver' || (!held.current && !job)) return;
      const ids=invalidatedSources(event);
      if (includesSource && ids && !job && (event as CustomEvent).detail?.kind!=='policy' &&
          !ids.some(id=>includesSource(id)||id.startsWith('wm_news_'))) return;
      if (job?.kind === 'prepare') {
        operation.current = null;
        job.controller.abort();
      }
      retire();
      setPhase({ key: contextKey, state: 'blocked', reason: 'stale' });
    };
    for (const owner of owners) owner.addEventListener('world-memory:invalidated', invalidate);
    return () => {
      for (const owner of owners) owner.removeEventListener('world-memory:invalidated', invalidate);
      release();
    };
  }, [contextKey, includesSource]);

  useEffect(() => {
    if (expiry === undefined) return;
    const key = contextKey;
    const timeout = Math.max(0, Math.min(2_147_000_000, expiry - Date.now()));
    const clock = panel.current?.ownerDocument.defaultView;
    const timer = clock?.setTimeout(() => {
      retire();
      setPhase(previous => previous.state === 'ready' && previous.key === key
        ? { key, state: 'blocked', reason: 'stale' } : previous);
    }, timeout);
    return () => { if (timer !== undefined) clock?.clearTimeout(timer); };
  }, [expiry, contextKey]);

  useEffect(() => {
    // If an action button disappeared while work progressed, keep the keyboard
    // in the reader. Do not pull focus back from another part of the map.
    const box = panel.current;
    const doc = box?.ownerDocument;
    const focused = doc?.activeElement;
    if (focused === doc?.body || (focused && box?.contains(focused) && focused.matches(':disabled'))) {
      const next = box?.querySelector<HTMLElement>('.graph-transfer-footer button:not([disabled])');
      (next ?? titleRef.current)?.focus({ preventScroll: true });
    }
  }, [active.state, delivering]);

  const close = () => {
    if (delivering) return;
    operation.current?.controller.abort();
    operation.current = null;
    retire();
    onClose();
  };

  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!delivering) close();
    }
  };

  const preparePreview = async () => {
    if (!canPrepare || !input || operation.current) return;
    retire();
    const job = { kind: 'prepare' as const, key: contextKey, controller: new AbortController() };
    operation.current = job;
    setPhase({ key: job.key, state: 'preparing' });
    try {
      const result = await prepare(input, job.controller.signal);
      if (operation.current !== job || job.controller.signal.aborted) return;
      if (result.state === 'ready') {
        if (validPreview(input, result.preview)) held.current = job.controller;
        else job.controller.abort();
      }
      setPhase(result.state === 'ready'
        ? held.current === job.controller
          ? { key: job.key, state: 'ready', preview: result.preview }
          : { key: job.key, state: 'blocked', reason: 'integrity' }
        : { key: job.key, state: 'blocked', reason: result.reason });
    } catch {
      if (operation.current === job && !job.controller.signal.aborted) setPhase({ key: job.key, state: 'blocked', reason: 'failed' });
    } finally {
      if (operation.current === job) operation.current = null;
    }
  };

  const deliverPreview = async (oneTime=false) => {
    if (!input || operation.current) return;
    const preview=active.state==='ready'?active.preview:undefined;
    if(oneTime && (!canPrepare || !canRequest || preview))return;
    if (!oneTime && (!preview || !held.current || !validPreview(input, preview))) {
      retire();
      setPhase({ key: contextKey, state: 'blocked', reason: 'stale' });
      return;
    }
    held.current = null; // The delivery controller owns cancellation from now on.
    const job = { kind: 'deliver' as const, key: contextKey, controller: new AbortController() };
    operation.current = job;
    setPhase({ key: job.key, state: 'delivering' });
    try {
      // Adapter revalidates exact selection, witness, policy and destination,
      // and controls the one release of the window or bytes.
      const result = await (oneTime ? temporary(input,job.controller.signal) : deliver(input, preview!.receipt, job.controller.signal));
      if (operation.current === job) setPhase(result.state === 'blocked'
        ? { key: job.key, state: 'delivery-blocked', reason: result.reason }
        : { key: job.key, ...result });
    } catch {
      if (operation.current === job) setPhase({ key: job.key, state: 'unknown' });
    } finally {
      if (operation.current === job) operation.current = null;
    }
  };

  const cancelCheck = () => {
    operation.current?.controller.abort();
    operation.current = null;
    setPhase({ key: contextKey, state: 'cancelled' });
  };

  const status = delivering ? 'Rechecking access and completing delivery…'
    : active.state === 'preparing' ? 'Checking exact records, relationships and access…'
      : (active.state === 'blocked' || active.state === 'delivery-blocked') ? TRANSFER_BLOCK_TEXT[active.reason]
        : active.state === 'cancelled' ? 'Operation cancelled. Prepare again when ready.'
          : active.state === 'unknown' ? 'Check the destination or chosen folder before trying again. Delivery could not be confirmed.'
            : active.state === 'completed' ? RESULT_TEXT[active.result] : '';

  return (
    <section ref={panel} className="graph-transfer-panel" role="dialog" aria-labelledby={titleId}
      data-neural-occlusion data-neural-transient data-testid="graph-transfer-panel" onKeyDown={keys}>
      <header className="graph-transfer-head">
        <div>
          <h2 id={titleId} ref={titleRef} tabIndex={-1}>{mode === 'share' ? 'Send graph' : 'Export graph'}</h2>
          <p>{mode === 'share' ? destinationLabel : formatOption.label}{optionsLocked && ' · ' + SCOPE_LABELS[scope]}</p>
        </div>
        <button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label="Close graph transfer" disabled={delivering} onClick={close}>
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      <div className="graph-transfer-body" ref={body}>
        {status && <p className="graph-transfer-status" aria-hidden="true" data-blocked={active.state === 'blocked' || active.state === 'delivery-blocked' || active.state === 'unknown'}>{status}</p>}
        {candidate?.incomplete && !delivering && !isDone && <p role="note" className="graph-transfer-status">
          Partial map. Only loaded records and links are included. More matches or connections may exist.
        </p>}
        {!optionsLocked && <div className="graph-transfer-options">
        <fieldset disabled={optionsLocked}>
          <legend>Scope</legend>
          <div className="graph-transfer-scopes">
            {candidates.map(item => {
              const block = candidateBlock(item);
              return <label key={item.scope} className="graph-transfer-scope" data-selected={scope === item.scope}>
              <input type="radio" name={scopeName} value={item.scope} checked={scope === item.scope} onChange={() => setScope(item.scope)} />
              <span>
                <strong>{SCOPE_LABELS[item.scope]}</strong>
                <small>{item.records.toLocaleString()} {item.records===1?'record':'records'} · {item.relationships.toLocaleString()} {item.relationships===1?'link':'links'}</small>
                {block && scope===item.scope && <small>{CANDIDATE_BLOCK_TEXT[block]}</small>}
              </span>
            </label>;
            })}
          </div>
          {scope==='selection' && picker}
          {candidate && !candidateBlock(candidate) && <p className="graph-transfer-note">{COVERAGE_TEXT[candidate.coverage]}</p>}
          {!!candidate?.visualizationHints && <p className="graph-transfer-note">{candidate.visualizationHints} visual hints excluded. These are exploration aids.</p>}
        </fieldset>
        <div className="graph-transfer-settings">
        <fieldset disabled={optionsLocked}>
          <legend>Eligibility</legend>
          <label className="graph-transfer-field-label">
            Relationship scope
            <select className="ge-field" value={policy} onChange={event => setPolicy(event.target.value as GraphTransferPolicy)}>
              <option value="factual-default">Factual</option>
              <option value="investigative">Investigative</option>
            </select>
          </label>
          <p className="graph-transfer-note">{policy === 'factual-default'
            ? candidate?.operatorOnly ? 'For unreviewed entries and draft links, choose Investigative.' : 'Reviewed factual relationships.'
            : 'Eligible recorded investigative relationships, including their review and evidence status.'}</p>
        </fieldset>
        <fieldset disabled={optionsLocked}>
          <legend>{mode === 'share' ? 'Destination' : 'File format'}</legend>
          {mode === 'share'
            ? <>
              <label className="graph-transfer-field-label">
                Open in
                <select className="ge-field" value={destination} onChange={event=>setDestination(event.target.value as MapDestination)}>
                  {Object.entries(DESTINATIONS).map(([key,[name]])=><option key={key} value={key}>{name}</option>)}
                </select>
              </label>
              <p className="graph-transfer-note">{explanation}</p>
              {canRequest && <p className="graph-transfer-note">{policy === 'factual-default' ? 'Choose Investigative, then Desktop review…' : 'Choose Desktop review…'} to request a temporary 60-second view of your own entries. Temporary views cannot be saved in a document.</p>}
            </>
            : <>
              <label className="graph-transfer-field-label">
                Format
                <select className="ge-field" value={format} onChange={event => setFormat(event.target.value as GraphTransferFormat)}>
                  {GRAPH_TRANSFER_FORMATS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
              <p className="graph-transfer-note">{formatOption.detail}. {mode === 'export' && 'Files contain the approved graph and reference metadata.'}</p>
            </>}
        </fieldset>
        </div>
        {mode==='export'&&!desktop&&<p className="graph-transfer-status" data-blocked>Saving a file requires the desktop app.</p>}
        </div>}
        {active.state === 'ready' && <GraphTransferPreview preview={active.preview} />}
      </div>
      <footer className="graph-transfer-footer">
        <span role="status" className="sr-only">{status || (active.state === 'ready' ? 'Preview ready. Review it before delivery.' : '')}</span>
        {delivering ? <button type="button" className="ge-btn ge-btn-primary" disabled>Completing…</button>
          : preparing ? <button type="button" className="ge-btn" onClick={cancelCheck}>Cancel check</button>
            : isDone ? <button type="button" className="ge-btn ge-btn-primary" onClick={close}>Done</button>
              : active.state === 'ready' ? <>
                <button type="button" className="ge-btn" onClick={() => { retire(); setPhase({ state: 'idle' }); }}>Edit options</button>
                <button type="button" className="ge-btn ge-btn-primary" onClick={() => void deliverPreview()}>
                  {mode === 'export' ? <Download size={15} aria-hidden="true" /> : <Globe2 size={15} aria-hidden="true" />}
                  {mode === 'export' ? 'Save file' : 'Open in ' + destinationLabel}
                </button>
              </> : <>
                {canRequest&&<button type="button" className="ge-btn" disabled={!canPrepare} onClick={()=>void deliverPreview(true)}>Desktop review…</button>}
                <button type="button" className="ge-btn ge-btn-primary" disabled={!canPrepare} onClick={() => void preparePreview()}>Check & preview</button></>}
      </footer>
    </section>
  );
}
