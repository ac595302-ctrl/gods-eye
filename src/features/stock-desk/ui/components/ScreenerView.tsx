import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Bookmark, Columns3, Download, Filter, Folder, RefreshCw, RotateCcw, Save, Sparkles, Target, Trash2, X } from 'lucide-react';
import { stableHash } from '../../../../utils/stableHash';
import { useRunningWork } from '../../../../platform/sessions/runningWork';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { keepAlcoScreenerRun, runAlcoScreener, type AlcoScreenerCandidate, type AlcoScreenerFilters, type AlcoScreenerMode, type AlcoScreenerResponse } from '../lib/api';
import type { CanonicalAlcoRefs } from '../lib/canonicalMarket';
import { downloadCsv } from '../lib/downloadCsv';
import { downloadMarketReceipt, marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { createMarketRule } from '../lib/marketRules';
import { SCREEN_PRESETS } from '../lib/screenPresets';
import { SAVED_SCREENERS_KEY, SAVED_SCREENERS_LIMIT, SCREENERS_RESTORED_EVENT, changeSavedScreeners } from '../lib/screenerTrash';
import { useStockListMemory } from '../lib/stockListsMemory';
import { LATE_FIELDS, NUMBER_FIELD_IDS, NUMBER_FIELDS, SCREEN_LIMITS, SCREEN_PLACES, START_SCREEN, isNumberRule, ruleWords, screenFromFilters, screenToFilters, screenWords, testNumber, type Screen } from '../../shared/screenRules';
import { COLUMN_IDS, MAX_COLUMNS, SCREEN_COLUMNS, START_COLUMNS, readColumns, screenCsv, type ColumnId } from '../../shared/screenTable';
import { readScreenWords } from '../../shared/screenWords';
import { DeskComposer, DeskPopover, ScopeMenu, modelChoice } from './DeskParts';
import { useQuoteMap } from './LiquidMarketWidgets';
import { ScreenPicture, type PicturePoint } from './ScreenPicture';
import { ScreenRuleBar } from './ScreenRules';
import { ScreenTable, rowNumbers } from './ScreenTable';

type SavedScreener = {
  id: string; title: string; prompt: string; mode: AlcoScreenerMode; filters: AlcoScreenerFilters; results: AlcoScreenerCandidate[]; createdAt: number; canonical?: CanonicalAlcoRefs;
  /** The columns of the table, since 20 Dec 2026; an older screen shows the usual ones. */
  columns?: ColumnId[];
};
/** What the view shows: the rows of one finished run, or of a saved screen as it was then. */
type Shown = { screen: Screen; late: ColumnId[]; filters: AlcoScreenerFilters; results: AlcoScreenerCandidate[]; points: PicturePoint[]; diagnostics: AlcoScreenerResponse['diagnostics'] | null; at: number; canonical?: CanonicalAlcoRefs; run?: AlcoScreenerResponse; saved?: string };

/** The screen that stands ready on the first visit, so the view opens on companies and not on an empty form. */
const FIRST_SCREEN: Screen = { ...START_SCREEN, groups: [{ match: 'all', rules: [{ field: 'pe', max: 15, maxOpen: true }, { field: 'dividendYield', min: 2, minOpen: true }, { field: 'marketCap', min: 2e9, minOpen: true }] }] };
const RUN_KEEPS_MS = 90_000, runs = new Map<string, { until: number; run: AlcoScreenerResponse }>();
/** The last screen of this session, so a visit to another section does not lose it. */
let last: { screen: Screen; columns: ColumnId[]; words: string; shown: Shown | null } | null = null;

const loadSaved = (): SavedScreener[] => { try { const value = JSON.parse(localStorage.getItem(SAVED_SCREENERS_KEY) || '[]'); return Array.isArray(value) ? value : []; } catch { return []; } };
const lateColumns = (list: ColumnId[]) => list.filter((id) => LATE_FIELDS.has(id));
// Server responses fill unused legacy menu filters with "any". Compare
// effective rules, order and row limit, never the transport envelope.
const rulesKey = (screen:Screen) => {
  try { return JSON.stringify(screenToFilters(screenFromFilters(screenToFilters(screen)))); }
  catch { return null; }
};
const shownFrom = (run: AlcoScreenerResponse, screen:Screen, late:ColumnId[]): Shown => ({ screen,late,filters: run.filters, results: run.results, points: run.points || [], diagnostics: run.diagnostics, at: run.generatedAt, run });
const day = (value: number | string) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const clock = (value: number | string) => new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const companies = (count: number) => `${count} ${count === 1 ? 'company' : 'companies'}`;
const readSaved = (item: SavedScreener): Screen | null => { try { return screenFromFilters(item.filters as Record<string, unknown>); } catch { return null; } };

/** The rule that alone stops the most of the companies on the picture. Said only when a screen finds nothing. */
function strictestRule(screen: Screen, points: PicturePoint[]) {
  const rules = screen.groups.filter((group) => group.match === 'all').flatMap((group) => group.rules).filter(isNumberRule).filter((rule) => !LATE_FIELDS.has(rule.field));
  const stops = rules.map((rule) => ({ rule, count: points.filter((point) => testNumber(rule, point.numbers[rule.field]) !== true).length })).sort((left, right) => right.count - left.count)[0];
  return stops?.count ? `“${ruleWords(stops.rule)}” alone stops ${stops.count} of the ${points.length} companies on the picture.` : '';
}

/** One empty list: a new one at each drawing would tell the desk something new each time, and both would draw without end. */
const NO_RESULTS: Shown['results'] = [];

export function ScreenerView({ onSelectAsset, onSendToStrategies, onAddToWatchlist, onResearch, onContext }: {
  /** Screen → watchlist (adaptation plan §4 #4): the chosen rows join the watchlist, which Memory keeps. */
  onAddToWatchlist?: (symbols: string[]) => void;
  onContext?: (request: MarketResearchRequest) => void;
  onResearch: (request: MarketResearchRequest) => void;
  onSelectAsset: (symbol: string) => void;
  onSendToStrategies: (symbols: string[]) => void;
}) {
  const [screen, setScreen] = useState<Screen>(() => last?.screen || FIRST_SCREEN), [columns, setColumns] = useState<ColumnId[]>(() => last?.columns || START_COLUMNS), [words, setWords] = useState(() => last?.words || '');
  const [shown, setShown] = useState<Shown | null>(() => last?.shown || null), [scope, setScope] = useState<'rules' | 'ask'>('rules');
  const [loading, setLoading] = useState(false), [slow, setSlow] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [retention,setRetention]=useState<{run:AlcoScreenerResponse;state:'saving'|'failed'|'retry'}>();
  const [reading, setReading] = useState<{ unread: string[]; none: boolean; before: { screen: Screen; columns: ColumnId[] } | null } | null>(null);
  const [saved, setSaved] = useState<SavedScreener[]>(loadSaved), control = useRef<AbortController | null>(null);
  useEffect(() => { last = { screen, columns, words, shown }; }, [screen, columns, words, shown]);
  useStockListMemory('screeners', saved, (items) => {
    try {
      localStorage.setItem(SAVED_SCREENERS_KEY, JSON.stringify(items));
      setSaved(items as SavedScreener[]);
    } catch { setError('The screens in Unified Memory could not be saved on this device.'); }
  }, SAVED_SCREENERS_KEY);
  useEffect(() => {
    const reload = () => setSaved(loadSaved());
    const other = (event: StorageEvent) => { if (event.key === SAVED_SCREENERS_KEY || event.key === null) reload(); };
    window.addEventListener(SCREENERS_RESTORED_EVENT, reload);
    window.addEventListener('storage', other);
    return () => { window.removeEventListener(SCREENERS_RESTORED_EVENT, reload); window.removeEventListener('storage', other); };
  }, []);
  const finished = useRef<Awaited<ReturnType<typeof runAlcoScreener>> | null>(null);
  useRunningWork(slow, { label: 'Screen', feature: 'alco', stop: () => control.current?.abort(), ended: () => { const run = finished.current; return error ? { title: 'A screen did not finish', message: error, failed: true } : run ? { title: 'Screen finished', message: `${companies(run.diagnostics.matchedSize ?? run.results.length)} match your rules.`, data: { section: 'screener' } } : null; } });

  // ---- Running a screen ----
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const behind = Boolean(shown && (rulesKey(shown.screen)!==rulesKey(screen)||lateColumns(columns).some(id=>!shown.late.includes(id))));
  const displayed = shown?.screen || START_SCREEN;
  const run = useCallback(async (next: Screen, list: ColumnId[], fresh = false) => {
    clearTimeout(waiting.current);
    control.current?.abort(); const controller = new AbortController(); control.current = controller;
    setSlow(false); finished.current = null;
    const requested = lateColumns(list);
    const filters = screenToFilters(next) as AlcoScreenerFilters, key = stableHash({ filters, columns: lateColumns(list) }), kept = runs.get(key);
    if (!fresh && kept && kept.until > Date.now()) { setShown(shownFrom(kept.run,next,requested)); setLoading(false); setError(''); return; }
    setLoading(true); setError(''); const timer = setTimeout(() => { if(!controller.signal.aborted)setSlow(true); }, 1500);
    try {
      const result = await runAlcoScreener({ mode: 'normal', prompt: '', filters, columns: lateColumns(list) }, controller.signal);
      if (controller.signal.aborted) return;
      if (!rulesKey(next) || result.ok===false || !result.filters || !Number.isSafeInteger(result.generatedAt)||result.generatedAt<=0||result.generatedAt>Date.now()+60_000||
          (result.mode&&result.mode!=='normal') || (result.prompt&&result.prompt.trim()) ||
          !result.diagnostics || result.results.length>next.limit ||
          result.results.some(r=>!r?.symbol||typeof r.symbol!=='string') ||
          new Set(result.results.map(r=>r.symbol.trim().toUpperCase())).size!==result.results.length ||
          rulesKey(screenFromFilters(result.filters as Record<string,unknown>))!==rulesKey(next)) {
        throw Error('The returned screen does not match the requested rules. Try again.');
      }
      if (runs.size >= 12) runs.delete(runs.keys().next().value!);
      runs.set(key, { until: Date.now() + RUN_KEEPS_MS, run: result }); setShown(shownFrom(result,next,requested));
      finished.current = result;
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : 'The screen could not be read.');
    } finally { clearTimeout(timer); if (control.current === controller) { setLoading(false); setSlow(false); } }
  }, []);
  /** Every change of the rules is tested at once; quick changes after each other ask once. */
  const change = (next: Screen, list = columns, wait = 160) => {
    control.current?.abort(); control.current=null; clearTimeout(waiting.current);
    setScreen(next); setColumns(list); setNotice(''); setError(''); setSlow(false); setLoading(true);
    waiting.current = setTimeout(() => void run(next, list), wait);
  };
  useEffect(() => { if (!shown || behind) void run(screen, columns); return () => { clearTimeout(waiting.current); control.current?.abort(); }; /* once, on opening */ }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Never restart a failed write on a render. Only a deliberate retry or a
  // different completed read can initiate a new attempt.
  const settled=shown?.run;
  const [attempt,setAttempt]=useState(0);
  const retry=retention?.run===settled && retention?.state==='retry';
  useEffect(()=>{
    if(!settled || behind || loading || shown?.canonical?.marketPacketId ||
       (retention?.run===settled&&retention.state==='failed'))return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      setRetention({run:settled,state:'saving'});
      void keepAlcoScreenerRun(settled,controller.signal).then(canonical=>{
        if(!controller.signal.aborted){
          setShown(current=>current?.run===settled?{...current,canonical}:current);
          setRetention(undefined);
        }
      }).catch(()=>{
        if(!controller.signal.aborted)setRetention({run:settled,state:'failed'});
      });
    },retry?0:2500);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[settled,behind,loading,attempt,shown?.canonical?.marketPacketId]);

  const results = shown?.results || NO_RESULTS, firstSymbols = useMemo(() => results.slice(0, 32).map((row) => row.symbol), [results]), moreSymbols = useMemo(() => results.slice(32).map((row) => row.symbol), [results]);
  const { quotes: firstQuotes } = useQuoteMap(firstSymbols, 60_000), { quotes: moreQuotes } = useQuoteMap(moreSymbols, 60_000), quotes = useMemo(() => ({ ...firstQuotes, ...moreQuotes }), [firstQuotes, moreQuotes]);
  const points = useMemo<PicturePoint[]>(() => [...results.map((row) => ({ symbol: row.symbol, name: row.name, match: true, numbers: rowNumbers(row) })), ...(shown?.points || [])], [results, shown?.points]);
  useEffect(() => setSelected((current) => { const here = new Set(results.map((row) => row.symbol)), kept = [...current].filter((symbol) => here.has(symbol)); return kept.length === current.size ? current : new Set(kept); }), [results]);

  // ---- Ask AI: exactly what is on view ----
  const chosen = useMemo(() => results.filter(row=>selected.has(row.symbol)).map(row=>row.symbol), [selected,results]), counts = shown?.diagnostics || null, matched = counts?.matchedSize ?? results.length;
  // This context can be retained passively. Free text goes only to the
  // explicit question, never into a run, a saved title or a live draft.
  const {research,omitted} = useMemo(() => {
    const candidates = results.filter((row) => !chosen.length || chosen.includes(row.symbol));
    const rows = candidates.slice(0,25).map(row=>({symbol:row.symbol,name:row.name,sector:row.sector,...rowNumbers(row)}));
    const summary = {
      rules: shown ? screenWords(displayed) : undefined, criteria: shown ? screenToFilters(displayed) : undefined,
      readAt: shown ? new Date(shown.at).toISOString() : null,
      counts: counts && { gathered: counts.universeSize, checked: counts.evaluatedSize ?? counts.prefilteredSize, matched,
        shown: results.length, missingNumber: counts.missingSize, pricesAsOf: counts.pricedAt, limited: counts.limited },
      units: 'Percent fields are percent numbers (4 is 4%). Prices are from the screen read, not refreshed trade columns.',
      columns: columns.filter(id=>!LATE_FIELDS.has(id)||
        (shown?.late.includes(id)&&candidates.some(row=>Number.isFinite(rowNumbers(row)[id as keyof ReturnType<typeof rowNumbers>]))))
        .map((id) => SCREEN_COLUMNS[id].label),
      memoryPacket: shown?.run ? shown.canonical?.marketPacketId : undefined,
    };
    const question = 'Review the completed screen and included companies with dated evidence. Identify missing or old values and risk. Do not infer measurements for omitted rows.';
    // Keep full precision within the shared 24 KB context limit. An
    // oversized row can reduce coverage but cannot take down the view.
    for(let count=rows.length; count>0; count=Math.floor(count/2)) {
      const companies = rows.slice(0,count), omitted=candidates.length-count;
      try {
        return {omitted,research:marketResearchRequest('Screen',question,{...summary,companies,omitted},companies.map(row=>row.symbol))};
      } catch(error) {
        if(!(error instanceof Error) || !error.message.includes('24 KB'))throw error;
      }
    }
    return {omitted:candidates.length,research:marketResearchRequest('Screen',
      'No measured company rows are included. Do not infer matches or prices.',
      {...summary,companies:[],omitted:candidates.length},[])};
  }, [displayed,shown,counts,matched,results,columns,chosen]);
  useEffect(() => onContext?.(research), [research, onContext]);

  // ---- The message box ----
  const readWords = () => {
    const text = words.trim(); if (!text) return;
    if (scope === 'ask') { onResearch({ ...research, question: text }); return; }
    const read = readScreenWords(text), found = read.groups.length > 0 || Boolean(read.place) || Boolean(read.signal);
    if (!found) { setReading({ unread: read.unread.length ? read.unread : [text], none: true, before: null }); return; }
    setReading({ unread: read.unread, none: false, before: { screen, columns } });
    const { signal: _signal, ...rest } = screen;
    change({ ...rest, place: read.place || 'broad', ...(read.signal ? { signal: read.signal } : {}), groups: read.groups }, columns, 0);
  };
  const askForRules = () => onResearch({ ...research, question: `Write these words as one line of rules for the Screener: “${words.trim()}”. Use only these numbers: ${NUMBER_FIELD_IDS.map((id) => NUMBER_FIELDS[id].label).join(', ')}. Write each rule in plain words with its number and unit, for example: P/E below 15, dividend above 2%, value above $2B. I will paste the line into the Screener.` });

  // ---- Saved and ready-made screens ----
  const title = () => screenWords(displayed);
  const save = async () => {
    if (!shown || behind || loading) return;
    // The list has a limit. The oldest screen leaves it for the Trash, where it can be restored; it is never dropped in silence.
    const leaving = saved.slice(SAVED_SCREENERS_LIMIT - 1);
    const next = [{ id: Math.random().toString(36).slice(2, 11), title: title().slice(0, 200), prompt: '', mode: 'normal' as const, filters: screenToFilters(displayed) as AlcoScreenerFilters, columns, results, createdAt: shown.at, canonical: shown.canonical }, ...saved].slice(0, SAVED_SCREENERS_LIMIT);
    const issue = await changeSavedScreeners(saved, next, leaving);
    if (issue) { setError(issue); return; }
    setNotice(`Saved “${title().slice(0, 200)}” with its rules, columns and order.${leaving.length ? ` “${leaving[0].title}”, the oldest one, is in the Trash.` : ''}`);
  };
  const open = (item: SavedScreener) => {
    const next = readSaved(item); if (!next) { setError(`“${item.title}” has a rule that this version does not know, so it was not opened.`); return; }
    control.current?.abort(); control.current=null; clearTimeout(waiting.current); setLoading(false); setSlow(false); setError(''); setNotice(''); setReading(null);
    setScreen(next); setColumns(readColumns(item.columns)); setWords(item.prompt || ''); setSelected(new Set());
    setShown({ screen:next,late:lateColumns(readColumns(item.columns)), filters: item.filters, results: item.results || [], points: [], diagnostics: null, at: item.createdAt, canonical: item.canonical, saved: item.title });
  };
  const openReady = (preset: typeof SCREEN_PRESETS[number]) => { setWords(''); setReading(null); setSelected(new Set()); change({ ...screenFromFilters({ sortBy: 'marketCap', ...preset.filters } as Record<string, unknown>), limit: screen.limit }, columns, 0); };
  const toTrash = async (items: SavedScreener[]) => {
    if (!items.length) return;
    const ids = new Set(items.map(item => item.id));
    const issue = await changeSavedScreeners(saved, saved.filter(item => !ids.has(item.id)), items);
    if (issue) { setError(issue); return; }
    setNotice(items.length === 1 ? `“${items[0].title}” is in the Trash. Restore it from the Recycle Bin.` : `${items.length} screens are in the Trash. Restore them from the Recycle Bin.`);
  };
  const [alerting, setAlerting] = useState(false);
  const alertMe = async () => {
    if (!shown || behind || loading) return;
    setAlerting(true);
    const name = title().slice(0, 80);
    try { await createMarketRule({ kind: 'screen', symbol: '', name, filters: screenToFilters(displayed) }); setNotice(`Alert set for “${name}”. A stock that enters this screen appears in Needs attention. The screen runs again every 30 minutes.`); }
    catch (reason) { setNotice(reason instanceof Error ? reason.message : 'The alert could not be set.'); }
    finally { setAlerting(false); }
  };
  const csv = () => { if (shown) downloadCsv(`screen-${new Date(shown.at).toISOString().slice(0, 10)}.csv`, screenCsv(results.map((row) => ({ symbol: row.symbol, name: row.name, numbers: rowNumbers(row), sector: row.sector, industry: row.industry, exchange: row.exchange, score: row.score })), columns, { source: counts?.provider || 'Public market screen', readAt: new Date(shown.at).toISOString(), rules: screenWords(displayed) })); };
  const sort = (id: ColumnId) => change({ ...screen, sortBy: id, sortDir: screen.sortBy === id ? screen.sortDir === 'desc' ? 'asc' : 'desc' : ['pe', 'forwardPe', 'priceToBook', 'analystRating', 'belowHigh', 'aboveLow'].includes(id) ? 'asc' : 'desc' }, columns, 0);
  const setColumn = (id: ColumnId, on: boolean) => {
    const list = on ? [...columns, id] : columns.filter((item) => item !== id); if (!list.length) return;
    if (LATE_FIELDS.has(id) && (on || loading)) change(screen, list, 400); else setColumns(list);
  };
  const testSymbols = (chosen.length ? chosen : results.map((row) => row.symbol)).slice(0, 8);

  const headline = !shown ? '' : matched === 0 ? 'No company matches' : shown.saved ? `${companies(results.length)} in this saved screen` : matched === 1 ? '1 company matches' : `${matched} companies match`;
  const when = !shown ? '' : shown.saved ? `saved ${day(shown.at)}` : `of ${counts?.universeSize ?? results.length} read${counts?.pricedAt ? counts.marketOpen ? `, prices at ${clock(counts.pricedAt)}` : `, ${day(counts.pricedAt)} close` : `, ${clock(shown.at)}`}`;
  return <div className="desk-list desk-screener" data-loading={loading || undefined}>
    <h1 className="sr-only">Screener</h1>
    <DeskComposer label="Describe the companies that you want" value={words} onChange={setWords} onSend={readWords} onModel={() => onResearch(modelChoice(research))}
      placeholder={scope === 'rules' ? 'Cheap large companies that pay a dividend' : 'Ask about the companies in this screen'} sendLabel={scope === 'rules' ? 'Fill the rules with these words' : 'Ask about this screen'}
      controls={<>
        <DeskPopover className="ge-composer-quiet" label="Saved and ready-made screens" panelClass="desk-screens" button={<><Bookmark size={15} strokeWidth={1.5} aria-hidden="true" />Screens</>}>{(close) => <>
          {saved.length > 0 && <section><h4>Your screens</h4><ul>{saved.map((item) => <li key={item.id}><button type="button" className="desk-option" onClick={() => { open(item); close(); }}><span><strong>{item.title}</strong><small>{day(item.createdAt)}, {companies(item.results.length)}</small></span></button><button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label={`Move ${item.title} to Trash`} onClick={() => toTrash([item])}><Trash2 strokeWidth={1.5} aria-hidden="true" /></button></li>)}</ul></section>}
          <section><h4>Ready-made</h4><ul>{SCREEN_PRESETS.map((preset) => <li key={preset.name}><button type="button" className="desk-option" onClick={() => { openReady(preset); close(); }}><span><strong>{preset.name}</strong><small>{screenWords(screenFromFilters(preset.filters as Record<string, unknown>))}</small></span></button></li>)}</ul></section>
          <footer><button type="button" className="ge-btn ge-btn-small" onClick={() => { setWords(''); setReading(null); change(START_SCREEN, START_COLUMNS, 0); close(); }}><RotateCcw strokeWidth={1.5} aria-hidden="true" />Start with no rules</button>
            {saved.length > 1 && <button type="button" className="ge-btn ge-btn-small ge-btn-danger" onClick={() => { toTrash(saved); close(); }}><Trash2 strokeWidth={1.5} aria-hidden="true" />Move all to Trash</button>}</footer>
        </>}</DeskPopover>
        <span className="ge-composer-sep" />
        <ScopeMenu<'rules' | 'ask'> value={scope} onChange={setScope} options={[{ id: 'rules', label: 'Fills the rules', text: 'Your words become rules on this computer. No model is asked.', icon: <Filter size={15} strokeWidth={1.5} aria-hidden="true" /> }, { id: 'ask', label: 'Asks about this screen', text: 'Your question goes to the model with the rules and the companies on view.', icon: <Sparkles size={15} strokeWidth={1.5} aria-hidden="true" /> }]} />
      </>} />
    {reading && (reading.none || reading.unread.length > 0 || reading.before) && <p className="desk-note" role="status">
      <span>{reading.none ? <>No rule was found in {reading.unread.map((part) => `“${part}”`).join(', ')}. The rules stay as they are.</> : reading.unread.length ? <>Not read: {reading.unread.map((part) => `“${part}”`).join(', ')}. The other words are rules now.</> : 'The rules below are your words.'}</span>
      {(reading.none || reading.unread.length > 0) && <button type="button" className="ge-btn ge-btn-small" onClick={askForRules}><Sparkles strokeWidth={1.5} aria-hidden="true" />Ask AI to write them as rules</button>}
      {reading.before && <button type="button" className="ge-btn ge-btn-small" onClick={() => { const { before } = reading; setReading(null); change(before!.screen, before!.columns, 0); }}><RotateCcw strokeWidth={1.5} aria-hidden="true" />Undo</button>}
      <button type="button" className="desk-chip-x" aria-label="Close this note" onClick={() => setReading(null)}><X size={14} strokeWidth={1.5} aria-hidden="true" /></button>
    </p>}
    <ScreenRuleBar screen={screen} onChange={(next) => { setReading(null); change(next); }} />
    {error && <p className="desk-note desk-error" role="alert"><span>{error}{behind ? ' The companies below meet the rules before your last change.' : ''}</span><button type="button" className="ge-btn ge-btn-small" onClick={() => void run(screen, columns, true)}><RefreshCw strokeWidth={1.5} aria-hidden="true" />Try again</button></p>}
    {!shown && !error && <div className="ge-card desk-wait"><LoadingSkeleton label="Reading companies" shape="rows" count={6} /></div>}
    {shown && behind && <p className="desk-note" role="status">Showing the previous screen ({screenWords(displayed)}). Ask and row actions use these results until the new screen finishes.</p>}
    {shown && omitted>0 && <p className="desk-note">Ask includes {Math.max(0,(chosen.length||results.length)-omitted)} companies in table order. {omitted} omitted. Select fewer to inspect specific companies.</p>}
    {shown && <div className="desk-screen-grid">
      <section className="ge-card desk-screen-picture" aria-label="Picture of this screen">
        <header><h2 aria-live="polite">{headline}</h2><span>{when}</span></header>
        {points.length > 0 ? <ScreenPicture points={points} groups={displayed.groups} onOpen={onSelectAsset} /> : <p className="desk-empty">The source returned no company. Try again in a minute.</p>}
        {matched === 0 && points.length > 0 && <p className="desk-empty">{strictestRule(displayed, points) || 'Change or remove a rule.'}</p>}
        {counts && <p className="desk-counts">{counts.evaluatedSize ?? counts.prefilteredSize} checked on every rule{counts.enrichedSize ? `, ${counts.enrichedSize} with analyst and owner data` : ''}, {results.length} shown.{counts.missingSize ? ` ${counts.missingSize} left out because the source gives no number for a rule.` : ''} This is the source’s list, not the whole market.</p>}
      </section>
      <section className="desk-screen-results" aria-label="Companies">
        <div className="desk-toolbar">
          {shown.saved ? <button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={() => void run(screen, columns, true)}><RefreshCw strokeWidth={1.5} aria-hidden="true" />Read it again</button>
            : null}
          <button type="button" className="ge-btn ge-btn-small" onClick={save} disabled={loading || behind} title={behind ? 'Read the companies for these rules first' : undefined}><Save strokeWidth={1.5} aria-hidden="true" />Save</button>
          <button type="button" className="ge-btn ge-btn-small" disabled={alerting||loading||behind} onClick={() => void alertMe()}><Bell strokeWidth={1.5} aria-hidden="true" />Alert me</button>
          <DeskPopover className="ge-btn ge-btn-small" label="Columns, order and rows" panelClass="desk-columns" button={<><Columns3 strokeWidth={1.5} aria-hidden="true" />Columns</>}>{() => <>
            <div className="desk-columns-top"><label>Order by<select value={screen.sortBy} onChange={(event) => change({ ...screen, sortBy: event.target.value }, columns, 0)}>{[...NUMBER_FIELD_IDS, 'score' as const].map((id) => <option key={id} value={id}>{SCREEN_COLUMNS[id].label}</option>)}</select></label>
              <label>Direction<select value={screen.sortDir} onChange={(event) => change({ ...screen, sortDir: event.target.value as 'asc' | 'desc' }, columns, 0)}><option value="desc">Highest first</option><option value="asc">Lowest first</option></select></label>
              <label>Rows<select value={String(screen.limit)} onChange={(event) => change({ ...screen, limit: Number(event.target.value) }, columns, 0)}>{[...new Set([...SCREEN_LIMITS, screen.limit])].sort((a, b) => a - b).map((limit) => <option key={limit} value={limit}>{limit}</option>)}</select></label></div>
            <div className="desk-columns-list">{COLUMN_IDS.map((id) => <label key={id} className="desk-check" title={SCREEN_COLUMNS[id].help}><input type="checkbox" checked={columns.includes(id)} disabled={!columns.includes(id) && columns.length >= MAX_COLUMNS} onChange={(event) => setColumn(id, event.target.checked)} />{SCREEN_COLUMNS[id].label}</label>)}</div>
            <p>{MAX_COLUMNS} columns at most. Saved screens keep them.</p>
          </>}</DeskPopover>
          <DeskPopover className="ge-btn ge-btn-small" label="Download this screen" panelClass="desk-pop-list" disabled={loading||behind||!results.length} button={<><Download strokeWidth={1.5} aria-hidden="true" />Download</>}>{(close) => <>
            <button type="button" className="desk-option" onClick={() => { csv(); close(); }}><span><strong>The table (CSV)</strong><small>Original screen values and source, before later quote updates</small></span></button>
            <button type="button" className="desk-option" onClick={() => { downloadMarketReceipt(`stock-screen-${shown.at}.json`, { createdAt: shown.at, filters: shown.filters, results, diagnostics: shown.diagnostics, canonical: shown.canonical }); close(); }}><span><strong>Screen results (JSON)</strong><small>Rules and returned companies, with counts when available</small></span></button>
          </>}</DeskPopover>
          <button type="button" className="ge-btn ge-btn-small" disabled={!testSymbols.length} title="Opens Strategies with these companies" onClick={() => onSendToStrategies(testSymbols)}><Target strokeWidth={1.5} aria-hidden="true" />Test {chosen.length ? 'the chosen' : testSymbols.length === 1 ? 'this company' : `the first ${testSymbols.length}`}</button>
          {!shown.saved && <button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label="Read the companies again" title="Read the companies again" disabled={loading} onClick={() => void run(screen, columns, true)}><RefreshCw strokeWidth={1.5} aria-hidden="true" /></button>}
        </div>
        <div className="desk-screen-retention" role="status" aria-live="polite">
          {shown.saved ? 'Saved screen · original values' :
            shown.canonical?.marketPacketId ? (shown.canonical.warnings.length ? 'Saved to Memory · Neural context unavailable' : 'Saved to Memory') :
            behind || loading ? 'Previous screen' :
            retention?.run===settled && retention?.state==='failed' && settled ?
              <>Memory save unconfirmed
                <button type="button" className="ge-btn ge-btn-small" onClick={()=>{
                  setRetention({run:settled,state:'retry'});setAttempt(value=>value+1);
                }}>Retry save</button>
              </> :
            retention?.run===settled && retention ? 'Saving to Memory…' : 'Screen ready'}
        </div>
        {notice && <p className="desk-note" role="status"><span>{notice}</span><button type="button" className="desk-chip-x" aria-label="Close this note" onClick={() => setNotice('')}><X size={14} strokeWidth={1.5} aria-hidden="true" /></button></p>}
        {results.length>0 && (columns.includes('price')||columns.includes('change')) && <p className="desk-counts">Price and change use separate quote updates. Rules, saves, Ask and downloads use original screen values.</p>}
        <div className="ge-card desk-table-card">{results.length > 0 ? <ScreenTable rows={results} columns={columns} screen={displayed} quotes={quotes} selected={selected} onSort={sort} onOpen={onSelectAsset}
          onSelect={(symbol) => setSelected((current) => { const next = new Set(current); if (!next.delete(symbol)) next.add(symbol); return next; })} onSelectAll={(all) => setSelected(all ? new Set(results.map((row) => row.symbol)) : new Set())} />
          : <p className="desk-empty">Every rule must hold, and a company without the number is left out. Remove a rule or give it more room.</p>}</div>
        {matched > results.length && !shown.saved && <p className="desk-counts">{matched - results.length} more {matched - results.length === 1 ? 'company meets' : 'companies meet'} every rule. Show more rows in Columns.</p>}
      </section>
    </div>}
    {selected.size > 0 && <div className="ge-card desk-selection" role="group" aria-label="Chosen companies"><strong>{selected.size} chosen</strong>
      {onAddToWatchlist && <button type="button" className="ge-btn" onClick={() => onAddToWatchlist(chosen)}><Folder strokeWidth={1.5} aria-hidden="true" />Add to watchlist</button>}
      <button type="button" className="ge-btn" onClick={() => onResearch(research)}><Sparkles strokeWidth={1.5} aria-hidden="true" />Ask about them</button>
      <button type="button" className="ge-btn ge-btn-primary" onClick={() => onSendToStrategies(chosen.slice(0, 8))}><Target strokeWidth={1.5} aria-hidden="true" />Test a strategy</button>
      <button type="button" className="ge-btn ge-btn-icon" aria-label="Choose none" onClick={() => setSelected(new Set())}><X strokeWidth={1.5} aria-hidden="true" /></button></div>}
    <span className="sr-only" aria-live="polite">{loading ? `Reading companies in ${SCREEN_PLACES[screen.place].toLowerCase()}` : ''}</span>
  </div>;
}
