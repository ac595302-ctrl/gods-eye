import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import WaitButton from '../../../shared/ui/WaitButton';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, Copy, FileText, Plus, Table2, ChartNoAxesCombined } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { useKeptState } from '../../../platform/keptState';
import { ALERT_TIERS, alertTotal, type AlertTier } from '../shared/alertRanking';
import type { Alert, AlertQuality, SportsAlertDraft } from '../shared/alertTypes';
import { alertsApi, digestMarkdown, invalidateSituationSnapshot, useAlertsSnapshot } from '../runtime/alertsClient';
import { invalidatedSources } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { onAlertsRequest, type AlertSeed } from '../runtime/alertSignals';
import AlertDetail from './AlertDetail';
import { RulesPage } from './AlertRulesView';
import { useMarketRules } from '../../stock-desk/ui/lib/marketRules';
import { AddChannel, ChannelDetail, DeliveryRail, NotificationSettings } from './AlertDeliveryView';
import { alertOrigin, relativeTime, shortReason, alertExcerpt, evidenceOf, inboxTier, standsOn } from './alertFormat';
import { AlertsByCause, AlertsByDay, AlertsMonthCount } from './AlertVisuals';
import { datasetRowsWord } from '../shared/datasetAlertText';
import './alerts.css';

/** Alerts (7 Dec 2026): what changed that matters, ranked. Rules, developing stories and filings open alerts; a fixed
 * ranking (independent publishers, speed, primary documents, filing items, your keywords) sorts them into Interrupt,
 * Digest and Log. Opening this window reads one small file on the server; nothing runs a model.
 *
 * The Inbox leads with actionable alerts, today's digest and a compact activity summary.
 * The detailed month, cause and week analysis opens on request. Opened alerts, rules and delivery retain their working views. */
type Section = 'inbox' | 'rules' | 'delivery';
/** `datasetRule` with a rule ID opens that data rule (a dataset's use, from a Sheet's Used in); without, a new one. */
type Request = { sportsRule?: {ruleId?:string;seed?:Partial<SportsAlertDraft>}; marketRule?: {ruleId?:string;symbol?:string}; alertId?: string; seed?: AlertSeed; datasetRule?: { datasetId: string; ruleId?: string }; view?: Section; sequence?: number };
const requestOf = (launchData: unknown): Request | null => {
  const value = launchData && typeof launchData === 'object' ? (launchData as { alertsRequest?: Request }).alertsRequest : undefined;
  return value && typeof value === 'object' ? value : null;
};

/** A heading with its count as a small figure; a reader hears "Name · 3". */
const Counted = ({ name, count }: { name: string; count: number }) => <h2>{name}<span className="sr-only"> · </span><small className="ge-figure">{count}</small></h2>;

/** What each level asks of the person, under its name. */
const TIER_WORDS: Record<AlertTier, string> = { interrupt: 'Priority reflects your rules and alert ranking.', digest: 'Worth a look today.', log: 'Single matches, kept for 30 days.' };

function AlertRow({ alert, selected, onSelect }: { alert: Alert; selected: boolean; onSelect(): void }) {
  const unseen = !alert.seen && alert.tier !== 'log', score = alertTotal(alert);
  const evidence = evidenceOf(alert.sources), social = !!evidence.posts.length;
  const sources = evidence.publishers;
  const count = `${evidence.accounts.length} account${evidence.accounts.length === 1 ? '' : 's'}`;
  return <button type="button" className="alerts-row" data-alert={alert.id} data-social={social || undefined} data-tier={alert.tier} data-unseen={unseen} aria-current={selected} onClick={onSelect}>
    <span className="sr-only">{inboxTier[alert.tier]} · {alert.desk ? 'Desk observation' : alert.dataset ? 'Data' : social ? 'Social report' : `Score ${score}`}{unseen ? ' · New' : ''}{alert.state !== 'open' ? ` · ${alert.state}` : ''}. </span>
    {!social && <span className="alerts-row-figure" aria-hidden="true">{alert.desk ? <><Table2 /><i>{alert.desk.desk==='sports'?'sports':'market'}</i></> : alert.dataset ? <><Table2 /><i>data</i></> : <><b className="ge-figure">{sources}</b><i>source{sources === 1 ? '' : 's'}</i>{score > 0 && <span className="alerts-row-meter"><span style={{ width: `${score}%` }} /></span>}</>}</span>}
    <span className="alerts-row-body">
      <strong>{social ? alertExcerpt(alert.title, 78) : alert.title}</strong>
      {social ? <span className="alerts-row-why">{standsOn(alert)} · {count}</span> : alert.signals[0] && <span className="alerts-row-why">{shortReason(alert)}</span>}
      {alert.personal?.signals[0] && <span className="alerts-row-why">{alert.personal.signals[0].text}</span>}
      <span className="alerts-row-meta">
        {unseen && <b data-kind="new" aria-hidden="true">New</b>}
        {alert.state !== 'open' && <b aria-hidden="true">{alert.state}</b>}
        {!social && <><small className="alerts-whole">{alert.desk ? alert.desk.provider : alert.dataset ? datasetRowsWord(alert.dataset.rows.length) : score > 0 ? `Score ${score}` : standsOn(alert)}</small><small>{alertOrigin(alert)}</small></>}<small className="alerts-whole">Updated {relativeTime(alert.updatedAt)}</small>
      </span>
    </span>
  </button>;
}

/** Digest actions are available immediately, including when analytics are collapsed. */
function DigestCard({ alerts }: { alerts: Alert[] }) {
  const openWindow = useAppStore(store => store.openWindow);
  const owner = useOwnerWindow();
  const [note, setNote] = useState<string | null>(null);
  const digest = useMemo(() => digestMarkdown(alerts), [alerts]);
  const saveWord = async () => {
    try {
      const { markdownDocx } = await import('../../../platform/export/ooxml/docx');
      const blob = await markdownDocx(digest.title, digest.markdown);
      const link = owner.document.createElement('a');
      link.href = URL.createObjectURL(blob); link.download = `${digest.title.replace(/[^\p{L}\p{N} ,-]+/gu, '')}.docx`;
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      setNote('The Word file was saved to your downloads.');
    } catch (error) { setNote(error instanceof Error ? error.message : 'The Word file could not be made.'); }
  };
  return <div className="alerts-week alerts-digest ge-card">
    <section aria-label="Today's digest">
      <h3>Today's digest</h3>
      <p className="alerts-digest-count">{digest.count ? `${digest.count === 1 ? '1 alert' : `${digest.count} alerts`} at high priority or Digest` : 'No alert at high priority or Digest yet'}.</p>
      <div className="alerts-actions">
        <button type="button" className="ge-btn" disabled={!digest.count} onClick={() => void owner.navigator.clipboard.writeText(digest.markdown).then(() => setNote('Today\'s digest is copied as Markdown.'), () => setNote('The digest could not be copied.'))}><Copy />Copy as Markdown</button>
        <button type="button" className="ge-btn" disabled={!digest.count} onClick={() => { openWindow('report-studio', 'Report Studio', { question: 'Turn today\'s alerts digest into a short brief: what happened, what is confirmed by several sources, and what to watch next.', answer: digestMarkdown(alerts, new Date(), { forModels: true }).markdown }); setNote('Report Studio opened with today\'s digest. Nothing runs until you start it.'); }}><FileText />Draft a report</button>
        <WaitButton className="ge-btn" disabled={!digest.count} onPress={saveWord} icon={<FileText />} waiting="Making the file…">Save as Word</WaitButton>
      </div>
      {note && <p className="alerts-status" role="status">{note}</p>}
    </section>
  </div>;
}

/** The existing weekly measures remain available with their quality context. */
function WeekActivity({ quality, failed }: { quality: AlertQuality | null; failed: boolean }) {
  return <div className="alerts-week ge-card">
    <section aria-label="Last 7 days">
      <h3>Last 7 days</h3>
      {quality ? <>
        <dl className="alerts-figures">
          <div><dt>High priority</dt><dd className="ge-figure">{quality.created.interrupt.toLocaleString()}</dd></div>
          <div><dt>Digest</dt><dd className="ge-figure">{quality.created.digest.toLocaleString()}</dd></div>
          <div><dt>Log</dt><dd className="ge-figure">{quality.created.log.toLocaleString()}</dd></div>
          <div><dt>High priority per day</dt><dd className="ge-figure">{quality.interruptsPerDay}</dd></div>
        </dl>
        <p className="alerts-note">Deliveries: {quality.deliveries.sent} sent · {quality.deliveries.failed} failed · {quality.deliveries.queued} waiting for one click.</p>
        <p className="alerts-note">{quality.interruptPrecision === null ? 'Press More like this or Less like this on an alert to see how often a high-priority alert was useful.' : `${Math.round(quality.interruptPrecision * 100)}% of the high-priority alerts you judged were important (${quality.feedback.important} important, ${quality.feedback.notImportant} not important in all).`}</p>
      </> : <p className={`alerts-note ${failed ? '' : 'ge-late'}`} role="status">{failed ? 'The week\'s figures could not be read.' : 'Reading the week\'s figures…'}</p>}
    </section>
  </div>;
}

export default function AlertsWorkspace({ launchData }: { launchData?: unknown }) {
  const ownerWindow = useOwnerWindow();
  const snapshot = useAlertsSnapshot();
  const openWindow = useAppStore(store => store.openWindow);
  const [section, setSection] = useState<Section>('inbox');
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const analysisId = useId(), analysisHeading = useRef<HTMLHeadingElement>(null), analysisToggle = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [ruleView, setRuleView] = useState<string>('story:new');
  const [deliveryView, setDeliveryView] = useState<string>('notifications');
  const [seed, setSeed] = useState<AlertSeed | null>(null);
  const seedRef = useRef(seed); seedRef.current = seed;
  const [seedStatus, setSeedStatus] = useState<{seed:AlertSeed|null;pending:boolean;problem:string}>({seed:null,pending:false,problem:''});
  const seedPending = seedStatus.seed === seed && seedStatus.pending, seedProblem = seedStatus.seed === seed ? seedStatus.problem : '';
  const [memoryRevision, setMemoryRevision] = useState(0);
  const qualityVersion = useRef(0);
  const retryMemory = useRef<() => void>(() => undefined);
  const [sportsSeed,setSportsSeed]=useState<Partial<SportsAlertDraft>|null>(null),[marketSymbol,setMarketSymbol]=useState('');
  const [dataSeed, setDataSeed] = useState<string | null>(null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [logShown, setShowLog] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quality, setQuality] = useKeptState<AlertQuality | null>('alerts:quality', null);
  const [qualityFailed, setQualityFailed] = useState(false);
  const handled = useRef<number | undefined>(undefined);
  const [marking, setMarking] = useState(false);
  const markAll = () => { setMarking(true); setError(null); void alertsApi.seen('all').catch(problem => setError(problem instanceof Error ? problem.message : 'The alerts were not marked read.')).finally(() => setMarking(false)); };

  const load = useCallback(() => alertsApi.load().then(() => setError(null), problem => setError(problem instanceof Error ? problem.message : 'Alerts could not be read.')), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, running = false, again = false, stopped = false, serial = 0;
    const schedule = () => { if (!timer) timer = setTimeout(() => { timer = undefined; void refresh(); }, 300); };
    const refresh = async () => {
      if (running) { again = true; return; }
      running = true; again = false;
      const version = serial, selected = seedRef.current;
      const check = selected?.situation?.parent ? alertsApi.situationCheck(selected.situation, selected.name) : Promise.resolve(null);
      const [, result] = await Promise.allSettled([load(), check]);
      if (!stopped && version === serial && selected === seedRef.current && selected?.situation?.parent) {
        if (result.status === 'fulfilled' && result.value?.current) setSeedStatus({seed:selected,pending:false,problem:''});
        else setSeedStatus({seed:selected,pending:true,problem:'The saved situation changed or could not be checked. Reopen it in World Map, or retry.'});
      }
      running = false;
      if (!stopped && (again || version !== serial)) schedule();
    };
    const changed = (event: Event) => {
      const ids = invalidatedSources(event), selected = seedRef.current;
      const source = selected?.situation?.parent?.sources[0]?.sourceId;
      const policyOnly = (event as CustomEvent<{kind?:string}>).detail?.kind === 'policy';
      const checkSeed = !!source && (!ids || ids.includes(source)) && !policyOnly;
      const checkSnapshot = invalidateSituationSnapshot(event);
      if (!checkSeed && !checkSnapshot) return;
      serial++; if (running) again = true;
      if (checkSeed) setSeedStatus({seed:selected,pending:true,problem:''});
      qualityVersion.current++;
      setQuality(null); setMemoryRevision(value => value + 1); schedule();
    };
    retryMemory.current = () => { serial++; setSeedStatus({seed:seedRef.current,pending:true,problem:''}); schedule(); };
    window.addEventListener('world-memory:invalidated', changed);
    return () => { stopped = true; if (timer) clearTimeout(timer); window.removeEventListener('world-memory:invalidated', changed); retryMemory.current = () => undefined; };
  }, [load, setQuality]);
  // The watcher reports each new, raised or changed alert; the list refreshes once per burst.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = () => { if (!timer) timer = setTimeout(() => { timer = null; void load(); }, 600); };
    window.addEventListener('gods-eye:alerts-changed', changed);
    return () => { window.removeEventListener('gods-eye:alerts-changed', changed); if (timer) clearTimeout(timer); };
  }, [load]);
  // A notification, the Feed's bell or another feature asks for an alert, a drafted rule or a section.
  const [asked, setAsked] = useState<Request | null>(null);
  useEffect(() => onAlertsRequest(setAsked), []);
  useEffect(() => {
    const request = [requestOf(launchData), asked].filter(item => item !== null).sort((a, b) => (b.sequence || 0) - (a.sequence || 0))[0];
    if (!request || request.sequence === handled.current) return;
    handled.current = request.sequence;
    if (request.alertId) { setSection('inbox'); setSelected(request.alertId); setFilter('all'); }
    else if (request.sportsRule) { setSection('rules');setSportsSeed(request.sportsRule.seed || null);setRuleView(`sports:${request.sportsRule.ruleId||'new'}`); }
    else if(request.marketRule){setSection('rules');setMarketSymbol(request.marketRule.symbol||'');setRuleView(`price:${request.marketRule.ruleId||'new'}`);}
    else if (request.seed) { setSection('rules'); setSeed(request.seed); setRuleView('new'); }
    else if (request.datasetRule?.ruleId) { setSection('rules'); setDataSeed(null); setRuleView(`data:${request.datasetRule.ruleId}`); }
    else if (request.datasetRule) { setSection('rules'); setDataSeed(request.datasetRule.datasetId); setRuleView('data:new'); }
    else if (request.view) setSection(request.view);
  }, [launchData, asked]);

  const alerts = snapshot?.alerts || [];
  const visible = alerts.filter(alert => filter === 'all' || alert.state === 'open');
  const byTier = useMemo(() => Object.fromEntries(ALERT_TIERS.map(tier => [tier, visible.filter(alert => alert.tier === tier)])) as Record<AlertTier, Alert[]>, [visible]);
  const current = selected ? alerts.find(alert => alert.id === selected) || null : null;
  const rules = snapshot?.rules || [];
  const channels = snapshot?.settings.channels || [];
  const datasetRules = snapshot?.datasetRules || [], sportsRules=snapshot?.settings.sportsRules || [], market = useMarketRules();
  const selectedChannel = channels.find(channel => channel.id === deliveryView) || null;
  const watchSports = section === 'rules' && sportsRules.some(rule => rule.enabled);
  useEffect(() => {
    if (!watchSports) return;
    const timer = startVisibilityOwnedInterval(load, 60_000, { ownerWindow });
    return () => timer.stop();
  }, [watchSports, load, ownerWindow]);
  const openInterrupts = alerts.filter(alert => alert.state === 'open' && alert.tier === 'interrupt').length;
  const overview = section === 'inbox' && !selected;

  // The month's and the week's figures are read when the Inbox opens on its overview, and again when the list changes.
  useEffect(() => {
    if (!overview) return undefined;
    let stale = false; const version=qualityVersion.current;
    void alertsApi.quality(7).then(next => { if (!stale && version===qualityVersion.current) { setQuality(next); setQualityFailed(false); } }, () => { if (!stale && version===qualityVersion.current) setQualityFailed(true); });
    return () => { stale = true; };
  }, [overview, alerts.length, memoryRevision]);

  const inWaitingState = !!snapshot && !snapshot.problem && !alerts.length && !quality && !qualityFailed && !error;
  const quiet = !!snapshot && !snapshot.problem && !alerts.length && quality?.month?.total === 0;
  const addRule = () => { setSection('rules'); setSeed(null); setRuleView('new'); };
  // The way out of an opened alert is the first thing on its page: Overview at the top left (Escape does the same), then
  // where the alert stands in the list, with the one before and the one after it.
  const app = useRef<HTMLDivElement>(null);
  const back = () => {
    const left = selected;
    setSelected(null);
    // The keyboard and the eye return to the alert that was open.
    if (left) requestAnimationFrame(() => { const row = [...app.current?.querySelectorAll<HTMLElement>('[data-alert]') || []].find(item => item.dataset.alert === left); row?.focus({ preventScroll: true }); row?.scrollIntoView({ block: 'nearest' }); });
  };
  const showLog = logShown ?? !(byTier.interrupt?.length || byTier.digest?.length);
  const order = [...byTier.interrupt || [], ...byTier.digest || [], ...(showLog ? byTier.log || [] : [])], at = order.findIndex(alert => alert.id === selected);
  const step = (by: number) => { const next = order[at + by]; if (next) { setSelected(next.id); requestAnimationFrame(() => app.current?.querySelector('.alerts-row[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })); } };
  const crumb = <div className="alerts-crumb">
    <button type="button" className="ge-btn" onClick={back}><ArrowLeft aria-hidden="true" />Overview</button>
    {at >= 0 && order.length > 1 && <span className="alerts-crumb-place"><span className="ge-figure">{at + 1} of {order.length}</span>
      <button type="button" className="ge-btn ge-btn-icon" aria-label="Alert before this one" title="Alert before this one" disabled={at === 0} onClick={() => step(-1)}><ChevronUp aria-hidden="true" /></button>
      <button type="button" className="ge-btn ge-btn-icon" aria-label="Alert after this one" title="Alert after this one" disabled={at === order.length - 1} onClick={() => step(1)}><ChevronDown aria-hidden="true" /></button></span>}
  </div>;
  const list: ReactNode = <div className="alerts-side alerts-inbox ge-card">
    <div className="alerts-inbox-head">
      {overview && <h2 className="alerts-inbox-title">What needs your attention</h2>}
      <div className="alerts-pills" role="radiogroup" aria-label="Show">
        <label><input type="radio" name="alerts-filter" checked={filter === 'open'} onChange={() => setFilter('open')} />Open</label>
        <label><input type="radio" name="alerts-filter" checked={filter === 'all'} onChange={() => setFilter('all')} />All, 30 days</label>
      </div>
    </div>
    {!snapshot && !error && <p className="alerts-muted ge-late" role="status">Reading alerts…</p>}
    {snapshot && !visible.length && <div className="alerts-empty">
      <p>{alerts.length ? 'No open alert. Handled, snoozed and dismissed alerts are under All, 30 days.' : 'No alerts yet. New reports are ranked as they arrive.'}</p>
    </div>}
    {(['interrupt', 'digest'] as const).map(tier => byTier[tier]?.length ? <section key={tier} className="alerts-group" data-tier={tier} aria-label={inboxTier[tier]} aria-description={TIER_WORDS[tier]}>
      <Counted name={inboxTier[tier]} count={byTier[tier].length} />{!overview && <p className="alerts-tier-words">{TIER_WORDS[tier]}</p>}
      {byTier[tier].map(alert => <AlertRow key={alert.id} alert={alert} selected={alert.id === selected} onSelect={() => setSelected(alert.id)} />)}
    </section> : null)}
    {!!byTier.log?.length && <section className="alerts-group" aria-label="Log">
      {!byTier.interrupt?.length && !byTier.digest?.length && <p className="alerts-muted">No high-priority or Digest alerts.</p>}
      <button type="button" className="alerts-text-button" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>{showLog ? 'Hide' : 'Show'} {byTier.log.length} logged match{byTier.log.length === 1 ? '' : 'es'}</button>
      {showLog && byTier.log.map(alert => <AlertRow key={alert.id} alert={alert} selected={alert.id === selected} onSelect={() => setSelected(alert.id)} />)}
    </section>}
  </div>;

  return <div className="alerts-host"><div className="alerts-app" ref={app}>
    <header className="alerts-top">
      <h1 className="sr-only">Alerts</h1>
      <nav className="ge-tabs" aria-label="Alerts sections">
        <button type="button" className="ge-tab" aria-current={section === 'inbox'} onClick={() => { if (section === 'inbox') setSelected(null); setSection('inbox'); }}>Inbox{!!snapshot?.unseen && <small className="ge-figure">{snapshot.unseen}<span className="sr-only"> new</span></small>}</button>
        <button type="button" className="ge-tab" aria-current={section === 'rules'} onClick={() => setSection('rules')}>Rules<small className="ge-figure">{rules.length + 1 + (snapshot?.settings.stories.length ?? 0) + datasetRules.length + sportsRules.length + (market.data?.rules.length || 0)}</small></button>
        <button type="button" className="ge-tab" aria-current={section === 'delivery'} onClick={() => setSection('delivery')}>Delivery</button>
      </nav>
      <div className="alerts-top-end">
        {snapshot && <p className="alerts-top-state" data-open={openInterrupts > 0 || undefined}>{openInterrupts ? <><b className="ge-figure">{openInterrupts}</b> open high-priority alert{openInterrupts === 1 ? '' : 's'}</> : 'No open high-priority alerts'}</p>}
        {!!snapshot?.unseen && <button type="button" className="ge-btn ge-btn-small" disabled={marking} onClick={markAll}>Mark all read</button>}
      </div>
    </header>
    {(error || snapshot?.problem) && <div className="alerts-problems">
      {error && <p className="alerts-error" role="alert">{error}</p>}
      {snapshot?.problem && <p className="alerts-error" role="alert">{snapshot.problem}</p>}
    </div>}

    {/* Nothing in 30 days: one sentence and the way to a rule, not a chart of zeros and three empty cards. */}
    {overview && quiet && <div className="alerts-scroll"><section className="ge-start" aria-label="Inbox">
      <h2>No alerts yet</h2>
      <p>{rules.length || datasetRules.length ? 'New reports are ranked as they arrive.' : !snapshot.settings.stories.some(rule => rule.enabled) ? 'No rule is on. Add one for a subject you follow.' : 'A story that many publishers carry opens one by itself. Add a rule for a subject you follow.'}</p>
      <div className="ge-start-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={addRule}><Plus size={14} aria-hidden="true" />Add a rule</button></div>
    </section></div>}

    {overview && inWaitingState && <div className="alerts-scroll"><p className="alerts-muted" role="status">Reading alerts…</p></div>}
    {overview && !quiet && !inWaitingState && <div className="alerts-scroll"><div className="alerts-page">
      <div className="alerts-cols">
        {list}
        {(snapshot || error) && <aside className="alerts-overview-side" aria-label="Digest and alert activity">
          <DigestCard alerts={alerts} />
          <section className="alerts-activity ge-card" aria-label="Alert activity">
            <h3><ChartNoAxesCombined size={16} aria-hidden="true" />Alert activity</h3>
            {quality?.month ? <AlertsMonthCount month={quality.month} />
              : <p className={`alerts-note ${quality || qualityFailed ? '' : 'ge-late'}`} role="status">{quality ? 'No 30-day figures available.' : qualityFailed ? 'The 30-day figures could not be read.' : 'Reading 30-day activity…'}</p>}
            <button type="button" ref={analysisToggle} className="ge-btn alerts-analysis-toggle" aria-expanded={analysisOpen} aria-controls={analysisOpen ? analysisId : undefined}
              onClick={() => {
                setAnalysisOpen(!analysisOpen);
                if (!analysisOpen) requestAnimationFrame(() => { analysisHeading.current?.focus({preventScroll:true}); analysisHeading.current?.scrollIntoView({block:'start'}); });
              }}>{analysisOpen ? 'Hide activity analysis' : 'View activity analysis'}{analysisOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</button>
          </section>
        </aside>}
      </div>
      {analysisOpen && (snapshot || error) && <section id={analysisId} className="alerts-analysis" aria-label="Activity analysis">
        <header className="alerts-analysis-header"><h2 ref={analysisHeading} tabIndex={-1}>Activity analysis</h2><button type="button" className="ge-btn" onClick={() => {setAnalysisOpen(false); requestAnimationFrame(() => analysisToggle.current?.focus());}}>Close analysis</button></header>
        <section className="alerts-hero ge-card" aria-label="Last 30 days">
          <h3>Alert history</h3>
          {quality?.month ? <AlertsByDay month={quality.month} watching={!snapshot || snapshot.settings.stories.some(rule => rule.enabled)} />
            : <p className="alerts-note" role="status">{quality || qualityFailed ? 'No 30-day figures available.' : 'Reading 30-day activity…'}</p>}
        </section>
        <div className="alerts-causes ge-card">
          {quality?.month ? <AlertsByCause month={quality.month} /> : <section className="alerts-rank" aria-label="What opened them"><h3>What opened them</h3><p className="alerts-note" role="status">{quality || qualityFailed ? 'No 30-day figures available.' : 'Reading 30-day activity…'}</p></section>}
        </div>
        <WeekActivity quality={quality} failed={qualityFailed} />
      </section>}
    </div></div>}

    {section === 'inbox' && selected && <div className="alerts-split" data-view="alert" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); back(); } }}>
      {crumb}
      {list}
      <div className="alerts-pane" key={selected}>
        {current?.deskUnavailable ? <section className="alerts-card ge-card" role="status"><h2>Desk alert evidence unavailable</h2><p>The source changed, was withdrawn, or no longer grants Alerts access.</p><button type="button" className="ge-btn ge-btn-small" onClick={()=>void load()}>Retry</button></section> : current?.situationUnavailable ? <section className="alerts-card ge-card" role="status"><h2>Situation alert unavailable</h2><p>The saved situation or one of its matched reports changed or could not be confirmed. The alert is kept; check its sources in Unified Memory.</p><button type="button" className="ge-btn ge-btn-small" onClick={() => void load()}>Retry</button></section>
          : current ? <AlertDetail alert={current} rule={current.dataset ? null : rules.find(rule => rule.id === current.ruleId) || null} channels={channels} openWindow={openWindow} />
          : snapshot ? <p className="alerts-muted">That alert is no longer kept: alerts are kept for 30 days.</p> : null}
      </div>
    </div>}

    {section === 'rules' && (snapshot ? <>
      {seedPending && seed && <section className="alerts-card ge-card" role="status"><p>{seedProblem || 'Checking the saved situation and its access…'}</p>
        {seedProblem && <><button type="button" className="ge-btn ge-btn-small" onClick={() => retryMemory.current()}>Retry</button>{' '}
          <button type="button" className="ge-btn ge-btn-small" onClick={() => { setSeed(null); setRuleView('new'); }}>Create independent word alert</button></>}</section>}
      <div className="alerts-rules-pane" hidden={seedPending && !!seed}><RulesPage snapshot={snapshot} market={market} sportsSeed={sportsSeed} marketSymbol={marketSymbol} view={ruleView} seed={seed} dataSeed={dataSeed} openWindow={openWindow} onView={next => { setRuleView(next); setSeed(null); if(next!=='sports:new')setSportsSeed(null);if(next!=='price:new')setMarketSymbol(''); if (next !== 'data:new') setDataSeed(null); }} /></div></>
      : !error && <p className="alerts-muted alerts-wait ge-late" role="status">Reading your rules…</p>)}

    {section === 'delivery' && <div className="alerts-split" data-view="delivery">
      <div className="alerts-side ge-card">
        <section className="alerts-group" aria-label="Delivery targets"><Counted name="Targets" count={channels.length} />
          <DeliveryRail channels={channels} selected={deliveryView} onSelect={setDeliveryView} /></section>
      </div>
      <div className="alerts-pane">
        {snapshot && (deliveryView === 'notifications' ? <NotificationSettings settings={snapshot.settings} />
          : selectedChannel ? <ChannelDetail channel={selectedChannel} onRemoved={() => setDeliveryView('notifications')} />
          : <AddChannel onAdded={channel => setDeliveryView(channel.id)} />)}
      </div>
    </div>}
  </div></div>;
}
