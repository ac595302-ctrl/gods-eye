import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Bell, MessagesSquare, Layers, ShieldCheck, Check, ChevronDown, FileText, ListFilter, LocateFixed, MapPin, PanelRight, Radar, X } from 'lucide-react';
import { isNode } from '../../../../platform/dom/realmSafe';
import { watchAreaDescription } from '../../contracts/situationPlace';
import { publicSituationUrl, situationAreaLabel, SITUATION_ANSWER_LABEL, type SituationWatch } from '../situation';
import type { WorldScene } from '../worldScenes';
import { retrySituationChecks, type SituationChecks } from '../situationChecks';
import './situation.css';

/** The brief and toolbar both act on the watched view. Neither starts a model or opens another feed. */
export type WatchedScene = WorldScene & { watch: SituationWatch };
type Answer = NonNullable<SituationWatch['answer']>;
export type SituationTracking = {
  history?(): void;
  layers: readonly import('../situationLayers').SituationLayerCoverage[];
  show(id: string): void;
};
type SituationControls = {
  creatingAlert?: boolean;
  onAlert(): void;
  scene: WatchedScene;
  focus: boolean;
  busy?: boolean;
  reporting?: boolean;
  unavailable?: boolean;
  accessLabel?: string;
  checking?: boolean;
  onCheck(): void;
  onFocus(focus: boolean): void;
  onReport(): void;
  onStop(): void;
};
const ANSWERS: Answer[] = ['no', 'yes', 'unclear'];
const time = (iso: string) => new Date(iso).toLocaleString(undefined, {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function SituationQuestion({ watch, busy, onAnswer }: {
  watch: SituationWatch; busy?: boolean; onAnswer(answer: Answer | undefined): void;
}) {
  const question = useId();
  const group = useRef<HTMLDivElement>(null);
  const choose = (answer: Answer) => {
    if (!busy && watch.answer !== answer) onAnswer(answer);
  };
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    const next = (index + step + ANSWERS.length) % ANSWERS.length;
    group.current?.querySelectorAll('button')[next]?.focus();
    choose(ANSWERS[next]);
  };
  return <div className="map-situation-question">
    <p id={question}>{watch.question}</p>
    <div ref={group} className="map-situation-answer" role="radiogroup" aria-label="Your answer" aria-describedby={question} aria-busy={busy}>
      {ANSWERS.map((answer, index) => <button key={answer} type="button" role="radio" aria-disabled={busy}
        aria-checked={watch.answer === answer} tabIndex={(watch.answer || ANSWERS[0]) === answer ? 0 : -1}
        data-answer={answer} onKeyDown={event => navigate(event, index)} onClick={() => choose(answer)}>
        {watch.answer === answer && <Check size={13} aria-hidden="true"/>}{SITUATION_ANSWER_LABEL[answer]}
      </button>)}
    </div>
    <div className="map-situation-checked">
      <small>{!watch.answer ? 'Your answer · Not yet checked' : watch.checkedAt
        ? <span>Checked <time dateTime={watch.checkedAt} title={time(watch.checkedAt)}>{new Date(watch.checkedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time></span> : 'Check time unavailable'}</small>
      {watch.answer && <button type="button" aria-disabled={busy}
        title="Keep this answer and update the time you checked it"
        onClick={() => { if (!busy) onAnswer(watch.answer); }}>Recheck</button>}
      {watch.answer && <button type="button" aria-disabled={busy} aria-label="Clear answer" onClick={() => {
        if (busy) return;
        group.current?.querySelector('button')?.focus();
        onAnswer(undefined);
      }}>Clear</button>}
    </div>
  </div>;
}

function SituationEvidence({ watch, checks, onClearVerified, onReviewAccess, busy }: {
  onReviewAccess?(): void;
  watch: SituationWatch; checks: SituationChecks; onClearVerified?(id: string): void; busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const evidence = useId();
  useLayoutEffect(() => { if (open) toggle.current?.scrollIntoView({ block: 'start' }); }, [open]);
  const { area, words, verified } = watch;
  const available = checks.entries.filter(entry => entry.state !== 'unavailable').length;
  return <div className="map-situation-known">
    <button ref={toggle} type="button" className="map-situation-disclosure" aria-expanded={open}
      aria-controls={evidence} onClick={() => setOpen(value => !value)}>
      <ShieldCheck size={14} aria-hidden="true"/><strong>My checks</strong><span>{checks.state === 'ready' ? available : verified.length}<span className="map-situation-unit"> {checks.state === 'ready' ? 'verified' : 'saved checks'}</span></span><ChevronDown size={14} aria-hidden="true"/>
    </button>
    <div id={evidence} hidden={!open} className="map-situation-evidence">
      {open && <>
        {checks.state === 'checking' && <p role="status">Checking saved article revisions…</p>}
        {checks.state === 'failed' && <p role="status">Saved article revisions could not be checked. <button type="button" onClick={retrySituationChecks}>Retry</button></p>}
        {checks.state === 'ready' && (checks.entries.length ? <ul>{checks.entries.map(entry => {
          if (entry.state === 'unavailable') return <li key={entry.id}>
            <Check size={14} aria-hidden="true"/><div><strong>Earlier operator check</strong>
              <small>Checked <time dateTime={entry.at}>{time(entry.at)}</time> · original article unavailable or changed</small></div>
            {onClearVerified && <button type="button" aria-label={`Clear earlier check from ${time(entry.at)}`} title="Clear earlier check"
              aria-disabled={busy} onClick={() => { if (!busy) { toggle.current?.focus(); onClearVerified(entry.id); } }}><X size={14} aria-hidden="true"/></button>}
          </li>;
          const item = entry.mark, url = publicSituationUrl(item.url);
          return <li key={item.id}>
            <Check size={14} aria-hidden="true"/>
            <div>
              {url ? <a href={url} target="_blank" rel="noopener noreferrer">{item.title}</a> : <span>{item.title}</span>}
              {item.note && <p>{item.note}</p>}
              <small>{entry.state === 'link' ? 'Operator check · no retained article revision' : 'Verified by you'} · <time dateTime={item.at}>{time(item.at)}</time></small>
            </div>
            {onClearVerified && <button type="button" aria-label={`Clear verified mark for ${item.title}`} title="Clear verified mark"
              aria-disabled={busy} onClick={() => {
                if (busy) return;
                toggle.current?.focus();
                onClearVerified(item.id);
              }}><X size={14} aria-hidden="true"/></button>}
          </li>;
        })}</ul> : <p>Use the shield on a story you’ve checked to mark it verified.</p>)}
        <p>{words.length ? `Match any of these terms in the headline, summary or place name — ${words.join(', ')}.` : 'All located stories in the saved area match.'}</p>
        {onReviewAccess && <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={onReviewAccess}>Report Studio access</button>}
        <small>{watch.place ? 'Following · ' + watchAreaDescription(watch) : 'Approximate area · ' + situationAreaLabel(area)}</small>
      </>}
    </div>
  </div>;
}

function SituationObservations({ tracking }: {
  tracking?: SituationTracking;
}) {
  const [open, setOpen] = useState(false);
  const region = useId();
  const layers = tracking?.layers || [];
  const list = useRef<HTMLButtonElement>(null);
  // Keep the toggle and the start of a long list together on short map windows.
  useLayoutEffect(() => { if (open) list.current?.scrollIntoView({ block: 'start' }); }, [open]);
  return <div className="map-situation-observations">
    <div className="map-situation-tools">
      <button ref={list} type="button" className="map-situation-disclosure" aria-expanded={open} aria-controls={region}
        onClick={() => setOpen(value => !value)}>
        <Layers size={14} aria-hidden="true"/><strong>Readings</strong><span>{layers.filter(row => row.count > 0).length}<span className="map-situation-unit"> with results</span></span><ChevronDown size={14} aria-hidden="true"/>
      </button>
    </div>
    <div id={region} hidden={!open} className="map-situation-tracked">
      {open && (layers.length ? <>
        <small>{layers.filter(row => row.count > 0).length} of {layers.length} layers returned records in this area. Counts reflect loaded data only.</small>
        {[...layers].sort((a, b) => Number(!a.count) - Number(!b.count)).map(row => {
          const available = row.first && row.count > 0;
          const label = <><strong>{row.count || row.state === 'ready' ? row.count.toLocaleString() : '—'} {row.label}</strong>
            {available && <LocateFixed size={14} aria-hidden="true"/>}</>;
          return <div key={row.id} className="map-situation-sensor">
            {available ? <button type="button" title="Show the first loaded location in the area" onClick={() => tracking?.show(row.id)}>{label}</button>
              : <span>{label}</span>}
            <details><summary>{row.status}</summary><small>{row.detail}</small></details>
          </div>;
        })}
      </> : <small>In Data layers, turn on aircraft, earthquakes, fires or cameras to see records here.</small>)}
    </div>
  </div>;
}

export function SituationBrief({ scene, review, accessing, onReviewAccess, onRetry, onReviewSource, widgets, context, tracking, creatingAlert, onAlert, focus, inArea, notice, busy, unavailable, checking, onCheck, reporting, onFocus, onAnswer, onClearVerified, onReport, onStop, checks }: SituationControls & {
  tracking?: SituationTracking;
  widgets?: import('react').ReactNode;
  accessing?: boolean;
  onReviewAccess?(): void;
  onRetry?(): void;
  onReviewSource?(): void;
  review?: { allowed: boolean; open: boolean; confirm(): void; cancel(): void };
  context?: import('../useSituationCoverage').SituationContext;
  checks: SituationChecks;
  /** Loaded stories in the saved area that match the terms. */
  inArea: number;
  notice?: string;
  onAnswer(answer: SituationWatch['answer']): void;
  onClearVerified?(id: string): void;
}) {
  const { watch } = scene;
  const message = useRef<HTMLParagraphElement>(null);
  // Hold only geometry while authority is being rechecked. The confirmed
  // contents, controls and media must leave the document immediately.
  const section = useRef<HTMLElement>(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    const element = section.current;
    if (!element || unavailable) return;
    const measure = () => { if (element.offsetHeight) height.current = element.offsetHeight; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [unavailable]);
  useLayoutEffect(() => {
    if (!unavailable && (notice || review) && !busy) message.current?.scrollIntoView({ block: 'nearest' });
  }, [notice, review?.allowed, busy]);
  if (unavailable) return <section className="map-situation" style={{ minHeight: height.current || undefined }} aria-label="Watched situation" tabIndex={-1}>
    <div className="map-situation-head">
      <span className="map-situation-eyebrow"><Radar size={14} aria-hidden="true"/>Situation</span>
      <button type="button" className="map-situation-stop" onClick={onStop}
        title="Stop watching. The situation stays in Situations." aria-label="Stop watching situation"><X size={15} aria-hidden="true"/></button>
    </div>
    <p ref={message} className="map-situation-notice" role="status">{notice || 'Checking the saved situation in Unified Memory…'}</p>
    <button type="button" className="ge-btn ge-btn-small" disabled={checking} onClick={onCheck}>
      {checking ? 'Checking…' : 'Check again'}
    </button>
  </section>;
  return <section ref={section} className="map-situation" aria-label={`Situation: ${scene.name}`} tabIndex={-1}>
    <div className="map-situation-head">
      <Radar size={17} aria-hidden="true"/>
      <strong>{scene.name}</strong>
      <button type="button" className="map-situation-alert" aria-label="Alert me" aria-disabled={busy || reporting}
        title="Review an alert for this situation" onClick={() => { if (!busy && !reporting) onAlert(); }}>
        <Bell size={14} aria-hidden="true"/>{creatingAlert ? 'Opening…' : 'Alert me'}
      </button>
      <button type="button" className="map-situation-stop" onClick={event => {
        const feed = event.currentTarget.closest('.map-geo-panel');
        feed?.querySelector<HTMLElement>('.map-geo-tabs [aria-pressed=true]')?.focus();
        onStop();
      }} title="Stop watching. The situation stays in Situations."
        aria-label={`Stop watching ${scene.name}`}><X size={15} aria-hidden="true"/></button>
    </div>
    {watch.question && <SituationQuestion watch={watch} busy={busy || !!reporting || !!unavailable} onAnswer={onAnswer}/>}
    <div className="map-situation-actions">
      <button type="button" aria-pressed={focus} onClick={() => onFocus(!focus)}
        aria-label={'Only this situation · ' + (inArea + (context?.related.length || 0)).toLocaleString() + ' stories'}
        title={focus ? 'Show all places' : 'Filter the feed to this situation'}>
        <ListFilter size={14} aria-hidden="true"/>This situation <span>{(inArea + (context?.related.length || 0)).toLocaleString()}</span>
      </button>
      <button type="button" aria-disabled={busy || reporting || unavailable} onClick={() => { if (!busy && !reporting && !unavailable) onReport(); }}
        aria-label="Send to Report Studio" title="Create a situation report to review in Report Studio">
        <FileText size={14} aria-hidden="true"/>{reporting ? 'Opening…' : 'Report Studio'}
      </button>
    </div>
    <div className="map-situation-checks" data-widgets={Boolean(widgets) || undefined}>
      <SituationObservations key={scene.id + ':layers'} tracking={tracking}/>
      <SituationEvidence key={scene.id} watch={watch} checks={checks} onReviewAccess={onReviewAccess} busy={busy || !!reporting || !!unavailable || !!review} onClearVerified={onClearVerified}/>
      {widgets}
    </div>
    {(busy || notice || review) && <p ref={message} className="map-situation-notice" role="status">
      {creatingAlert ? 'Opening Alerts…' : accessing ? 'Checking access…' : busy ? 'Saving changes…' : review
        ? review.allowed ? 'Report Studio can use this saved situation. Removing access leaves Alerts unchanged.'
          : 'Report Studio needs access to this saved situation, including your notes and checks. Alerts access stays unchanged.'
        : notice}
      {review && !busy && <span className="map-situation-recovery">
        <button type="button" onClick={review.confirm}>{review.allowed ? 'Remove access' : review.open ? 'Allow and open draft' : 'Allow Report Studio'}</button>
        <button type="button" onClick={review.cancel}>Cancel</button>
      </span>}
      {onRetry && !busy && !review && <span className="map-situation-recovery">
        <button type="button" onClick={onRetry}>Try again</button>
        {onReviewSource && <button type="button" onClick={onReviewSource}>Unified Files</button>}
      </span>}
    </p>}
  </section>;
}

export function SituationChip({ scene, showPosts, onTogglePosts, onAlert, focus, busy, unavailable, accessLabel, checking, onCheck, reporting, onFocus, onShowFeed, onGo, onReport, onViews, onStop }: SituationControls & {
  showPosts?: boolean;
  onTogglePosts?(): void;
  onShowFeed?(): void;
  onGo(): void;
  onViews(): void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const last = useRef(false);
  const menuId = useId();
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]') || [])];
  useLayoutEffect(() => {
    const popover = menu.current;
    if (!open || !popover) return;
    const map = popover.closest('.world-map-chrome');
    const fit = () => {
      if (!map) return;
      const limit = map.getBoundingClientRect();
      popover.style.removeProperty('translate');
      const bounds = popover.getBoundingClientRect();
      const offset = Math.max(limit.left + 8 - bounds.left, Math.min(0, limit.right - 8 - bounds.right));
      popover.style.translate = offset + 'px 0';
      popover.style.maxHeight = Math.max(48, limit.bottom - bounds.top - 12) + 'px';
    };
    fit();
    const options = items();
    options[last.current ? options.length - 1 : 0]?.focus();
    if (!map) return;
    const observer = new ResizeObserver(fit);
    observer.observe(map);
    return () => observer.disconnect();
  }, [open]);
  useEffect(() => {
    const owner = root.current?.ownerDocument;
    if (!open || !owner) return;
    const close = (event: Event) => {
      if (!isNode(event.target) || !root.current?.contains(event.target)) setOpen(false);
    };
    owner.addEventListener('pointerdown', close, true);
    owner.addEventListener('focusin', close);
    return () => {
      owner.removeEventListener('pointerdown', close, true);
      owner.removeEventListener('focusin', close);
    };
  }, [open]);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const act = (action: () => void) => () => {
    dismiss();
    action();
  };
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      dismiss();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const options = items();
    const index = options.findIndex(option => option === event.currentTarget.ownerDocument.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (index + step + options.length) % options.length;
    options[next]?.focus();
  };
  return <div ref={root} className="world-situation-chip">
    <button ref={trigger} type="button" className="world-bar-button" data-on aria-haspopup="menu"
      aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => { last.current = false; setOpen(value => !value); }}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        event.stopPropagation();
        last.current = event.key === 'ArrowUp';
        setOpen(true);
      }}
      title={unavailable ? accessLabel : `Watching ${scene.name}`} aria-label={unavailable ? accessLabel : `Situation: ${scene.name}`}>
      <MapPin aria-hidden="true"/><span>{unavailable ? 'Situation' : scene.name}</span><span className="world-situation-short">{unavailable ? 'Situation' : scene.name.length <= 12 ? scene.name : 'Watching'}</span>
      <ChevronDown aria-hidden="true" className="world-situation-caret"/>
    </button>
    {open && <div id={menuId} ref={menu} className="world-theme-menu world-situation-menu" role="menu"
      aria-label={unavailable ? 'Situation' : `Situation ${scene.name}`} onKeyDown={navigate}>
      <div className="world-situation-menu-title"><Radar size={16} aria-hidden="true"/><strong>{unavailable ? (checking ? 'Checking access…' : 'Check this situation') : scene.name}</strong></div>
      {unavailable && <button type="button" tabIndex={-1} role="menuitem" className="world-theme-option" aria-disabled={checking}
        onClick={checking ? undefined : act(onCheck)}><Radar aria-hidden="true"/><span><strong>{checking ? 'Checking…' : 'Check again'}</strong><small>Confirm the saved situation in Unified Memory</small></span></button>}
      {onShowFeed && <button type="button" tabIndex={-1} role="menuitem" className="world-theme-option" onClick={act(onShowFeed)}>
        <PanelRight aria-hidden="true"/><span><strong>Show in Live Geo Feed</strong></span>
      </button>}
      <button type="button" tabIndex={-1} role="menuitemcheckbox" aria-checked={focus} aria-disabled={unavailable} className="world-theme-option"
        onClick={unavailable ? undefined : act(() => onFocus(!focus))}>
        {focus ? <Check aria-hidden="true"/> : <ListFilter aria-hidden="true"/>}
        <span><strong>Only this situation</strong></span><span aria-hidden="true" className="map-situation-switch"></span>
      </button>
      {onTogglePosts && !unavailable && <button type="button" tabIndex={-1} role="menuitemcheckbox"
        aria-checked={!!showPosts} className="world-theme-option" onClick={act(onTogglePosts)}>
        <MessagesSquare aria-hidden="true"/><span><strong>Social labels on map</strong></span>
        <span aria-hidden="true" className="map-situation-switch"/>
      </button>}
      <button type="button" tabIndex={-1} role="menuitem" className="world-theme-option" aria-disabled={unavailable} onClick={unavailable ? undefined : act(onGo)}>
        <LocateFixed aria-hidden="true"/><span><strong>Go to the area</strong></span>
      </button>
      <button type="button" tabIndex={-1} role="menuitem" className="world-theme-option" aria-disabled={busy || reporting || unavailable}
        onClick={busy || reporting || unavailable ? undefined : act(onReport)}>
        <FileText aria-hidden="true"/><span><strong>{reporting ? 'Opening report…' : 'Send to Report Studio'}</strong></span>
      </button>
      <button type="button" tabIndex={-1} role="menuitem" className="world-theme-option" aria-disabled={busy || reporting || unavailable}
        onClick={busy || reporting || unavailable ? undefined : act(onAlert)}>
        <Bell aria-hidden="true"/><span><strong>Alert me</strong></span>
      </button>
      <button type="button" tabIndex={-1} role="menuitem" className="world-theme-option" onClick={act(onViews)}>
        <Radar aria-hidden="true"/><span><strong>Situations and map settings</strong></span>
      </button>
      <button type="button" tabIndex={-1} role="menuitem" className="world-theme-option" onClick={act(() => {
        root.current?.closest('[role=toolbar]')?.querySelector<HTMLElement>('button')?.focus();
        onStop();
      })}>
        <X aria-hidden="true"/><span><strong>Stop watching</strong><small>Keep the saved situation</small></span>
      </button>
    </div>}
  </div>;
}
