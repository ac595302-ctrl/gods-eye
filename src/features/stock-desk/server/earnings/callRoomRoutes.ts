import { createHash } from 'node:crypto';
import express, { type Express, type RequestHandler } from 'express';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryObject, WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';
import { parseSecSubmissions, type SecFiling } from '../market/filings';
import type { SecRegistration } from '../market/publicIdentifiers';
import { compareRevenue, compareToConsensus, consensusForCall, earningsReleaseFiling, keyLines, parseConsensus, releaseDocument, releaseFigures, releaseText, toneOf, transcriptDigest, webcastLinks, type Comparison, type ConsensusSnapshot, type ReleaseFigure } from './callRoom';

export type Segment = { start: number; end: number; text: string };
type Release = { filing: SecFiling; document: string | null; figures: ReleaseFigure[]; webcasts: string[] };
type Deps = {
  read: RequestHandler; mutate: RequestHandler; memory: () => IntelRuntimeStore;
  registration(symbol: string): Promise<SecRegistration | null>;
  secJson(url: string): Promise<any>;
  secText(url: string): Promise<string>;
  /** The company's next-report consensus from the calendar provider (no paid source); optional. */
  consensus?(symbol: string): Promise<ConsensusSnapshot | null>;
  now?: () => number;
};
const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SEGMENTS = 1500, MAX_TRANSCRIPT_CHARS = 200_000;

/** One call: the event, the release figures read from the 8-K exhibit, and the operator's local transcript, all in
 * Unified Memory under stable keys (earnings-call:SYMBOL:DATE, earnings-release-figures:ACCESSION,
 * earnings-call-transcript:SYMBOL:DATE), revised in place as they grow. */
function callObject(input: { symbol: string; date: string; company: string; consensus: number | null; sourceId: string; release?: Release & { comparisons: Comparison[] }; snapshot?: ConsensusSnapshot | null }): WorldMemoryPromotionObjectInput {
  return { clientRef: 'call', object: { canonicalKey: `earnings-call:${input.symbol}:${input.date}`, kind: 'event', subtype: 'earnings_call',
    displayLabel: `${input.company} (${input.symbol}) earnings call · ${input.date}`.slice(0, 220),
    description: `${input.company} (${input.symbol}) quarterly results and call on ${input.date}.${input.consensus !== null ? ` Consensus earnings per share before the release: ${input.consensus} (earnings calendar).` : ''}`,
    epistemicClass: 'source_observation', sensitivity: 'public',
    metadata: { sourceApp: 'stock-desk', originSourceId: input.sourceId, symbol: input.symbol, occurredAt: input.date, consensusEps: input.consensus, ...(input.snapshot ? { consensusSnapshot: input.snapshot } : {}),
      ...(input.release ? { accession: input.release.filing.accession, filingUrl: input.release.filing.url, webcasts: input.release.webcasts } : {}) } } };
}

export function retainRelease(memory: IntelRuntimeStore, input: { symbol: string; date: string; company: string; consensus: number | null; release: Release; snapshot?: ConsensusSnapshot | null }) {
  const { filing, figures } = input.release, comparisons = compareToConsensus(figures, input.consensus), revenue = compareRevenue(figures, input.snapshot || null);
  const lines = figures.map((figure) => `${figure.kind === 'eps' ? 'Per-share earnings' : figure.kind === 'revenue' ? 'Revenue' : 'Guidance'} (${figure.basis}): ${figure.sentence}`);
  // A corrected reading of the same release revises its records (the keys carry what was read, not only the filing).
  const reading = createHash('sha256').update(JSON.stringify(figures)).digest('hex').slice(0, 16);
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `earnings-release:${filing.accession}:${reading}`, producerId: 'stock-earnings-intake', originClass: 'raw_observation',
    packet: { id: `earnings-release:${filing.accession}:${reading}`, title: `${input.company} results release · ${filing.filedDate}`, sourceApp: 'stock-desk', sourceKind: 'market_context', scopeKey: 'stock-desk', sensitivity: 'public',
      text: `${input.company} (${input.symbol}) results, 8-K item 2.02 accepted by the SEC at ${filing.acceptedAt}. Sentences read from the press release exhibit:\n\n${lines.join('\n')}`.slice(0, 20_000),
      tags: ['stock-desk', 'earnings'], labels: ['Earnings release', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'earnings_release', symbol: input.symbol, accession: filing.accession, url: filing.url, document: input.release.document, publishedAt: filing.acceptedAt,
        provenance: { source: 'SEC EDGAR 8-K item 2.02', licence: 'public-domain', delay: 'minutes after SEC acceptance' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('The release did not receive a Memory source receipt.');
  const objects: WorldMemoryPromotionObjectInput[] = [callObject({ ...input, sourceId, release: { ...input.release, comparisons }, snapshot: input.snapshot }), { clientRef: 'figures', object: {
    canonicalKey: `earnings-release-figures:${filing.accession}`, kind: 'evidence', subtype: 'earnings_release',
    displayLabel: `${input.company} results release · ${filing.filedDate}`.slice(0, 220), description: lines.join('\n').slice(0, 4000) || 'No headline figures were found by the fixed patterns; read the release.',
    identifiers: { secAccession: filing.accession }, epistemicClass: 'source_observation', sensitivity: 'public',
    metadata: { sourceApp: 'stock-desk', originSourceId: sourceId, symbol: input.symbol, accession: filing.accession, url: filing.url, document: input.release.document, publishedAt: filing.acceptedAt, knownAt: filing.acceptedAt,
      figures, webcasts: input.release.webcasts,
      // Deterministic: reported figure minus calendar consensus. Consensus is usually adjusted; the basis travels with it.
      comparison: { consensus: input.consensus, consensusSource: 'earnings calendar', results: comparisons.map((entry) => ({ basis: entry.figure.basis, reported: entry.figure.value, difference: entry.difference, outcome: entry.outcome })) },
      ...(revenue ? { revenueComparison: { reported: revenue.reported, consensus: revenue.consensus, difference: revenue.difference, outcome: revenue.outcome, consensusReadAt: revenue.observedAt, consensusSource: revenue.source } } : {}),
      provenance: { source: 'SEC EDGAR', licence: 'public-domain' } } } }];
  const relations: WorldMemoryPromotionRelationInput[] = [{ clientRef: 'reports', sourceRef: 'figures', targetRef: 'call', relation: { relationType: 'reports_on',
    description: 'The results release reports on this quarter.', evidence: [{ text: `SEC accession ${filing.accession}` }], metadata: { basis: 'regulatory_filing', sourceApp: 'stock-desk' } } }];
  const promoted = memory.commitWorldMemoryPromotionBatch({ producerId: 'stock-earnings-project', originSourceId: sourceId, idempotencyKey: `earnings-release-project:${filing.accession}:${reading}:${input.consensus}:${input.snapshot?.observedAt || ''}`.slice(0, 180), objects, relations }, { clientSubmission: false });
  return { comparisons, revenue, objectId: promoted.objects.find((entry) => entry.clientRef === 'figures')?.object.id, callId: promoted.objects.find((entry) => entry.clientRef === 'call')?.object.id };
}

/** The consensus read before the release, kept on the call so the comparison survives the provider moving on. */
export function retainConsensus(memory: IntelRuntimeStore, input: { symbol: string; date: string; company: string; consensus: number | null; snapshot: ConsensusSnapshot }) {
  const { snapshot } = input, key = `earnings-consensus:${input.symbol}:${input.date}:${snapshot.observedAt.slice(0, 13)}`;
  const amount = (value: number | null) => value === null ? 'not given' : value >= 1e9 ? `$${(value / 1e9).toFixed(2)}B` : `$${(value / 1e6).toFixed(0)}M`;
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: key, producerId: 'stock-earnings-intake', originClass: 'raw_observation',
    packet: { id: key, title: `${input.company} consensus before results · ${input.date}`, sourceApp: 'stock-desk', sourceKind: 'market_context', scopeKey: 'stock-desk', sensitivity: 'public',
      text: `Consensus for ${input.company} (${input.symbol}) results on ${snapshot.reportDate}, read ${snapshot.observedAt} from the ${snapshot.source}: EPS ${snapshot.epsAverage ?? 'not given'}; revenue ${amount(snapshot.revenueAverage)} (range ${amount(snapshot.revenueLow)} to ${amount(snapshot.revenueHigh)}).`,
      tags: ['stock-desk', 'earnings', 'consensus'], labels: ['Consensus estimate', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'earnings_consensus', symbol: input.symbol, date: input.date, publishedAt: snapshot.observedAt, provenance: { source: snapshot.source, licence: 'provider-terms' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('The consensus did not receive a Memory source receipt.');
  memory.commitWorldMemoryPromotionBatch({ producerId: 'stock-earnings-project', originSourceId: sourceId, idempotencyKey: `${key}:project`.slice(0, 180),
    objects: [callObject({ ...input, sourceId })], relations: [] }, { clientSubmission: false });
}

export function retainTranscript(memory: IntelRuntimeStore, input: { symbol: string; date: string; company: string; consensus: number | null; segments: Segment[]; provider: string }) {
  const digest = transcriptDigest(input.segments), text = input.segments.map((segment) => `[${clock(segment.start)}] ${segment.text}`).join('\n').slice(0, MAX_TRANSCRIPT_CHARS);
  const tone = toneOf(text);
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `earnings-transcript:${input.symbol}:${input.date}:${digest}`, producerId: 'stock-earnings-intake', originClass: 'raw_observation',
    packet: { id: `earnings-transcript:${input.symbol}:${input.date}:${digest}`, title: `${input.company} earnings call transcript · ${input.date}`, sourceApp: 'stock-desk', sourceKind: 'market_context', scopeKey: 'stock-desk',
      // The operator's own capture: it may hold room audio, so it is not marked public.
      sensitivity: 'internal', text: `Machine transcript made on this device from the operator's audio input (${input.provider}); not verified and not an official transcript.\n\n${text}`,
      tags: ['stock-desk', 'earnings', 'transcript'], labels: ['Call transcript', 'Machine transcript'],
      metadata: { schemaVersion: 1, basis: 'call_transcript', symbol: input.symbol, date: input.date, segments: input.segments.length, publishedAt: new Date().toISOString(), provenance: { source: `Local speech recognition (${input.provider})`, licence: 'operator-capture' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'possible' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('The transcript did not receive a Memory source receipt.');
  const objects: WorldMemoryPromotionObjectInput[] = [callObject({ ...input, sourceId }), { clientRef: 'transcript', object: {
    canonicalKey: `earnings-call-transcript:${input.symbol}:${input.date}`, kind: 'evidence', subtype: 'call_transcript',
    displayLabel: `${input.company} earnings call transcript · ${input.date}`.slice(0, 220), description: text.slice(0, 4000),
    epistemicClass: 'source_observation', sensitivity: 'internal',
    metadata: { sourceApp: 'stock-desk', originSourceId: sourceId, symbol: input.symbol, date: input.date, provider: input.provider, machineTranscript: true, segments: input.segments,
      tone: { ...tone, method: 'fixed word list (counts, not a model)' }, keyLines: keyLines(input.segments), knownAt: new Date().toISOString() } } }];
  const relations: WorldMemoryPromotionRelationInput[] = [{ clientRef: 'transcribes', sourceRef: 'transcript', targetRef: 'call', relation: { relationType: 'reports_on',
    description: 'A machine transcript of the call, made on this device.', evidence: [{ text: `${input.segments.length} passages from the operator's audio input` }], metadata: { basis: 'operator_capture', sourceApp: 'stock-desk' } } }];
  const promoted = memory.commitWorldMemoryPromotionBatch({ producerId: 'stock-earnings-project', originSourceId: sourceId, idempotencyKey: `earnings-transcript-project:${input.symbol}:${input.date}:${digest}`.slice(0, 180), objects, relations }, { clientSubmission: false });
  return { objectId: promoted.objects.find((entry) => entry.clientRef === 'transcript')?.object.id, savedAt: new Date().toISOString(), tone };
}
const clock = (seconds: number) => `${Math.floor(seconds / 3600) ? Math.floor(seconds / 3600) + ':' : ''}${String(Math.floor(seconds / 60) % 60).padStart(Math.floor(seconds / 3600) ? 2 : 1, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function cleanSegments(value: unknown): Segment[] | null {
  if (!Array.isArray(value) || value.length > MAX_SEGMENTS) return null;
  const out: Segment[] = [];
  let total = 0;
  for (const entry of value) {
    const start = Number(entry?.start), end = Number(entry?.end), text = typeof entry?.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim().slice(0, 4000) : '';
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end > 6 * 3600 || !text) return null;
    total += text.length; if (total > MAX_TRANSCRIPT_CHARS) return null;
    out.push({ start, end, text });
  }
  return out;
}

export function registerEarningsCallRoutes(app: Express, deps: Deps) {
  const now = deps.now || Date.now;
  const registrations = new Map<string, { at: number; value: SecRegistration | null }>();
  const submissions = new Map<string, { at: number; filings: SecFiling[] }>();
  const releases = new Map<string, Release>();
  const registration = async (symbol: string) => {
    const cached = registrations.get(symbol);
    if (cached && now() - cached.at < 86_400_000) return cached.value;
    const value = await deps.registration(symbol);
    registrations.set(symbol, { at: now(), value }); if (registrations.size > 200) registrations.delete(registrations.keys().next().value!);
    return value;
  };
  // While a room is open its page asks every minute; SEC is read at most once per 45 s per registrant.
  const filingsOf = async (cik: string) => {
    const cached = submissions.get(cik);
    if (cached && now() - cached.at < 45_000) return cached.filings;
    const filings = parseSecSubmissions(await deps.secJson(`https://data.sec.gov/submissions/CIK${cik}.json`), new Date(now()));
    submissions.set(cik, { at: now(), filings }); if (submissions.size > 100) submissions.delete(submissions.keys().next().value!);
    return filings;
  };
  const readRelease = async (cik: string, filing: SecFiling): Promise<Release> => {
    const known = releases.get(filing.accession);
    if (known) return known;
    const folder = filing.indexUrl.replace(/\/[^/]+$/, '');
    const index = await deps.secJson(`${folder}/index.json`).catch(() => null);
    const names: string[] = Array.isArray(index?.directory?.item) ? index.directory.item.map((item: any) => String(item?.name || '')).filter(Boolean) : [];
    const name = releaseDocument(names), document = name ? `${folder}/${name}` : filing.url;
    const html = await deps.secText(document);
    const text = releaseText(html);
    const release = { filing, document, figures: releaseFigures(text), webcasts: webcastLinks(html, text) };
    releases.set(filing.accession, release); if (releases.size > 200) releases.delete(releases.keys().next().value!);
    void cik;
    return release;
  };
  // Consensus snapshots read before a call's release, by symbol and date (also kept on the call record in Memory).
  const snapshots = new Map<string, ConsensusSnapshot>();
  // A provider with no consensus for a company is asked again after ten minutes, not on every read of its room.
  const misses = new Map<string, number>();
  // One release is retained once for each consensus it is compared with; later reads of the room reuse that result.
  const retained = new Map<string, ReturnType<typeof retainRelease>>();
  const storedSnapshot = (symbol: string, date: string): ConsensusSnapshot | null => {
    try {
      const call = deps.memory().listWorldMemoryObjects({ subtypes: ['earnings_call'], limit: 200, includeTotal: false }).objects.find((object: WorldMemoryObject) => object.canonicalKey === `earnings-call:${symbol}:${date}`);
      return ((call?.metadata as any)?.consensusSnapshot as ConsensusSnapshot) || null;
    } catch { return null; }
  };
  const snapshotFor = async (symbol: string, date: string, company: string, consensus: number | null) => {
    const key = `${symbol}:${date}`;
    const known = snapshots.get(key) || storedSnapshot(symbol, date);
    if (known) { snapshots.set(key, known); return known; }
    if (!deps.consensus || now() - (misses.get(symbol) ?? -Infinity) < 600_000) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = await Promise.race([deps.consensus(symbol).catch(() => null), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 4000); })]);
    clearTimeout(timer);
    const fitting = consensusForCall(read, date);
    if (!fitting) { misses.set(symbol, now()); if (misses.size > 300) misses.delete(misses.keys().next().value!); return null; }
    snapshots.set(key, fitting);
    if (snapshots.size > 300) { const oldest = snapshots.keys().next().value; if (oldest) snapshots.delete(oldest); }
    try { retainConsensus(deps.memory(), { symbol, date, company, consensus, snapshot: fitting }); } catch { /* the room still answers */ }
    return fitting;
  };
  const transcriptsOf = (symbol: string) => {
    try { return deps.memory().listWorldMemoryObjects({ subtypes: ['call_transcript'], limit: 80, includeTotal: false }).objects.filter((object: WorldMemoryObject) => String(object.canonicalKey || '').startsWith(`earnings-call-transcript:${symbol}:`)); }
    catch { return []; }
  };

  /** The release that Memory holds for this call, with no provider read: a room that was read before opens at once. */
  const keptRelease = (symbol: string, date: string, consensus: number | null) => {
    try {
      const memory = deps.memory(), find = (subtype: string, key: string) => memory.listWorldMemoryObjects({ subtypes: [subtype], limit: 200, includeTotal: false }).objects.find((object: WorldMemoryObject) => object.canonicalKey === key);
      const call = find('earnings_call', `earnings-call:${symbol}:${date}`), accession = String((call?.metadata as any)?.accession || '');
      const record = accession ? find('earnings_release', `earnings-release-figures:${accession}`) : undefined, data = record?.metadata as any;
      if (!record || !Array.isArray(data?.figures) || !data.url) return null;
      const figures = data.figures as ReleaseFigure[], acceptedAt = String(data.publishedAt || '');
      return { state: 'found' as const, filing: { accession, url: String(data.url), indexUrl: String(data.url), acceptedAt, filedDate: acceptedAt.slice(0, 10) }, document: data.document || null, figures, webcasts: Array.isArray(data.webcasts) ? data.webcasts : [],
        comparisons: compareToConsensus(figures, consensus ?? (call?.metadata as any)?.consensusEps ?? null), revenue: compareRevenue(figures, (call?.metadata as any)?.consensusSnapshot || null), objectId: record.id, callId: call!.id };
    } catch { return null; }
  };

  app.get('/api/stock-desk/earnings/:symbol/room', deps.read, async (req, res) => {
    const symbol = String(req.params.symbol || '').toUpperCase(), date = String(req.query.date || '');
    if (!SYMBOL.test(symbol) || !DATE.test(date)) return void res.status(400).json({ error: 'Choose a listed company and a call date.' });
    const consensus = parseConsensus(req.query.consensus), company = String(req.query.company || symbol).slice(0, 160);
    const transcripts = transcriptsOf(symbol), own = transcripts.find((object) => object.canonicalKey === `earnings-call-transcript:${symbol}:${date}`);
    const transcript = own ? { objectId: own.id, segments: Array.isArray((own.metadata as any)?.segments) ? (own.metadata as any).segments : [], savedAt: (own.metadata as any)?.knownAt, provider: (own.metadata as any)?.provider } : null;
    const earlier = transcripts.filter((object) => object !== own).slice(0, 8).map((object) => ({ objectId: object.id, label: object.displayLabel, date: (object.metadata as any)?.date }));
    res.setHeader('Cache-Control', 'no-store');
    // What is kept, at once: the page shows it and reads the providers in a second request.
    if (req.query.kept === '1') return void res.json({ symbol, date, company, consensus, transcript, earlier, kept: true, consensusSnapshot: snapshots.get(`${symbol}:${date}`) || storedSnapshot(symbol, date), release: keptRelease(symbol, date, consensus) || { state: 'reading', note: '' } });
    try {
      const registrant = await registration(symbol);
      if (!registrant) return void res.json({ symbol, date, company, consensus, release: { state: 'no_registration', note: 'SEC EDGAR lists no registrant with this ticker (foreign issuers may file elsewhere).' }, transcript, earlier });
      // The filings and the consensus come from two providers: both are read at the same time.
      const [filings, snapshot] = await Promise.all([filingsOf(registrant.cik), snapshotFor(symbol, date, registrant.name || company, consensus)]);
      const filing = earningsReleaseFiling(filings, date);
      if (!filing) return void res.json({ symbol, date, company: registrant.name || company, cik: registrant.cik, consensus, transcript, earlier, consensusSnapshot: snapshot,
        release: { state: 'waiting', checkedAt: new Date(now()).toISOString(), note: 'No results 8-K (item 2.02) on SEC EDGAR for this call yet. This page checks again every minute while it is open.' } });
      const release = await readRelease(registrant.cik, filing);
      const storedKey = `${filing.accession}:${date}:${consensus}:${snapshot?.observedAt || ''}`;
      let stored = retained.get(storedKey) || null;
      if (!stored) try { stored = retainRelease(deps.memory(), { symbol, date, company: registrant.name || company, consensus, release, snapshot }); retained.set(storedKey, stored); if (retained.size > 200) retained.delete(retained.keys().next().value!); } catch { /* the room still answers */ }
      res.json({ symbol, date, company: registrant.name || company, cik: registrant.cik, consensus, transcript, earlier, consensusSnapshot: snapshot,
        release: { state: 'found', filing: { accession: filing.accession, url: filing.url, indexUrl: filing.indexUrl, acceptedAt: filing.acceptedAt, filedDate: filing.filedDate }, document: release.document,
          figures: release.figures, webcasts: release.webcasts, comparisons: stored?.comparisons || compareToConsensus(release.figures, consensus), revenue: stored ? stored.revenue : compareRevenue(release.figures, snapshot), objectId: stored?.objectId, callId: stored?.callId } });
    } catch {
      res.status(502).json({ symbol, date, company, consensus, transcript, earlier, release: { state: 'unavailable', note: 'SEC EDGAR did not answer. The page tries again in a minute.' } });
    }
  });

  app.put('/api/stock-desk/earnings/:symbol/transcript', deps.mutate, express.json({ limit: '1mb' }), (req, res) => {
    const symbol = String(req.params.symbol || '').toUpperCase(), date = String(req.body?.date || '');
    const segments = cleanSegments(req.body?.segments);
    if (!SYMBOL.test(symbol) || !DATE.test(date) || !segments?.length) return void res.status(400).json({ error: 'Send the call date and at least one transcript passage (at most 1,500).' });
    const provider = String(req.body?.provider || 'local speech recognition').slice(0, 60), company = String(req.body?.company || symbol).slice(0, 160);
    try { res.json(retainTranscript(deps.memory(), { symbol, date, company, consensus: parseConsensus(req.body?.consensus), segments, provider })); }
    catch (error) { res.status(503).json({ error: error instanceof Error ? error.message : 'Memory did not keep the transcript.' }); }
  });
}
