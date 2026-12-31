import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, BookOpen, CandlestickChart, ChartNoAxesCombined, FileText, FolderPlus, Globe2, Library, Loader2, Network, Search, Send, Telescope, Workflow, X } from 'lucide-react';
import './handoffMenu.css';
import { InvestigationChooser } from '../../investigations/ui/AddToInvestigation';
import { memoryRecordType } from '../../../shared/memoryRecordPresentation';
import type { InvestigationItem } from '../../../shared/investigationRecord';
import { useAppStore } from '../../../store/useAppStore';
import { useOwnerBody, useOwnerWindow, windowOf } from '../../../platform/windows/ownerWindow';
import {
  buildUniversalHandoffLaunch,
  type UniversalHandoffDestination,
  type UniversalHandoffIntent,
} from '../../../shared/universalHandoff';
import { requestUniversalHandoff } from '../../../shared/universalHandoffRequest';
import type {CanonicalParentPin} from '../../../shared/canonicalParentPins';
import { isCalculationReceipt, isPinnedWorkflowOutput } from '../../../shared/analyticsOutputLocator';
import { isNodeConstruct } from '../../../shared/nodeConstructLocator';
import { HANDOFF_ORIGIN_TITLES, HANDOFF_SELF, HANDOFF_WORDING } from '../../../shared/handoffWording';
import { sendLaunchTo, useSessionPeers, useSessionsTogether } from '../../../platform/sessions/sessionLink';
import { grokBotRecordsMessage } from '../../external-apps/runtime/grokBotLink';
import { openInGrokBot } from '../../external-apps/runtime/grokBot';
import { USE_IN_WORKFLOW, flowStartForRecords, sendToWorkflow } from '../../automation/runtime/flowEntry';

export interface HandoffCandidateRecord {
  id: string;
  revision?: number;
  sources?: CanonicalParentPin['sources'];
  kind?: string;
  subtype?: string | null;
  displayLabel: string;
  metadata?: Record<string, unknown>;
}

export default function UniversalHandoffMenu({
  records,
  origin,
  label = 'Handoff',
  className,
  destinations,
  canonicalOnly = false,
  onCompleted,
  grokBotText,
  startOpen = false,
}: {
  records: readonly HandoffCandidateRecord[];
  origin: string;
  label?: string;
  className?: string;
  destinations?: readonly UniversalHandoffDestination[];
  /** Only actions that verify the pinned record revision and sources. */
  canonicalOnly?: boolean;
  onCompleted?: () => void;
  /** What Grok Bot receives; a host with a whole document (Report Studio's report) passes it. Default: the records. */
  grokBotText?: () => string | Promise<string>;
  /** The host was asked to send a record that it saved first: the menu opens with the button. */
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState('');
  const [selectedPassage, setPassage] = useState('');
  const passage = canonicalOnly ? '' : selectedPassage;
  const [collecting, setCollecting] = useState(false), [collected, setCollected] = useState('');
  const [pos, setPos] = useState({ left: 12, top: 12 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const openWindow = useAppStore((state) => state.openWindow);
  // Another open session can receive the record while sessions work together (owner, 6 Dec 2026: "sessions should be
  // allowed to collaborate on every feature"). It opens there only when the person there chooses Open.
  const together = useSessionsTogether(), peers = useSessionPeers();
  const [target, setTarget] = useState<string | null>(null), [sentTo, setSentTo] = useState('');
  const peer = together ? peers.find((item) => item.windowId === target) : undefined;

  const ownerWindow = useOwnerWindow(), ownerBody = useOwnerBody();
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      const width = menuRef.current?.offsetWidth || 300;
      const height = menuRef.current?.offsetHeight || 300;
      if (rect) {
        // Beside the button: below it when there is room, otherwise above; aligned to whichever edge keeps it on screen.
        const left = rect.left + width + 10 <= ownerWindow.innerWidth ? rect.left : rect.right - width;
        setPos({
          left: Math.max(10, Math.min(ownerWindow.innerWidth - width - 10, left)),
          top: rect.bottom + height + 10 < ownerWindow.innerHeight ? rect.bottom + 6 : Math.max(10, rect.top - height - 6),
        });
      }
    };
    place();
    const dismiss = (event: PointerEvent) => {
      if (!triggerRef.current?.contains(event.target as Node) && !menuRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    ownerWindow.addEventListener('resize', place);
    ownerWindow.addEventListener('scroll', place, true);
    ownerWindow.document.addEventListener('pointerdown', dismiss);
    ownerWindow.addEventListener('keydown', onKey, true);
    return () => {
      ownerWindow.removeEventListener('resize', place);
      ownerWindow.removeEventListener('scroll', place, true);
      ownerWindow.document.removeEventListener('pointerdown', dismiss);
      ownerWindow.removeEventListener('keydown', onKey, true);
    };
  }, [open, collecting, ownerWindow]);

  // Hosts often pass a new array on every render; only a different set of records clears the last error.
  const recordKey = records.map((item) => `${item.id}:${item.revision ?? ''}`).join('|');
  useEffect(() => {
    setError(''); setCollecting(false); setCollected('');
  }, [recordKey]);

  if (!records.length || (canonicalOnly && records.some(item => item.revision === undefined || !item.sources?.length))) return null;

  const single = records.length === 1 ? records[0] : null;
  const singleMeta = single?.metadata || {};
  const canOpenAnalytics = Boolean(
    single && (isCalculationReceipt(single) || isPinnedWorkflowOutput(single) || typeof singleMeta.analyticsSourceId === 'string'),
  );
  const canOpenReader = Boolean(
    single &&
      (typeof singleMeta.sourceUrl === 'string' ||
        typeof singleMeta.normalizedUrl === 'string' ||
        typeof singleMeta.url === 'string' ||
        String(singleMeta.upstreamId || '').startsWith('canonical-news-article:')),
  );
  const isArticle = (item: HandoffCandidateRecord) => item.subtype === 'news_article' || String(item.metadata?.upstreamId || '').startsWith('canonical-news-article:');
  const canPredict = records.length <= 12 && records.every(isArticle) || Boolean(
    single &&
      (['entity', 'event', 'location', 'place'].includes(single.kind || '') ||
        single.subtype === 'market_instrument'),
  );
  const canOpenStockDesk = Boolean(
    single && (single.subtype === 'market_instrument' || typeof singleMeta.symbol === 'string'),
  );
  const isConstructOnly = Boolean(single && isNodeConstruct(single));

  const execute = async (intent: UniversalHandoffIntent, destination: UniversalHandoffDestination) => {
    const key = `${intent}:${destination}`;
    setBusy(key);
    setError('');
    try {
      const resolved = await requestUniversalHandoff({
        version: 1,
        origin,
        intent,
        destination,
        records: records.slice(0, 60).map((item) => ({
          objectId: item.id,
          ...(typeof item.revision === 'number' ? { expectedRevision: item.revision } : {}),
          ...(item.sources?.length ? {expectedSources: item.sources} : {}),
        })),
        ...(single && passage ? { passage: { objectId: single.id, text: passage } } : {}),
      });
      if (peer) {
        const first = resolved.items[0];
        const what = resolved.items.length === 1 ? first.displayTitle || first.title : `${resolved.items.length} records`;
        const launch = buildUniversalHandoffLaunch(resolved, { title: HANDOFF_ORIGIN_TITLES[origin] || origin });
        if (!sendLaunchTo(peer, launch, `${what} · ${DESTINATION_NAMES[destination]}`)) throw Error('The other session is no longer open.');
        setSentTo(`Sent to ${peer.name}. It opens there on Open.`);
        return;
      }
      const state = useAppStore.getState();
      const activeWin = state.windows.find((w) => w.id === state.activeWindowId);
      const launch = buildUniversalHandoffLaunch(resolved, {
        ...(activeWin ? { windowId: activeWin.id, appType: activeWin.type } : {}),
        title: activeWin?.title || HANDOFF_ORIGIN_TITLES[origin] || origin,
      });
      openWindow(launch.type, launch.title, launch.data, launch.size);
      setOpen(false);
      onCompleted?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Handoff failed.');
    } finally {
      setBusy('');
    }
  };

  // Grok Bot is an app on this Mac, not a feature here: it gets the text in its message box, and the operator presses
  // Send there (14 Dec 2026, owner: Report Studio's Handoff should offer Grok Bot, and so can any feature).
  const toGrokBot = async () => {
    setError(''); setSentTo('');
    try {
      const recordUrl = (item: HandoffCandidateRecord) => [item.metadata?.sourceUrl, item.metadata?.normalizedUrl, item.metadata?.url]
        .find((value): value is string => typeof value === 'string' && /^https?:\/\//.test(value));
      const text = await grokBotText?.() || grokBotRecordsMessage(records.slice(0, 60).map((item) => ({ title: item.displayLabel || 'Record',
        ...(recordUrl(item) ? { url: recordUrl(item) } : {}) })), HANDOFF_ORIGIN_TITLES[origin] || origin);
      openInGrokBot(text, ownerWindow);
      setSentTo('Grok Bot opened with this in its message box. Press Send there.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Grok Bot did not open. Nothing was sent.');
    }
  };

  const flowStart = canonicalOnly || destinations ? null : flowStartForRecords(records);
  const collectable: InvestigationItem[] = records.slice(0, 60).map((item) => ({ kind: 'record', title: (item.displayLabel || 'Record').slice(0, 500), objectId: item.id, from: origin,
    ...(item.kind ? { recordType: memoryRecordType({ kind: item.kind, subtype: item.subtype, metadata: item.metadata }) } : {}) }));
  // One row per destination, named once, with the actions that destination takes as small chips (owner, 23 Nov:
  // the ten-button list was "clunky and chaotic"). Wording comes from handoffWording; a feature never offers itself.
  const self = HANDOFF_SELF[origin];
  const allowed = (id: UniversalHandoffDestination) => !destinations || destinations.includes(id);
  const intentsFor = (id: UniversalHandoffDestination): UniversalHandoffIntent[] => {
    const can: Record<UniversalHandoffIntent, boolean> = {
      open: id === 'neural-map' || id === 'world-map' || (id === 'files' && Boolean(single)) || (id === 'analytics' && canOpenAnalytics)
        || (id === 'reader' && canOpenReader) || (id === 'alco' && canOpenStockDesk),
      send: id === 'intel-search' || id === 'report-studio' || id === 'neural-map' || id === 'world-map' || (id === 'predictions' && canPredict),
      refine: id === 'intel-search' || id === 'report-studio' || id === 'neural-map',
    };
    // A feature never opens or sends to itself; refining there (a critique, a revision, a Build) still makes sense.
    return (['open', 'send', 'refine'] as const).filter((intent) => can[intent] && Boolean(HANDOFF_WORDING[intent][id]) && (intent === 'refine' || id !== self));
  };
  const rows = DESTINATION_ORDER.filter(allowed).map((id) => ({ id, intents: intentsFor(id) })).filter((row) => row.intents.length);
  const chipTitle = (intent: UniversalHandoffIntent, id: UniversalHandoffDestination) => {
    const wording = HANDOFF_WORDING[intent][id]!;
    const note = intent === 'open' && id === 'neural-map' && isConstructOnly ? 'the construct' : wording.note;
    return note ? `${wording.label} · ${note}` : wording.label;
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        aria-expanded={open}
        aria-haspopup="dialog"
        onPointerDown={() => {
          if (!open && !canonicalOnly) setPassage((windowOf(triggerRef.current).getSelection()?.toString() || '').trim().slice(0, 2400));
        }}
        onClick={() => {
          setError(''); setCollecting(false); setCollected(''); setSentTo('');
          setOpen((value) => !value);
        }}
      >
        <Send size={14} aria-hidden="true" />
        {label}
        {records.length > 1 ? ` (${records.length})` : ''}
      </button>
      {open &&
        createPortal(
          <section ref={menuRef} role="dialog" aria-label="Universal record handoff" className="handoff-menu" style={{ left: pos.left, top: pos.top }}>
            <header className="handoff-menu-head">
              <span className="handoff-menu-title">{records.length === 1 ? single!.displayLabel : `${records.length} records`}</span>
              <button type="button" aria-label="Close handoff menu" className="handoff-menu-close" onClick={() => { setOpen(false); triggerRef.current?.focus(); }}>
                <X size={14} aria-hidden="true" />
              </button>
            </header>
            {single && passage && <p className="handoff-menu-passage">Carries your selected passage ({passage.length} characters)</p>}
            {together && peers.length > 0 && (
              <div className="handoff-menu-where" role="radiogroup" aria-label="Open in which session">
                <span className="handoff-menu-where-label">Open in</span>
                <button type="button" role="radio" aria-checked={!peer} onClick={() => { setTarget(null); setSentTo(''); }}>This session</button>
                {peers.slice(0, 3).map((item) => (
                  <button key={item.windowId} type="button" role="radio" aria-checked={peer?.windowId === item.windowId} onClick={() => { setTarget(item.windowId); setSentTo(''); }}>{item.name}</button>
                ))}
              </div>
            )}
            {error && <p role="alert" className="handoff-menu-error">{error}</p>}
            {!canonicalOnly && <div className="handoff-menu-collect">
              <button type="button" aria-expanded={collecting} onClick={() => setCollecting((value) => !value)}>
                <FolderPlus size={15} aria-hidden="true" className="handoff-menu-icon" />
                <span className="handoff-menu-name">{collected ? `Added to ${collected}` : 'Add to investigation'}</span>
              </button>
              {collecting && <InvestigationChooser items={collectable} onAdded={(name) => { setCollected(name); setCollecting(false); }} />}
            </div>}
            <ul className="handoff-menu-rows">
              {rows.map(({ id, intents }) => {
                const Icon = DESTINATION_ICONS[id];
                return (
                  <li key={id} className="handoff-menu-row">
                    <Icon size={15} aria-hidden="true" className="handoff-menu-icon" />
                    <span className="handoff-menu-name">{DESTINATION_NAMES[id]}</span>
                    <span className="handoff-menu-chips">
                      {(['open', 'send', 'refine'] as const).map((intent) => !intents.includes(intent) ? <span key={intent} className="handoff-menu-slot" aria-hidden="true" /> : (
                        <button
                          key={intent}
                          type="button"
                          className="handoff-menu-chip"
                          data-intent={intent}
                          disabled={Boolean(busy)}
                          aria-label={chipTitle(intent, id)}
                          title={chipTitle(intent, id)}
                          onClick={() => void execute(intent, id)}
                        >
                          {busy === `${intent}:${id}` ? <Loader2 size={12} className="handoff-menu-spin" aria-hidden="true" /> : INTENT_LABELS[intent]}
                        </button>
                      ))}
                    </span>
                  </li>
                );
              })}
              {flowStart && <li className="handoff-menu-row" data-destination="workflow">
                <Workflow size={15} aria-hidden="true" className="handoff-menu-icon" />
                <span className="handoff-menu-name">Tactical Tools</span>
                <span className="handoff-menu-chips">
                  <span className="handoff-menu-slot" aria-hidden="true" />
                  <button type="button" className="handoff-menu-chip" data-intent="send" disabled={Boolean(busy)}
                    aria-label={USE_IN_WORKFLOW} title={`${USE_IN_WORKFLOW} · opens a draft with this as its first step`}
                    onClick={() => void sendToWorkflow(flowStart).then(() => { setOpen(false); onCompleted?.(); }, () => setError('Tactical Tools did not open. Try again.'))}>Send</button>
                  <span className="handoff-menu-slot" aria-hidden="true" />
                </span>
              </li>}
              {/* Not in a menu narrowed to a feature's own uses (Analytics' "Use in"): those choose where a source is used here. */}
              {!canonicalOnly && !destinations && <li className="handoff-menu-row" data-destination="grok-bot">
                <Bot size={15} aria-hidden="true" className="handoff-menu-icon" />
                <span className="handoff-menu-name">Grok Bot</span>
                <span className="handoff-menu-chips">
                  <span className="handoff-menu-slot" aria-hidden="true" />
                  <button type="button" className="handoff-menu-chip" data-intent="send" disabled={Boolean(busy)}
                    aria-label="Send · opens Grok Bot with this in its message box" title="Send · opens Grok Bot with this in its message box"
                    onClick={toGrokBot}>Send</button>
                  <span className="handoff-menu-slot" aria-hidden="true" />
                </span>
              </li>}
            </ul>
            {/* The sent note takes the footer's place, so the rows do not move under the pointer. */}
            {sentTo ? <footer role="status" className="handoff-menu-foot is-sent">{sentTo}</footer> : <footer className="handoff-menu-foot">Checks the live records and their sources first. No model runs until you send.</footer>}
          </section>,
          ownerBody,
        )}
    </>
  );
}

const DESTINATION_ORDER: UniversalHandoffDestination[] = ['neural-map', 'world-map', 'intel-search', 'report-studio', 'files', 'reader', 'analytics', 'alco', 'predictions'];
const DESTINATION_NAMES: Record<UniversalHandoffDestination, string> = {
  'neural-map': 'Neural Map', 'world-map': 'World Map', 'intel-search': 'Intel Search', 'report-studio': 'Report Studio', files: 'Unified Files',
  reader: 'Article Reader', analytics: 'Analytics', alco: 'Stock Desk', predictions: 'Predictions',
};
const DESTINATION_ICONS: Record<UniversalHandoffDestination, typeof Send> = {
  'neural-map': Network, 'world-map': Globe2, 'intel-search': Search, 'report-studio': FileText, files: Library,
  reader: BookOpen, analytics: ChartNoAxesCombined, alco: CandlestickChart, predictions: Telescope,
};
const INTENT_LABELS: Record<UniversalHandoffIntent, string> = { open: 'Open', send: 'Send', refine: 'Refine' };
