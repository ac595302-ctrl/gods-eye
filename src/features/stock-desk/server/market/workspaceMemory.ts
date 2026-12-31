import { semantic, marketPacketIdentity } from '../../shared/marketSnapshotIdentity';
import { isGeneratedHistory, assessHistory } from '../../shared/candleEvidence';
import { legacyPortfolioView } from '../../../../platform/memory/server/sources/personalMarketSources';
import {marketEvidenceView} from "../../shared/marketEvidenceView";
import { MARKET_READ_ENDPOINT, MARKET_READ_INLINE_BYTES, MARKET_READ_MAX_BYTES } from "../../shared/retentionScope";
import { createHash } from "node:crypto";
import { PROVIDER_PACKET_KIND, claimsProviderReceipt, providerContentMatches } from './store';
import type { AlcoMarketPacket } from '../../../../types/alcoMarket';
import { z } from "zod";
import {
  getIntelRuntimeStore,
  type IntelRuntimeStore,
} from "../../../../platform/memory/server/intelRuntimeStore";
import type { WorldMemoryPromotionObjectInput } from "../../../../types/worldMemory";
export const marketWorkspaceSnapshot = z
  .object({
    title: z.string().trim().min(1).max(120),
    view: z.enum([
      "dashboard",
      "asset",
      "screener",
      "strategies",
      "watchlist",
      "terminal",
    ]),
    symbols: z.array(z.string().regex(/^[A-Z0-9.\-^=]{1,24}$/)).max(8),
    snapshot: z.unknown(),
  })
  .strict();
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** What the record holds, first, so a list shows that rather than the same caveat on every row. */
type QuoteLine={symbol:string;name?:string;c:number;dp?:number;delayed?:boolean;stale?:boolean;source?:string;at?:number;quality?:string;currency?:string};
/** Every quote a snapshot holds, from either shape the desk saves: a single quote,
 * a quotes list, or a quote board keyed by symbol ({data:{SYMBOL:{...}}}). */
export function snapshotQuotes(snapshot: unknown, symbols: string[]): QuoteLine[] {
  const data = (snapshot && typeof snapshot === "object" ? snapshot : {}) as Record<string, any>;
  const board = Number.isFinite(data.data?.c) ? [{symbol:symbols[0],...data.data}]
    : data.data && typeof data.data === "object" && !Array.isArray(data.data)
    ? Object.entries(data.data as Record<string, any>).map(([symbol, quote]) => ({ symbol, ...(quote || {}) })) : [];
  const raw = [...(data.quote ? [{ symbol: data.symbol || symbols[0], ...data.quote }] : []), ...(Array.isArray(data.quotes) ? data.quotes : []), ...board];
  if (!raw.some(row => Number.isFinite(row?.c)) && Array.isArray(data.marketView?.quotes)) {
    for (const q of data.marketView.quotes) if (q && typeof q === 'object') raw.push({
      ...q,c:q.price,dp:q.changePercent,sourceQuality:q.quality,source:q.provider,marketTimestamp:q.observedAt,
    });
  }
  return raw.filter((quote) => symbols.includes(quote?.symbol) && Number.isFinite(quote?.c) && quote.c>0).map((quote) => ({
    ...(typeof quote.currency==='string' && /^[A-Z]{3}$/.test(quote.currency) ? {currency:quote.currency} : {}),
    ...(typeof quote.sourceQuality==='string' ? {quality:quote.sourceQuality} : {}),
    symbol: quote.symbol, ...(typeof quote.name === "string" && quote.name.trim() ? { name: quote.name.trim() } : {}), c: Number(quote.c),
    ...(Number.isFinite(quote.dp) ? { dp: Number(quote.dp) } : {}), ...(typeof quote.delayed === "boolean" ? { delayed: quote.delayed } : {}),
    ...(quote.stale === true ? { stale: true } : {}), ...(typeof (quote.attribution || quote.source) === "string" ? { source: String(quote.attribution || quote.source) } : {}),
    ...(Number.isSafeInteger(quote.marketTimestamp) && quote.marketTimestamp>0 && quote.marketTimestamp<=8.64e15 ? { at: Number(quote.marketTimestamp) } : {}),
  }));
}
const quoteLine = (quote: QuoteLine) => {
  const move = quote.dp === undefined ? "" : ` (${quote.dp > 0 ? "+" : ""}${quote.dp.toFixed(2)}%)`;
  const state = [quote.stale ? "stale" : quote.delayed ? "delayed" : quote.quality==="live" ? "reported live at capture" : quote.quality || "timing unconfirmed", quote.source || "", quote.at ? "as of " + new Date(quote.at).toISOString().replace("T", " ").slice(0, 16) + " UTC" : ""].filter(Boolean).join(", ");
  return `${quote.symbol}${quote.name ? " (" + quote.name + ")" : ""} ${quote.c.toFixed(2)}${quote.currency ? " "+quote.currency : ""}${move}${state ? " · " + state : ""}`;
};
/** What the record holds, first, so a list shows that rather than the same caveat on every row. */
function marketSnapshotLead(snapshot: unknown, symbols: string[]) {
  const data = (snapshot && typeof snapshot === "object" ? snapshot : {}) as Record<string, any>;
  const quotes = snapshotQuotes(snapshot, symbols);
  const headlines = Array.isArray(data.headlines) ? data.headlines.length : 0;
  // Screen and strategy rows: the symbol and its named values, as supplied.
  const rows = (Array.isArray(data.results) ? data.results : Array.isArray(data.rows) ? data.rows : []).filter((row: any) => typeof row?.symbol === "string").slice(0, 12)
    .map((row: Record<string, unknown>) => `${row.symbol}: ${Object.entries(row).filter(([key, value]) => key !== "symbol" && !/time|at$/i.test(key) && (typeof value === "number" || (typeof value === "string" && value.length <= 24))).slice(0, 6).map(([key, value]) => `${key} ${value}`).join(", ")}`);
  const lines = [...quotes.slice(0, 12).map(quoteLine), ...(quotes.length > 12 ? [`and ${quotes.length - 12} more quotes`] : []), ...rows, ...(headlines ? [`${headlines} ${headlines === 1 ? "headline" : "headlines"}`] : [])];
  return lines.length ? lines.join("\n") : `${symbols.join(", ") || "Stock Desk"} view.`;
}

type Capture = {
  stableIdentity?: string;
  retainedSource?: {id:string;text:string};
  payloadNamespace?: string;
  requestToken?: string;
  observedAt?: number;
  memberSymbols?: string[];
};

export function retainMarketWorkspace(
  value: unknown,
  memory: IntelRuntimeStore = getIntelRuntimeStore(),
  options?: Capture,
) {
  return memory.inWorldMemoryTransaction(() => saveWorkspace(value,memory,options));
}

function saveWorkspace(value:unknown, memory:IntelRuntimeStore, options?:Capture) {
  const input = marketWorkspaceSnapshot.parse(value);
  // Unified Files follows this top-level reference when opening original
  // prices. Only a validated read can bind a packet to a workspace edition.
  if (!options?.retainedSource && input.snapshot && typeof input.snapshot === 'object' &&
      ('marketPacketId' in input.snapshot || 'marketView' in input.snapshot)) {
    throw Object.assign(Error('Only retained Stock Desk reads can attach provider receipts.'), { statusCode: 400 });
  }
  const raw = JSON.stringify(input.snapshot, (key,part)=>{
    if (key==='operatorDrawings' || key==='privatePositions' || key==='portfolioKey' || key==='drawingKey')
      throw Object.assign(Error('Personal annotations and positions are kept separately from market observations.'),{statusCode:400});
    return part;
  });
  if (!raw || Buffer.byteLength(raw) > 24000)
    throw Object.assign(Error("Market context exceeds 24 KB."), {
      statusCode: 400,
    });
  const symbols = [...new Set(options?.memberSymbols || input.symbols)].sort();
  const hash = digest({
    title:input.title,
    view: input.view,
    symbols,
    snapshot: semantic(input.snapshot),
  });
  // Current quote/chart workspaces revise one Memory record; immutable market packets keep every retained version.
  const identity =
    options?.stableIdentity ||
    // The quote board and watchlist are one living view each: they
    // revise one record as symbols change. Asset and terminal views revise one record per asset.
    (["dashboard", "watchlist"].includes(input.view)
      ? digest({ view: input.view })
      : ["asset", "terminal"].includes(input.view)
        ? digest({ view: input.view, symbols })
        : hash);
  // The readable record: what it holds, then its basis. The exact provider response is
  // kept once, in the retained source, as the original; it is not the description.
  const summary = `${marketSnapshotLead(input.snapshot, symbols)}\n\nStock Desk / ${input.view}\n${input.title}\nResearch assets: ${symbols.join(", ") || "none"}\nBasis: retained application snapshot, not independently verified market evidence. Quotes keep their provider quality and observation time. Listing, exchange and currency are as supplied by the provider; missing values remain unknown.`;
  const text = `${summary}\n\nRetained provider response:\n${JSON.stringify(semantic(input.snapshot), null, 2)}`;
  const names = new Map(snapshotQuotes(input.snapshot, symbols).filter((quote) => quote.name).map((quote) => [quote.symbol, { name: quote.name!, source: quote.source || "the quote provider" }]));
  const key='market-workspace:'+identity, base='market-context:'+identity;
  if (base===legacyPortfolioView) throw Error('Private holdings cannot be retained in a shared workspace.');
  const previous=memory.marketWorkspaceHead(key);
  // A new deliberate visit to an earlier view is a new edition. A delayed retry of the same visit is not.
  const token=options?.requestToken;
  if (token && !/^[a-zA-Z0-9-]{8,64}$/.test(token)) throw Object.assign(Error('Invalid save token.'),{statusCode:400});
  const visitAt=Number(token?.split('-')[0])||0;
  if(token&&(!Number.isSafeInteger(visitAt)||visitAt<=0||visitAt>Date.now()+1000 ||
      (previous && previous.visitAt>=visitAt && previous.hash!==hash)))
    throw Object.assign(Error('This save is stale. A different view is already active.'),{statusCode:409});
  const edition='market-edition:'+digest(token?{identity,token}:{identity,hash,previous:previous?.sourceId});
  const repeated=token && memory.marketSource(edition);
  const sourceKey=options?.retainedSource?.id || (repeated ? edition :
    previous?.hash===hash && previous.sourceId ? previous.sourceId : token || previous ? edition : base);
  const priorSource=memory.marketSource(sourceKey);
  const marketVisitAt=Number(priorSource?.metadata.marketVisitAt) || visitAt;
  const observed = options?.observedAt ?? Math.max(0,...snapshotQuotes(input.snapshot,symbols).map(q=>q.at || 0));
  const marketOrder=Number(priorSource?.metadata.marketOrder) || (observed<=Date.now()?observed:0) || 0;
  if(priorSource && priorSource.metadata.snapshotHash!==hash) throw Object.assign(Error('This capture already names a different observation.'),{statusCode:409});
  const deliveryKey=digest({sourceKey,hash});
  // A ticker present in a private list, screener, strategy or provisional
  // fallback is not authority to display that selection in another app.
  const panel=input.snapshot as Record<string,unknown>;
  const eligible=options?.retainedSource
    ? panel?.endpoint==='/chart' && !!panel.chartWindow && symbols.length===1
    : input.view==='terminal' && typeof panel?.focus==='string' && symbols.includes(panel.focus) && !('watchlist' in panel)
      || input.view==='asset' && symbols.length===1 && panel?.symbol===symbols[0] && !('watchlist' in panel);
  const ingress = memory.ingestWorldMemoryEnvelopeV2(
    {
      schemaVersion: 2,
      idempotencyKey: "market-context:" + deliveryKey,
      producerId: "stock-workspace-intake",
      originClass: "app_snapshot",
      packet: {
        id: sourceKey,
        title: "Stock Desk · " + input.title,
        sourceApp: "stock-desk",
        sourceKind: "market_context",
        scopeKey: "stock-desk",
        sensitivity: "internal",
        text: options?.retainedSource?.text || text,
        tags: ["stock-desk", input.view, ...symbols],
        labels: ["Market workspace", "Application snapshot"],
        metadata: {
          schemaVersion: 1,
          view: input.view,
          symbols,
          snapshotHash: hash, marketOrder, marketVisitAt, marketTitle:input.title, marketSummary:summary,
          // Repeated polling of one workspace does not add independent support to a claim.
          dependencyGroupKey:'stock-workspace:'+identity,
          ...(options?.payloadNamespace ? {payloadNamespace:options.payloadNamespace} : {}),
          basis: "app_snapshot",
          payload: semantic(input.snapshot),
        },
        policy: {
          retention: "indefinite",
          // Explicit owner grant for newly retained public-market observations. Existing receipts retain their policy.
          allowedApplications: priorSource ? (priorSource.metadata.policyEnvelope as {allowedApplications:string[]}).allowedApplications : eligible?["stock-desk", "neural-map", "alerts"]:["stock-desk"],
          exportPolicy: "restricted",
          modelProcessing: "allowed",
          piiClassification: "possible",
        },
      },
    },
    { clientSubmission: false },
  );
  const sourceId=ingress.result?.source.id;
  if (!sourceId || sourceId!==sourceKey || ingress.receipt.status!=='completed'
    || ingress.result?.source.metadata.snapshotHash!==hash || !memory.marketSource(sourceId))
    throw Object.assign(Error('Stock Desk could not confirm the current source version.'),{statusCode:409});
  const objects: WorldMemoryPromotionObjectInput[] = [
    {
      clientRef: "snapshot",
      object: {
        canonicalKey: key,
        kind: "evidence",
        subtype: "market_workspace_snapshot",
        displayLabel: input.title,
        description: summary,
        epistemicClass: "application_snapshot",
        sensitivity: "internal",
        identifiers: { marketSnapshotHash: hash },
        metadata: {
          sourceApp: "stock-desk",
          view: input.view,
          symbols,
          units: "As supplied; preserve currency and percentage labels",
          basis: "app_snapshot",
          marketHeadSourceId:sourceId,marketOrder,marketVisitAt,marketHeadRevision:ingress.result.source.contentHash,
          marketSnapshot: semantic(input.snapshot),
          marketView: (input.snapshot as any)?.marketView,
          // Where the complete provider response is kept under this record's source (Unified Files offers its download).
          ...(options?.payloadNamespace ? { payloadNamespace: options.payloadNamespace } : {}),
        },
      },
    },
    ...symbols.map((symbol) => ({
      clientRef: "symbol:" + symbol,
      object: {
        canonicalKey: "market-symbol:stock-desk:" + symbol,
        kind: "entity" as const,
        subtype: "market_instrument",
        displayLabel: symbol,
        description: names.get(symbol) ? `${symbol} — ${names.get(symbol)!.name} (name as reported by ${names.get(symbol)!.source}). Research symbol; listing, exchange and currency are not verified. Linked observations keep provider identity, dates, units and quality.` : `Market instrument ${symbol}. Ticker or index symbol used by Stock Desk providers. Linked observations retain provider identity, dates, units and quality. Issuer and listing details are separate provider-sourced attributes.`,
        identifiers: { namespace: "stock-desk", symbol },
        epistemicClass: "operator_selected_identifier",
        sensitivity: "internal" as const,
        metadata: {
          sourceApp: "stock-desk",
          providerNamespace: "stock-desk",
          symbol,
          ...(names.get(symbol) ? { providerReportedName: names.get(symbol)!.name, providerNameSource: names.get(symbol)!.source, listing: "unresolved" } : { listing: "unresolved" }),
        },
      },
    })),
  ];
  let snapshotId='';
  const instruments:Array<{symbol:string;objectId:string}>=[];
  for (let offset=0;offset<Math.max(1,symbols.length);offset+=8) {
    // One source, one workspace node. Continue from its canonical ID on each bounded page.
    const promoted=memory.commitWorldMemoryPromotionBatch({
      producerId:'stock-workspace-project',originSourceId:sourceId,
      idempotencyKey:'market-context-objects:'+deliveryKey+':'+offset,
      objects:offset===0 ? objects.slice(0,9) : objects.slice(1+offset,9+offset),
      relations:symbols.slice(offset,offset+8).map(symbol=>({
        clientRef:'mentions:'+symbol, sourceRef:snapshotId||'snapshot',targetRef:'symbol:'+symbol,
        relation:{relationType:'mentions',description:'Instrument included in a retained edition of this workspace. See the source for its observation time.',
          metadata:{basis:'explicit_snapshot_membership',confidenceOrigin:'unassessed',sourceApp:'stock-desk',workspace:key}},
      })),
    },{clientSubmission:false});
    for (const item of promoted.objects) {
      if (item.clientRef==='snapshot') snapshotId=item.object.id;
      else if(item.clientRef.startsWith('symbol:')) instruments.push({symbol:item.clientRef.slice(7),objectId:item.object.id});
    }
  }
  const head=memory.marketWorkspaceHead(key);
  if (!head || head.id!==snapshotId || instruments.length!==symbols.length ||
    !memory.confirmMarketMembers(sourceId,snapshotId,instruments))
    throw Object.assign(Error('The market record or its membership changed. Review the current observation.'),{statusCode:409});
  const delivery=ingress.result.source.metadata.worldMemoryDelivery as {generation?:number;policyRevision?:string}|undefined;
  const scope=ingress.result.source.metadata.policyEnvelope as {allowedApplications?:string[]}|undefined;
  return {sourceId,snapshotId,instruments,replayed:ingress.replayed,graphRevision:memory.getWorldMemoryGraphRevision(),
    deskDisplay:eligible&&scope?.allowedApplications?.includes('neural-map')===true,
    snapshotRevision:head.revision,sourceVersion:ingress.result.source.contentHash,sourceGeneration:delivery?.generation,policyRevision:delivery?.policyRevision,current:head.sourceId===sourceId};
}

/** The multipart original of a read over the inline bound, and the reference its market packet holds instead. */
export const LARGE_MARKET_PACKET = "large-market-packet";
const MARKET_READ_REFERENCE = "gods-eye.market-read-reference/v1";
const LARGE_MARKET_READ_SHARE = 0.6;
/** True when this read's complete original is already kept (a repeat read), so the storage check does not apply. */
function largeMarketPacketKept(memory: IntelRuntimeStore, sourceId: string) {
  const source = memory.getWorldMemorySourceById(sourceId);
  return Boolean(source && !source.deletedAt && source.quarantineStatus === "clear" && memory.readStructuredMemoryPayload(sourceId, LARGE_MARKET_PACKET));
}

export function retainMarketReadEvidence(
  value: unknown,
  market: import("./store").AlcoMarketStore,
  memory: IntelRuntimeStore = getIntelRuntimeStore(),
) {
  return memory.inWorldMemoryTransaction(()=>saveRead(value,market,memory));
}

const isSymbol=(value:unknown):value is string=>typeof value==='string' && /^[A-Z0-9.\-^=]{1,24}$/.test(value);
function prepareRead(value: unknown, capturedAt = Date.now()) {
  const input = z
    .object({
      endpoint: z.string().max(1200).regex(MARKET_READ_ENDPOINT),
      data: z.unknown(),
    })
    .strict()
    .parse(value);
  const body = JSON.stringify(input.data), bytes = body ? Buffer.byteLength(body) : 0;
  if (!body || bytes > MARKET_READ_MAX_BYTES)
    throw Object.assign(Error("Source response exceeds retention bounds."), {
      statusCode: 413,
    });
  const endpoint = new URL(input.endpoint, "http://localhost"), data = input.data as Record<string, unknown>;
  if (!data || typeof data!=='object' || isGeneratedHistory(data) || data.schema === MARKET_READ_REFERENCE)
    throw Object.assign(Error('No provider observation was available to retain.'),{statusCode:422});
  const peerOf = /^\/stock-desk\/peers\/([^/?]+)/.exec(input.endpoint)?.[1];
  const board = endpoint.pathname==='/alco/market/quotes', single=endpoint.pathname==='/alco/market/quote';
  const requested=[...new Set([...(endpoint.searchParams.get('symbols') || endpoint.searchParams.get('symbol') || '').split(',')]
    .map(row=>row.trim().toUpperCase()).filter(isSymbol))];
  const history = endpoint.pathname==='/chart' ? assessHistory(data,endpoint.searchParams) : null;
  if (history && (requested.length !== 1 || endpoint.searchParams.get('symbol')?.toUpperCase()!==requested[0] || endpoint.searchParams.has('symbols') || !history.accepted))
    throw Object.assign(Error('A complete price history for the requested window is required.'),{statusCode:422});
  if (board || single) {
    if (!requested.length || requested.length>(board?32:1)) throw Object.assign(Error('Invalid quote selection.'),{statusCode:400});
    requested.sort();
    endpoint.searchParams.set(board?'symbols':'symbol',requested.join(','));
  }
  const accepted=(symbol:string)=>{
    const row= (board ? data[symbol] : data) as Record<string,unknown>|undefined;
    return Boolean(row && (!row.symbol || row.symbol===symbol) && typeof row.c==='number' && row.c>0 && Number.isFinite(row.c));
  };
  const members=history ? requested : board || single ? requested.filter(accepted) : [...new Set([
    ...(peerOf ? [decodeURIComponent(peerOf)] : []),
    ...(peerOf && Array.isArray(data.rows) ? data.rows.map((item: any) => item?.symbol) : []),
    ...requested,
    ...(Array.isArray(data.results) ? data.results.map((item: any) => item?.symbol) : []),
    ...(Array.isArray(data) ? data.map((item: any) => item?.symbol) : []),
  ].filter(isSymbol))];
  const symbols:string[]=members.slice(0,board?32:8);
  if((board||single)&&!symbols.length) throw Object.assign(Error('No reported quote was returned for this selection.'),{statusCode:422});
  const coverage={requested,returned:symbols,missing:board||single?requested.filter(symbol=>!symbols.includes(symbol)):[],
    omittedMembers:members.length-symbols.length};
  endpoint.searchParams.sort();
  const scope=endpoint.pathname+endpoint.search;
  // Live chart windows advance even when their resolution and duration stay the same.
  // Preserve the requested bounds on the packet. An explicit historical range remains its own scope.
  const from=Number(endpoint.searchParams.get('from')), to=Number(endpoint.searchParams.get('to'));
  let headScope=scope;
  if (endpoint.pathname==='/chart' && from>0 && to>from && Math.abs(to-capturedAt/1000)<86400) {
    const params=new URLSearchParams(endpoint.searchParams);
    params.delete('from');params.delete('to');params.set('windowSeconds',String(to-from));
    headScope=endpoint.pathname+'?'+params;
  }
  const payload = semantic(input.data);
  const packetKey="alco_source_"+digest(marketPacketIdentity(endpoint,data,payload,history,requested[0]));
  return { input, body, bytes, data, endpoint, symbols, requested, history, coverage, from, to, scope, headScope, payload, packetKey };
}

function marketReference(sourceId: string, body: string) {
  return { schema: MARKET_READ_REFERENCE, sourceId, namespace: LARGE_MARKET_PACKET,
    bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') };
}

function receiptConflict(): never {
  throw Object.assign(Error('The retained market request does not match its original response.'), { statusCode: 409 });
}

/** The first receipt owns its capture time. Re-derive the scoped identity from
 * that receipt, never from the later data that happened to request the ID. */
function verifyReceipt(packet: AlcoMarketPacket, id: string, multipart: boolean, allowLegacy: boolean) {
  if (packet.id !== id || packet.kind !== PROVIDER_PACKET_KIND || !Number.isFinite(Date.parse(packet.createdAt))) receiptConflict();
  let read: ReturnType<typeof prepareRead>;
  try {
    read = prepareRead({ endpoint: packet.provenance?.endpoint, data: packet.payload }, Date.parse(packet.createdAt));
  } catch {
    receiptConflict();
  }
  const { scope, headScope, payload, packetKey, body } = read;
  const stored = multipart ? marketReference('market-source:' + id, body) : packet.payload;
  if (packet.provenance.headScope === headScope && providerContentMatches(packet, stored, false)) {
    if (packetKey === id) return;
    // Early scoped daily charts preceded the separate closing-session receipt.
    if (allowLegacy && read.history && id === 'alco_source_' + digest({ schema: 2, scope, payload })) return;
  }
  if (allowLegacy && packet.provenance.headScope === undefined && providerContentMatches(packet, stored, true)) {
    // Before scoped IDs the request only named the route and first eight
    // symbols. Preserve that original for reading, never reuse it for a new window.
    const endpoint = new URL(String(packet.provenance.endpoint), 'http://localhost');
    const peer = /^\/stock-desk\/peers\/([^/?]+)/.exec(endpoint.pathname)?.[1];
    const rows = (value: unknown) => Array.isArray(value) ? value.map(item => item?.symbol) : [];
    const symbols = [...new Set([
      ...(peer ? [peer, ...rows(read.data.rows)] : []),
      ...(endpoint.searchParams.get('symbols') || endpoint.searchParams.get('symbol') || '').split(','),
      ...rows(read.data.results), ...rows(read.data),
    ])].filter(isSymbol).slice(0, 8);
    if (id === 'alco_source_' + digest({ endpoint: endpoint.pathname, symbols, payload })) return;
  }
  receiptConflict();
}

function saveRead(value:unknown, market:import('./store').AlcoMarketStore, memory:IntelRuntimeStore) {
  const { input, body, bytes, data, endpoint, symbols, requested, history, coverage, from, to, headScope, payload, packetKey } = prepareRead(value);
  // Over the inline bound (18 Dec 2026; such reads were refused before): Memory keeps the complete packet as a multipart
  // original under the record's source, the source text is the readable view, and the market packet holds a reference,
  // not a second copy. The complete copy is kept while canonical payloads stay under 60% of their 256 MiB bound, as
  // research's optional copies are (parts are stored as JSON strings, so up to half again larger); over that, the record
  // keeps its readable view and says what was left out.
  const sourceId='market-source:'+packetKey;
  const original=memory.marketSource(sourceId);
  const large=original ? original.metadata.payloadNamespace!=='market-packet' : bytes>MARKET_READ_INLINE_BYTES;
  const alreadyComplete=large && original && largeMarketPacketKept(memory,sourceId);
  const largeKept=large && (alreadyComplete || (!original && memory.memoryPayloadBytes()+bytes*1.5<=LARGE_MARKET_READ_SHARE*256*1024*1024));
  let packet: AlcoMarketPacket;
  try {
    packet = market.getPacket(packetKey);
    if (large) {
      const reference = marketReference(sourceId, body);
      // A semantically identical repeat may have a newer retrieval timestamp.
      // Only the first complete original can account for the older bytes.
      if (digest(packet.payload) !== digest(reference)) {
        if (!alreadyComplete) receiptConflict();
        const kept = memory.readLargeMemoryPayload(sourceId, LARGE_MARKET_PACKET) as AlcoMarketPacket;
        if (!kept || digest(packet.payload) !== digest(marketReference(sourceId, JSON.stringify(kept.payload)))) receiptConflict();
        verifyReceipt({ ...packet, payload: kept.payload }, packetKey, true, false);
      } else verifyReceipt({ ...packet, payload: input.data }, packetKey, true, false);
    } else verifyReceipt(packet, packetKey, false, false);
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 404) throw error;
    packet = market.createProviderPacket({
      id: packetKey,
      payload: large ? marketReference(sourceId, body) : input.data,
      provenance: {
        endpoint: input.endpoint, headScope,
        basis: "application_provider_response",
        quality:
          "As labeled by the original provider payload; not independently verified",
        units:
          "Units remain as supplied by each endpoint: quote change and Screener yield/ownership are percentage points; raw Analysis holdings/short-float fields are ratios. Never infer units from magnitude. Preserve source currency, timestamps and caveats.",
      },
    }).packet;
  }
  if (packet.id !== packetKey || packet.kind !== PROVIDER_PACKET_KIND) receiptConflict();
  const view = marketEvidenceView(endpoint.pathname, symbols, payload);
  const originalBytes=large ? Number((packet.payload as {bytes?:number})?.bytes)||bytes : bytes;
  const size = `${(originalBytes / 1024 / 1024).toFixed(1)} MiB`;
  const context = {
    title:view.title.length<=120 ? view.title : view.kind+' · '+symbols.length+' instruments',
    view: input.endpoint.includes("screener")
      ? "screener"
      : input.endpoint.includes("flow")
        ? "terminal"
        : "asset",
    symbols:symbols.slice(0,8),
    snapshot: {
      coverage,
      marketPacketId: packet.id,
      marketView: view,
      receivedAt: packet.createdAt,
      endpoint: endpoint.pathname,
      // Explicit source scope for a selected chart, kept deterministic for replay. Legacy sources retain their old shape.
      ...(history && from>0 && to>from && ["D","5"].includes(endpoint.searchParams.get("resolution")||"")
        && (!original || (original.metadata.payload as any)?.chartWindow) ? {
        chartWindow:{symbol:requested[0],resolution:endpoint.searchParams.get("resolution"),from,to},
        chartProvider:{source:typeof data.source==="string"?data.source.slice(0,160):"",
          currency:typeof data.currency==="string"?data.currency.slice(0,24):"",
          adjustment:typeof data.adjustment==="string"?data.adjustment.slice(0,160):"",
          exchange:typeof data.exchange==="string"?data.exchange.slice(0,80):"",
          zone:typeof data.exchangeTimezone==="string"?data.exchangeTimezone.slice(0,80):""},
      } : {}),
      basis: "retained_provider_response",
      semanticBytes: Buffer.byteLength(JSON.stringify(payload)),
      note: !large
        ? "Complete provider data is retained in this record's canonical source history. The market packet is a compatibility accessor. Units, source timestamps and missing fields remain as supplied."
        : largeKept
          ? `The complete provider response (${size}) is retained in this record's canonical source as a multipart original. The source text is its readable view. Units, source timestamps and missing fields remain as supplied.`
          : `Left out: the complete provider response (${size}). Unified Memory's original storage was near its bound, so this record keeps the readable view only. Units, source timestamps and missing fields remain as supplied.`,
    },
  };
  // The record repeats the payload only while the two together stay within the context bound; the source keeps all of it
  // either way. Measured together: a long readable view beside a mid-size payload used to pass the bound and was refused.
  const roomForData = Buffer.byteLength(JSON.stringify(context)) + Buffer.byteLength(JSON.stringify(payload)) < 23_000;
  const times=snapshotQuotes({data:payload},symbols).flatMap(q=>q.at && q.at<=Date.now()? [q.at]:[]);
  const lastBar=history?.rows.at(-1)?.time;
  if(Number.isSafeInteger(lastBar)&&lastBar>0&&lastBar*1000<=Date.now()) times.push(lastBar*1000);
  const retained=saveWorkspace(
    roomForData ? { ...context, snapshot: { ...context.snapshot, data: payload } } : context,
    memory,
    { ...(/screener|strategy-experiment/.test(endpoint.pathname)?{}:{stableIdentity:digest({scope:packet.provenance?.headScope || headScope})}), observedAt:Math.max(0,...times), memberSymbols:symbols,
      retainedSource:{id:sourceId,text:large?`${view.title}\n${context.snapshot.note}\n\n${JSON.stringify(view,null,2)}`:JSON.stringify(packet.payload)},
      payloadNamespace:large?(largeKept?LARGE_MARKET_PACKET:undefined):'market-packet' },
  );
  if(!large)memory.retainStructuredMemoryPayload(retained.sourceId,'market-packet',packet);
  else if(largeKept && !alreadyComplete) {
    const reference=packet.payload as {sha256?:string};
    if (reference.sha256!==createHash('sha256').update(body).digest('hex')) throw Error('The original response was not saved. Retry the original capture.');
    memory.retainLargeMemoryPayload(retained.sourceId,LARGE_MARKET_PACKET,{...packet,payload:input.data});
  }
  const receipt={...retained,coverage,complete:!large || Boolean(largeKept)};
  if(endpoint.pathname==='/profile'&&symbols.length===1&&data.instrumentType==='EQUITY'&&typeof data.name==='string'&&data.name.trim()&&data.name!==symbols[0]){
    const symbol=symbols[0],label=data.name.trim().slice(0,220),instrument=retained.instruments.find(item=>item.symbol===symbol)!;
    const issuer=memory.commitWorldMemoryPromotionBatch({producerId:'stock-workspace-project',originSourceId:retained.sourceId,idempotencyKey:'market-issuer:'+digest({symbol,payload}),objects:[{clientRef:'issuer',object:{canonicalKey:'market-issuer:stock-desk:'+symbol,kind:'entity',subtype:'organization',displayLabel:label,description:'The retained equity profile associates '+label+' with '+symbol+'. Provider-reported issuer context; not an independently verified legal-entity identity.',identifiers:{providerIssuerSymbol:'stock-desk:'+symbol},epistemicClass:'application_snapshot',sensitivity:'internal',metadata:{sourceApp:'stock-desk',profileProvider:'yahoo-finance',profileSourceId:retained.sourceId,profileWebsite:typeof data.weburl==='string'?data.weburl:'',instrumentIds:[instrument.objectId],symbol,identityBasis:'provider_equity_profile',identityReviewRequired:true}}}],relations:[{clientRef:'issuer-for:'+symbol,sourceRef:instrument.objectId,targetRef:'issuer',relation:{relationType:'issued_by',description:'The retained equity profile names this organization for '+symbol+'.',evidence:[{text:JSON.stringify({ticker:symbol,name:label,instrumentType:data.instrumentType,website:data.weburl||''})}],metadata:{basis:'provider_profile_assertion',sourceApp:'stock-desk',confidenceOrigin:'unassessed'}}}]},{clientSubmission:false});
    return {...receipt,graphRevision:memory.getWorldMemoryGraphRevision(),issuer:{objectId:issuer.objects[0].object.id,instrumentId:instrument.objectId}};
  }
  return receipt;
}


/** Compatibility endpoint reads the canonical lossless payload first. Old
 * packets migrate once without a provider/model call or a new graph node. */
export function readCanonicalMarketPacket(packetId:string,market:import('./store').AlcoMarketStore,memory:IntelRuntimeStore=getIntelRuntimeStore()){
 if(!/^[-a-zA-Z0-9_:]{1,180}$/.test(packetId))throw Object.assign(Error('Invalid packet ID.'),{statusCode:400});
 const sourceId='market-source:'+packetId;
 const source=memory.marketSource(sourceId);
 const inline = memory.readStructuredMemoryPayload(sourceId, 'market-packet');
 const retained = (inline || memory.readLargeMemoryPayload(sourceId, LARGE_MARKET_PACKET)) as AlcoMarketPacket | null;
 if(retained) {
   if (retained.id !== packetId) receiptConflict();
   if (claimsProviderReceipt(retained)) verifyReceipt(retained, packetId, !inline, true);
   return retained;
 }
 if(source?.metadata.snapshotHash)throw Object.assign(Error('The complete response was not kept in Unified Memory.'),{statusCode:404});
 const packet = market.getPacket(packetId);
 // Ordinary application packets stay in the market store. Reading one is
 // never authority to promote it to retained provider evidence.
 if (!claimsProviderReceipt(packet)) return packet;
 if((packet.payload as {schema?:unknown}|null)?.schema===MARKET_READ_REFERENCE)throw Object.assign(Error('The complete response of this large read was not kept in Unified Memory; its record keeps the readable view.'),{statusCode:404});
 const body = JSON.stringify(packet.payload);
 if(Buffer.byteLength(body)>MARKET_READ_INLINE_BYTES)throw Object.assign(Error('Legacy packet needs a bounded source-file migration.'),{statusCode:413});
 verifyReceipt(packet, packetId, false, true);
 return memory.inWorldMemoryTransaction(() => {
   if (!source) memory.ingestWorldMemoryEnvelopeV2({
     schemaVersion: 2, producerId: 'stock-workspace-intake', originClass: 'app_snapshot',
     idempotencyKey: 'market-packet-migrate:' + digest(packet.id),
     packet: {
       id: sourceId, title: 'Retained market source · ' + packet.kind, sourceApp: 'stock-desk',
       sourceKind: 'market_context', scopeKey: 'stock-desk', text: body, sensitivity: 'internal',
       metadata: { marketPacketId: packet.id, basis: 'retained_provider_response', compatibilityMigration: true },
       policy: { retention: 'indefinite', exportPolicy: 'restricted', modelProcessing: 'allowed', piiClassification: 'none' },
     },
   }, { clientSubmission: false });
   if (!memory.marketSource(sourceId)) throw Error('Unavailable market source.');
   memory.retainStructuredMemoryPayload(sourceId, 'market-packet', packet);
   return packet;
 });
}

/** Repairs how older Stock Desk records read, from the data they already hold: snapshot
 * descriptions become the readable summary (the provider JSON stays in the source),
 * and instruments gain the provider-reported name and an explicit unresolved listing.
 * Bounded per call; nothing is guessed. */
/** Repairs older Stock Desk records; once a run finds nothing, it is skipped until new records arrive, across
 * restarts (each run read the market records' metadata, about 2.2 s, on every Unified Files open; 22 Nov). */
type RepairMarkers = { maintenanceMarker?(key: string): string | undefined; setMaintenanceMarker?(key: string, value: string): void; objectsHighWatermark?(): number };
export function repairMarketRecordPresentation(memory: Pick<IntelRuntimeStore, 'listMarketPresentationRepairs' | 'revisePresentation' | 'listMarketSnapshotPayloads'> = getIntelRuntimeStore(), limit = 60) {
  const markers = memory as RepairMarkers, watermark = markers.objectsHighWatermark?.();
  if (watermark !== undefined && markers.maintenanceMarker?.('marketRepairThrough') === String(watermark)) return { snapshots: 0, instruments: 0, more: false };
  const rows = memory.listMarketPresentationRepairs(limit);
  const names = new Map<string, { name: string; source: string }>();
  // Newest provider-reported name wins; names come from any retained snapshot, not only this batch.
  if (rows.some((row) => row.subtype === 'market_instrument'))
    for (const payload of memory.listMarketSnapshotPayloads(200)) for (const quote of snapshotQuotes(payload.snapshot, payload.symbols)) if (quote.name && !names.has(quote.symbol)) names.set(quote.symbol, { name: quote.name, source: quote.source || 'the quote provider' });
  let snapshots = 0, instruments = 0;
  for (const row of rows.filter((item) => item.subtype === 'market_workspace_snapshot')) {
    const metadata = JSON.parse(row.metadata_json || '{}') as Record<string, any>;
    const symbols = Array.isArray(metadata.symbols) ? metadata.symbols.filter((item: unknown): item is string => typeof item === 'string') : [];
    for (const quote of snapshotQuotes(metadata.marketSnapshot, symbols)) if (quote.name && !names.has(quote.symbol)) names.set(quote.symbol, { name: quote.name, source: quote.source || 'the quote provider' });
    const summary = `${marketSnapshotLead(metadata.marketSnapshot, symbols)}\n\nStock Desk / ${metadata.view || 'workspace'}\n${row.display_label}\nResearch assets: ${symbols.join(', ') || 'none'}\nBasis: retained application snapshot, not independently verified market evidence. Quotes keep their provider quality and observation time. Listing, exchange and currency are as supplied by the provider; missing values remain unknown.`;
    if (memory.revisePresentation(row.id, { description: summary })) snapshots++;
  }
  for (const row of rows.filter((item) => item.subtype === 'market_instrument')) {
    const metadata = JSON.parse(row.metadata_json || '{}') as Record<string, any>;
    const symbol = String(metadata.symbol || row.display_label);
    const named = names.get(symbol);
    const description = named ? `${symbol} — ${named.name} (name as reported by ${named.source}). Research symbol; listing, exchange and currency are not verified. Linked observations keep provider identity, dates, units and quality.`
      : `Market instrument ${symbol}. Research symbol; no provider name is retained yet, and listing, exchange and currency are not verified.`;
    if (memory.revisePresentation(row.id, { description, metadata: { listing: 'unresolved', ...(named ? { providerReportedName: named.name, providerNameSource: named.source } : {}) } })) instruments++;
  }
  if (!snapshots && !instruments && rows.length < limit && watermark !== undefined) markers.setMaintenanceMarker?.('marketRepairThrough', String(watermark));
  return { snapshots, instruments, more: rows.length >= limit };
}
