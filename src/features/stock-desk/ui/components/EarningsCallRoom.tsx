import { noJson } from '../../../../shared/noJson';
import { localDay, localDayIn } from '../../../../shared/localDay';
import {forecastDisplay,usdForecast} from '../../shared/earningsForecast';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { useKeptState } from '../../../../platform/keptState';
import { dictationWave } from '../../../../shared/dictation';
import { dictationTransport } from '../../../../components/ai/dictationTransport';
import { needsSpeechModel } from '../../../../platform/speech/client/speechClient';
import SpeechSetup from '../../../../platform/speech/client/SpeechSetup';
import { keyLines, toneOf, toneWindows } from '../../shared/callTone';
import { COMPUTER_SOUND, CallCapture, audioInputs, computerSoundAvailable } from '../lib/callCapture';
import { marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { callDay, callDays, callMonths, datesFrom, figureParts, readRoom, shownRoom, warmRooms, type Call, type Figure, type Room, type Segment } from '../lib/callRooms';
import { createMarketRule, listMarketRules, removeMarketRule, type MarketRule } from '../lib/marketRules';
import { PictureHeader, SectionHead } from '../../../../shared/ui/hubParts';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import AssetIdentity from './AssetIdentity';
import './calls.css';
import { useRunningWork } from '../../../../platform/sessions/runningWork';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const timeOf = (iso?: string) => iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
const dayLabel = (iso: string) => {
  const today = localDay(), tomorrow = localDayIn(1);
  return iso === today ? 'Today' : iso === tomorrow ? 'Tomorrow' : new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};
const whenLabel = (time?: string) => /pre/i.test(time || '') ? 'Before the open' : /after/i.test(time || '') ? 'After the close' : 'Time not given';
const money = (figure: Figure) => figure.unit === 'per_share' ? `${(figure.value ?? 0) < 0 ? '−' : ''}$${Math.abs(figure.value ?? 0).toFixed(2)}` : `$${figure.value}${figure.unit === 'billion' ? 'B' : figure.unit === 'million' ? 'M' : ''}`;
const billions = (value: number) => value >= 1e9 ? `$${(value / 1e9).toFixed(2)}B` : `$${(value / 1e6).toFixed(0)}M`;
const basisLabel = (basis: string) => basis === 'adjusted' ? 'adjusted' : basis === 'GAAP' ? 'GAAP' : 'basis not stated';

/** The call that opens first: the one that was asked for, else the first of the calendar. */
const firstCall = (calls: Call[], asked?: { symbol: string; date: string }): Call | null => asked
  ? calls.find((row) => row.symbol === asked.symbol && callDay(row) === asked.date) || { symbol: asked.symbol, name: asked.symbol, date: asked.date, isoDate: asked.date }
  : calls[0] || null;

/** Earnings call room (owner, 24 Nov 2026): this week's calls, the results release from SEC EDGAR as it lands, beat
 * or miss against consensus per basis, a local transcript of what the operator hears, word-count tone and the lines
 * that state figures or guidance. Everything is kept in Unified Memory; model analysis is the operator's choice in
 * Ask AI. */
export function EarningsCallRoom({ onResearch, onSelectAsset, initialCall }: { onResearch(request: MarketResearchRequest): void; onSelectAsset(symbol: string): void; initialCall?: { symbol: string; date: string } }) {
  const [calls, setCalls] = useKeptState<Call[] | null>('desk-calls', null), [callsError, setCallsError] = useState(''), [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Call | null>(() => calls && firstCall(calls, initialCall)), [room, setRoom] = useState<Room | null>(() => { const seen = selected && shownRoom(selected); return seen ? { ...seen, transcript: null } : null; }), [roomError, setRoomError] = useState('');
  const [segments, setSegments] = useState<Segment[]>([]), [listening, setListening] = useState<'off' | 'starting' | 'on'>('off'), [captureError, setCaptureError] = useState(''), [speechNeeded, setSpeechNeeded] = useState('');
  // The live transcript is kept only on this screen: leaving asks first.
  useRunningWork(listening !== 'off', { label: 'Earnings call transcription', feature: 'alco', stop: () => void stopListening() });
  const [day, setDay] = useState(() => selected ? callDay(selected) : ''), [reminders, setReminders] = useState<MarketRule[]>([]), [reminderError, setReminderError] = useState('');
  const [inputs, setInputs] = useState<Array<{ id: string; label: string }>>([]), [input, setInput] = useState(() => computerSoundAvailable() ? COMPUTER_SOUND : ''), [provider, setProvider] = useState(''), [pending, setPending] = useState(0);
  const [saved, setSaved] = useState<{ at: string; objectId?: string } | { error: string } | null>(null), [openSentence, setOpenSentence] = useState<string | null>(null);
  const capture = useRef<CallCapture | null>(null), offset = useRef(0), queue = useRef<Array<{ pcm: Int16Array; start: number; end: number }>>([]), working = useRef(false);
  const transport = useRef<{ owner: AbortController; bridge: ReturnType<typeof dictationTransport>; id: string } | null>(null);
  const savedDigest = useRef(''), level = useRef<HTMLSpanElement | null>(null), log = useRef<HTMLOListElement | null>(null);
  const openWindow = useAppStore((state) => state.openWindow);

  useEffect(() => {
    const owner = new AbortController();
    // The last good calendar answers at once; when it is being read again, the second request waits for that read.
    const read = async (wait = false): Promise<void> => {
      const response = await fetch(`/api/calendar/earnings${wait ? '?wait=1' : ''}`, { credentials: 'same-origin', signal: owner.signal });
      if (!response.ok) throw Error('The earnings calendar is unavailable.');
      show(await response.json());
      if (!wait && response.headers.get('X-GodsEye-Calendar-Status') === 'refreshing') await read(true).catch(() => undefined);
    };
    const show = (rows: Call[]) => { if (owner.signal.aborted) return; const list = Array.isArray(rows) ? rows.filter((row) => row.symbol && (row.isoDate || row.date)) : []; setCalls(list);
        setSelected((current) => current || firstCall(list, initialCall)); };
    void read().catch((error) => { if (!owner.signal.aborted) setCallsError(error instanceof Error ? error.message : 'The earnings calendar is unavailable.'); });
    return () => owner.abort();
  }, []);

  const date = selected?.isoDate || selected?.date || '';
  useEffect(() => { if (date) setDay(date); }, [date]);
  const latestCalls = useRef<Call[]>([]); latestCalls.current = calls || [];
  // The room reads its release from SEC EDGAR every minute until the results 8-K is found; then it stops asking.
  useEffect(() => {
    if (!selected) return;
    let timer: ReturnType<typeof setTimeout> | undefined, answered = false, first = true; const owner = new AbortController(), call = selected, seen = shownRoom(call);
    const show = (value: Room) => {
      setRoom(value);
      if (first && value.transcript?.segments.length) { setSegments(value.transcript.segments); offset.current = value.transcript.segments.at(-1)!.end; savedDigest.current = digestOf(value.transcript.segments); setSaved({ at: value.transcript.savedAt || '', objectId: value.transcript.objectId }); }
      if (value.transcript?.segments.length) first = false;
    };
    const read = () => readRoom(call, owner.signal).then((value) => {
      if (owner.signal.aborted) return;
      answered = true; setRoomError(''); show(value); first = false;
      if (value.release.state !== 'found' && value.release.state !== 'no_registration') timer = setTimeout(read, 60_000);
      const day = callDay(call), list = latestCalls.current.filter((item) => callDay(item) === day), at = list.findIndex((item) => item.symbol === call.symbol);
      void warmRooms([...list.slice(at + 1), ...list.slice(0, Math.max(0, at))], owner.signal);
    }).catch((error) => { if (!owner.signal.aborted) { setRoomError(error instanceof Error ? error.message : 'This call could not be read.'); timer = setTimeout(read, 60_000); } });
    setRoom(seen ? { ...seen, transcript: null } : null); setRoomError(''); setSegments([]); setSaved(null); offset.current = 0; savedDigest.current = '';
    // What Memory holds shows at once; the filings and the consensus are read at the same time and replace it.
    void readRoom(call, owner.signal, true).then((value) => { if (!owner.signal.aborted && !answered) show(seen && value.release.state === 'reading' ? { ...value, release: seen.release } : value); }).catch(() => undefined);
    void read();
    return () => { owner.abort(); if (timer) clearTimeout(timer); };
  }, [selected?.symbol, date]);

  const save = useCallback(async (list: Segment[]) => {
    if (!selected || !list.length || digestOf(list) === savedDigest.current) return;
    try {
      const response = await fetch(`/api/stock-desk/earnings/${encodeURIComponent(selected.symbol)}/transcript`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, company: room?.company || selected.name, consensus: usdForecast(selected)?.toString(), provider: provider || 'local speech recognition', segments: list.slice(-1500) }) });
      const body = await response.json().catch(noJson);
      if (!response.ok) throw Error(body.error || 'Memory did not keep the transcript.');
      savedDigest.current = digestOf(list); setSaved({ at: body.savedAt, objectId: body.objectId }); window.dispatchEvent(new Event('world-memory:invalidated'));
    } catch (error) { setSaved({ error: error instanceof Error ? error.message : 'Memory did not keep the transcript.' }); }
  }, [selected, date, room?.company, provider]);
  const latest = useRef(segments); latest.current = segments;
  // While listening, new speech is kept in Memory at most two minutes after it arrives, and once more when listening stops.
  // A one-shot timer started by new text (not a recurring poll), so it also runs while the window is hidden during a call.
  const pendingSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (listening !== 'on' || pendingSave.current || !segments.length) return;
    pendingSave.current = setTimeout(() => { pendingSave.current = null; void save(latest.current); }, 120_000);
  }, [listening, segments, save]);
  useEffect(() => () => { if (pendingSave.current) clearTimeout(pendingSave.current); pendingSave.current = null; }, [listening]);

  const drain = useCallback(async () => {
    if (working.current || !transport.current) return;
    working.current = true;
    try {
      while (queue.current.length && transport.current) {
        // A device that falls far behind skips passages and says so, rather than growing without bound.
        if (queue.current.length > 6) { const skipped = queue.current.splice(0, queue.current.length - 6); setSegments((list) => [...list, { start: skipped[0].start, end: skipped.at(-1)!.end, text: '[Not transcribed: speech recognition fell behind.]' }]); }
        const passage = queue.current.shift()!; setPending(queue.current.length);
        const { bridge, id } = transport.current;
        try {
          const result = await bridge.transcribe(id, dictationWave([passage.pcm]));
          const text = String(result.text || '').trim(); setProvider(result.provider || '');
          if (text) setSegments((list) => [...list, { start: passage.start, end: passage.end, text: text.slice(0, 4000) }]);
        } catch (error) { if (transport.current) setCaptureError(error instanceof Error ? error.message : 'A passage was not transcribed.'); }
      }
    } finally { working.current = false; setPending(queue.current.length); }
  }, []);
  const startListening = async () => {
    setCaptureError(''); setSpeechNeeded(''); setListening('starting');
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') { setCaptureError('Audio input needs the desktop app or a secure browser connection.'); setListening('off'); return; }
    const owner = new AbortController(), bridge = dictationTransport(owner.signal), id = crypto.randomUUID();
    try {
      const prepared = await bridge.prepare(id); setProvider(prepared.provider);
      transport.current = { owner, bridge, id };
      const base = offset.current;
      const next = new CallCapture((pcm, start, end) => { queue.current.push({ pcm, start: base + start, end: base + end }); setPending(queue.current.length); void drain(); });
      capture.current = next;
      await next.start(input || undefined);
      setListening('on'); setInputs(await audioInputs());
    } catch (error) {
      transport.current = null; owner.abort(); capture.current?.dispose(); capture.current = null; setListening('off');
      if (needsSpeechModel(error)) { setSpeechNeeded(error.message); return; }
      setCaptureError(error instanceof Error && error.name === 'NotAllowedError' ? (input === COMPUTER_SOUND ? "Sharing this computer's sound was not allowed. Allow it when the app asks, and in your system’s privacy settings for screen and audio recording." : 'Audio input access was denied. Allow it in the system privacy settings, then try again.') : error instanceof Error ? error.message : 'Listening could not start.');
    }
  };
  const stopListening = async () => {
    const current = capture.current; capture.current = null;
    if (current) { offset.current += current.elapsed(); current.stop(); }
    setListening('off');
    await drain();
    if (transport.current) { const { bridge, id, owner } = transport.current; transport.current = null; await bridge.cancel(id).catch(() => undefined); owner.abort(); }
    await save(latest.current);
  };
  useEffect(() => () => { capture.current?.dispose(); if (transport.current) { void transport.current.bridge.cancel(transport.current.id).catch(() => undefined); transport.current.owner.abort(); } }, [selected?.symbol, date]);
  useEffect(() => { void audioInputs().then(setInputs).catch(() => undefined); }, []);
  // The level meter shows the input's real level while listening.
  useEffect(() => {
    if (listening !== 'on') return;
    let frame = 0;
    const paint = () => { if (level.current) level.current.style.transform = `scaleX(${Math.max(0.02, capture.current?.level || 0)})`; frame = requestAnimationFrame(paint); };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [listening]);
  useEffect(() => { const list = log.current; if (list && list.scrollHeight - list.scrollTop - list.clientHeight < 120) list.scrollTop = list.scrollHeight; }, [segments.length]);

  const days = useMemo(() => callDays(calls || [], localDay(), date), [calls, date]);
  const size = (call: Call) => Number(String(call.marketCap || '').replace(/\D/g, '')) || 0;
  // A name finds its call on any day; without one, the list holds the chosen day, the largest company first.
  const rows = useMemo(() => { const words = filter.trim().toLowerCase(); return (calls || []).filter((call) => words ? `${call.symbol} ${call.name}`.toLowerCase().includes(words) : callDay(call) === day).sort((a, b) => callDay(a).localeCompare(callDay(b)) || size(b) - size(a)); }, [calls, filter, day]);
  useEffect(() => { const owner = new AbortController(); void listMarketRules(undefined, owner.signal).then((value) => setReminders(value.rules.filter((rule) => rule.kind === 'filing'))).catch(() => undefined); return () => owner.abort(); }, []);
  const reminder = (symbol: string) => reminders.find((rule) => rule.symbol === symbol && rule.enabled && (!rule.params.forms?.length || rule.params.forms.some((form) => form === '8-K' || form === '6-K')));
  // The ref stops a second press before the first is drawn; the state disables that company's button.
  const remindingNow = useRef(new Set<string>()), [reminding, setReminding] = useState<string[]>([]);
  /** One of the desk's own alerts: it comes when the company files its results with the SEC. */
  const remind = async (symbol: string) => {
    if (remindingNow.current.has(symbol)) return;
    remindingNow.current.add(symbol); setReminding([...remindingNow.current]);
    setReminderError('');
    const known = reminder(symbol);
    try {
      if (known) { await removeMarketRule(known.id); setReminders((current) => current.filter((rule) => rule.id !== known.id)); }
      else { const rule = await createMarketRule({ kind: 'filing', symbol, forms: ['8-K', '6-K'] }); setReminders((current) => [...current, rule]); }
    } catch (error) { setReminderError(error instanceof Error ? error.message : 'The reminder could not be saved.'); }
    finally { remindingNow.current.delete(symbol); setReminding([...remindingNow.current]); }
  };
  const tone = useMemo(() => toneOf(segments.map((segment) => segment.text).join(' ')), [segments]);
  const windows = useMemo(() => toneWindows(segments), [segments]);
  const keys = useMemo(() => keyLines(segments, 12), [segments]);
  const release = room?.release.state === 'found' ? room.release : null;
  const note = room && room.release.state !== 'found' ? room.release.note : '', state = room?.release.state || 'reading';
  const listened = listening === 'on' && segments.length ? Math.max(1, Math.round(segments[segments.length - 1].end / 60)) : 0;
  const peak = Math.max(1, ...windows.map((entry) => Math.max(entry.positive, entry.negative)));
  const ask = () => {
    if (!selected) return;
    const transcript = segments.map((segment) => `[${clock(segment.start)}] ${segment.text}`).join('\n');
    try {
      onResearch(marketResearchRequest(`Earnings call · ${selected.symbol} · ${date}`,
        'Summarise this earnings call for me: the key points, what management said about guidance, the tone with quoted lines, and how the reported figures compare with consensus. Use only the release sentences and transcript given; say where the transcript may be wrong.',
        { symbol: selected.symbol, company: room?.company || selected.name, date, consensusEps: room?.consensus ?? null, consensusSource: 'earnings calendar',
          release: release ? { filing: release.filing.url, figures: release.figures.map((figure) => ({ kind: figure.kind, basis: figure.basis, sentence: figure.sentence })), comparisons: release.comparisons.map((entry) => ({ basis: entry.figure.basis, reported: entry.figure.value, difference: entry.difference, outcome: entry.outcome })) } : null,
          transcript: { machineTranscript: true, provider, excerpt: transcript.slice(-14_000) } }, [selected.symbol]));
    } catch (error) { setCaptureError(error instanceof Error ? error.message : 'The conversation could not open.'); }
  };

  const eps = release?.comparisons || [], revenueFigure = release?.figures.find((figure) => figure.kind === 'revenue'), revenue = release?.revenue, guidance = release?.figures.filter((figure) => figure.kind === 'guidance').slice(0, 3) || [], snapshot = room?.consensusSnapshot;
  const against = (outcome: string, by: string) => outcome === 'in line' ? 'In line' : `${outcome === 'beat' ? 'Beat' : 'Missed'} by ${by}`;
  const sentence = (text: string) => <><button type="button" className="calls-link" aria-expanded={openSentence === text} onClick={() => setOpenSentence(openSentence === text ? null : text)}>The sentence</button>{openSentence === text && <blockquote>{text}</blockquote>}</>;
  const hasEstimate = selected && usdForecast(selected)!==null, memoryId = saved && 'objectId' in saved && saved.objectId || release?.objectId;
  const unsaved = segments.length > 0 && digestOf(segments) !== savedDigest.current;
  return <section className="calls" aria-label="Earnings calls">
    {/* Each month has its name over its days: "Mon 21" and "Thu 21" stood side by side for two months (20 Dec 2026). */}
    {/* The days of the calendar are not known before it is read: they keep their place and are not drawn narrower a moment later. */}
    <div className="calls-week" role="group" aria-label="Days with earnings calls" style={calls || callsError ? undefined : { visibility: 'hidden' }}>{callMonths(days).map((month) => <section key={month.id} className="calls-month" style={{ flexGrow: month.days.length }} aria-label={month.name}>
      <h3>{month.name}</h3>
      <div>{month.days.map(({ day: key, count }) => { const at = new Date(key + 'T12:00:00'), words = !calls ? '' : count ? `${count} ${count === 1 ? 'call' : 'calls'}` : 'None'; return <button key={key} type="button" aria-label={`${at.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}${words ? `, ${words === 'None' ? 'no calls' : words}` : ''}`} aria-pressed={key === day && !filter} disabled={Boolean(calls) && !count && key !== date} onClick={() => { setFilter(''); setDay(key); }}>
        <span>{at.toLocaleDateString('en-US', { weekday: 'short' })}</span><b>{at.getDate()}</b><small>{words || ' '}</small></button>; })}</div>
    </section>)}</div>
    {callsError && <p className="calls-note" role="alert">{callsError}</p>}

    <div className="calls-body">
      <div className="calls-room">
        {!selected ? calls || callsError ? <p className="calls-note">Choose a company to open its call.</p> : <LoadingSkeleton label="Reading the calendar" shape="chart" height={240} /> : <>
          <PictureHeader art="delta" className="calls-hero" level={1} title={room?.company || selected.name} lead={<>{['Results call', dayLabel(date).replace(/^T(?=o)/, 't'), whenLabel(selected.time).toLowerCase()].join(', ')}{selected.fiscalQuarterEnding && selected.fiscalQuarterEnding !== 'TBD' ? `. Quarter ending ${selected.fiscalQuarterEnding.replace('/', ' ')}` : ''}</>}>
            <span className="calls-state" data-live={listening === 'on' || undefined} role="status">{listening === 'on' ? `Listening${listened ? `, ${listened} min` : ''}` : release ? `Results filed ${timeOf(release.filing.acceptedAt)}` : state === 'waiting' ? `Waiting for results, checked ${timeOf(room?.release.state === 'found' ? undefined : room?.release.checkedAt)}` : state === 'reading' ? 'Checking the filings' : note}</span>
            <div className="calls-actions">
              <button type="button" className="ge-btn ge-btn-primary" onClick={ask} disabled={!segments.length && !release} title="Opens Ask AI with the release and the transcript. Nothing runs until you send it.">Ask about this call</button>
              {unsaved ? <button type="button" className="ge-btn" onClick={() => void save(segments)}>Save to Memory</button> : memoryId ? <button type="button" className="ge-btn" onClick={() => openWindow('files', 'Unified Files', { objectId: memoryId })}>In Memory{saved && 'at' in saved && saved.at ? `, ${timeOf(saved.at)}` : ''}</button> : null}
              {release?.webcasts.slice(0, 2).map((link) => <a key={link} className="ge-btn" href={link} target="_blank" rel="noopener noreferrer">Open the webcast<ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" /></a>)}
              {release && <a className="ge-btn" href={release.filing.url} target="_blank" rel="noopener noreferrer">The filing<ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" /></a>}
              <button type="button" className="ge-btn" onClick={() => onSelectAsset(selected.symbol)}>{selected.symbol} page</button>
            </div>
          </PictureHeader>
          {(roomError || saved && 'error' in saved) && <p className="calls-note" role="alert">{roomError || (saved && 'error' in saved ? saved.error : '')}</p>}

          <section className="calls-facts" aria-label="Results against consensus">
            <article className="ge-card"><h3>Revenue</h3>{revenueFigure ? <><strong>{money(revenueFigure)}</strong>{revenue ? <p data-outcome={revenue.outcome}>{against(revenue.outcome, billions(Math.abs(revenue.difference)))}, forecast {billions(revenue.consensus)}</p> : <p>No forecast was kept before the results</p>}{sentence(revenueFigure.sentence)}</>
              : snapshot?.revenueAverage ? <><strong>{billions(snapshot.revenueAverage)}</strong><p>The forecast before the results</p></> : <><strong>—</strong><p>{release ? 'Not found in the release' : 'No forecast yet'}</p></>}</article>
            <article className="ge-card"><h3>Earnings a share</h3>{eps.length ? eps.slice(0, 2).map((entry, index) => <div key={entry.figure.sentence + index} data-second={index > 0 || undefined}><strong>{money(entry.figure)}</strong><p data-outcome={entry.outcome}>{against(entry.outcome, `$${Math.abs(entry.difference).toFixed(2)}`)}, forecast ${entry.consensus.toFixed(2)}</p>
              <small>{basisLabel(entry.figure.basis)}{entry.figure.basis !== 'adjusted' ? '; consensus is usually adjusted' : ''}</small>{sentence(entry.figure.sentence)}</div>)
              : hasEstimate ? <><strong>{forecastDisplay(selected)}</strong><p>The forecast{selected.noOfEsts && /\d/.test(selected.noOfEsts) ? ` of ${selected.noOfEsts} analysts` : ''}</p></> : <><strong>—</strong><p>{release ? 'Not found in the release' : 'No forecast for this call'}</p></>}</article>
            <article className="ge-card"><h3>Guidance</h3>{guidance.length ? <ul>{guidance.map((figure) => <li key={figure.sentence}>{figure.sentence}</li>)}</ul> : <><strong>—</strong><p>{release ? 'None found in the release' : 'Comes with the results'}</p></>}</article>
            {!release && <p className="calls-note">{state === 'waiting' ? 'Results appear here within a minute of the company filing them with the SEC. Each figure keeps its sentence from the press release.' : state === 'reading' ? 'Reading the filings and the forecast.' : note}</p>}
          </section>

          <section className="calls-transcript" aria-label="Transcript">
            <SectionHead title="Transcript" note={segments.length ? 'Made on this computer, may contain errors' : 'Made on this computer, nothing is sent online'} />
            <div className="ge-card">
              {segments.length > 0 && <ol ref={log} role="log" aria-live="polite">{segments.map((segment, index) => <li key={index} data-key={keys.includes(segment) || undefined}><time>{clock(segment.start)}</time><p>{figureParts(segment.text).map((part, at) => part.figure ? <mark key={at}>{part.text}</mark> : part.text)}</p></li>)}</ol>}
              {!segments.length && <p className="calls-hint">Open the webcast, then press Transcribe what I hear. The words show here with their time, and Memory keeps them.</p>}
              <div className="calls-listen">
                <select value={input} onChange={(event) => setInput(event.target.value)} disabled={listening !== 'off'} aria-label="Audio input">{computerSoundAvailable() && <option value={COMPUTER_SOUND}>This computer's sound</option>}<option value="">Microphone</option>{inputs.filter((item) => item.id && item.id !== 'default').map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
                {listening === 'on' ? <><button type="button" className="ge-btn ge-btn-danger" onClick={() => void stopListening()}>Stop</button><span className="calls-level" aria-hidden="true"><span ref={level} /></span></> : <button type="button" className="ge-btn" onClick={() => void startListening()} disabled={listening === 'starting'}>{listening === 'starting' ? 'Starting' : 'Transcribe what I hear'}</button>}
                {pending > 0 && <small>{pending} {pending === 1 ? 'passage' : 'passages'} waiting</small>}
              </div>
              {captureError && <p className="calls-hint" role="alert">{captureError}</p>}
              {speechNeeded && <SpeechSetup reason={speechNeeded}/>}
            </div>
          </section>

          {segments.length > 0 && <div className="calls-pair">
            <section aria-label="Tone"><SectionHead title="Tone" note="A count of words, not a model" /><div className="ge-card"><p className="calls-tone"><strong>{tone.score > 0.1 ? 'More positive words' : tone.score < -0.1 ? 'More negative words' : 'Balanced'}</strong><span>{tone.positive} positive and {tone.negative} negative of {tone.words} words</span></p>
              <svg className="calls-bars" viewBox={`0 0 ${Math.max(30, windows.length) * 14} 64`} preserveAspectRatio="none" role="img" aria-label="Positive and negative words in each two minutes of the call"><line x1="0" x2={Math.max(30, windows.length) * 14} y1="32" y2="32" />{windows.map((entry, index) => <g key={entry.start}><rect className="up" x={index * 14 + 2} width="10" y={32 - (entry.positive / peak) * 30} height={(entry.positive / peak) * 30} /><rect className="down" x={index * 14 + 2} width="10" y="32" height={(entry.negative / peak) * 30} /></g>)}</svg>
              <small>Each bar is two minutes: positive words above the line, negative words below it.</small></div></section>
            <section aria-label="Key lines"><SectionHead title="Key lines" note="Figures and guidance" /><div className="ge-card">{keys.length ? <ul className="calls-keys">{keys.map((segment) => <li key={segment.start}><time>{clock(segment.start)}</time><span>{segment.text}</span></li>)}</ul> : <p className="calls-hint">No line with a figure or guidance yet.</p>}</div></section>
          </div>}
          {room?.earlier.length ? <section aria-label="Earlier calls in Memory"><SectionHead title="Earlier calls" note="In your Memory" /><ul className="ge-card ge-rows">{room.earlier.map((entry) => <li key={entry.objectId} className="ge-row desk-row-open" data-plain><div className="ge-row-text"><strong><button type="button" onClick={() => openWindow('files', 'Unified Files', { objectId: entry.objectId })}>{entry.label}</button></strong></div></li>)}</ul></section> : null}
        </>}
      </div>

      <aside className="calls-next" aria-label="This week's earnings calls">
        <SectionHead title={filter ? 'Found' : day ? dayLabel(day) : 'Next'} note={datesFrom(rows.length ? rows : calls || [])} />
        <input className="ge-field" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Find a company" aria-label="Find a company" />
        {!calls && !callsError && <LoadingSkeleton label="Reading the calendar" count={5} height={62} />}
        {reminderError && <p className="calls-note" role="alert">{reminderError}</p>}
        {calls && (rows.length ? <ul className="ge-card ge-rows">{rows.slice(0, 60).map((call) => { const set = Boolean(reminder(call.symbol)); return <li key={call.symbol + callDay(call)} className="ge-row desk-row-open" data-open={selected?.symbol === call.symbol && date === callDay(call) || undefined}>
          <span className="ge-row-tile"><AssetIdentity symbol={call.symbol} /></span>
          <div className="ge-row-text"><strong><button type="button" aria-label={`${call.symbol}, ${call.name}`} aria-pressed={selected?.symbol === call.symbol && date === callDay(call)} onClick={() => setSelected(call)}>{call.name}</button></strong><small>{[call.symbol, filter ? dayLabel(callDay(call)) : '', whenLabel(call.time).toLowerCase(), call.forecastConflict || (call.epsEst && call.epsEst!=='TBD') ? `forecast ${forecastDisplay(call)}` : ''].filter(Boolean).join(', ')}</small></div>
          <div className="ge-row-end"><button type="button" className="ge-btn ge-btn-small" aria-pressed={set} disabled={reminding.includes(call.symbol)} title={set ? 'Press to take the reminder off' : `An alert comes when ${call.symbol} files its results with the SEC`} onClick={() => void remind(call.symbol)}>{set ? 'Reminder on' : 'Remind me'}</button></div></li>; })}</ul> : <p className="calls-note">{filter ? `No call for “${filter}” in the calendar.` : 'No calls on this day.'}</p>)}
      </aside>
    </div>
  </section>;
}
const digestOf = (list: Segment[]) => `${list.length}:${list.at(-1)?.end ?? 0}:${list.at(-1)?.text.length ?? 0}`;
