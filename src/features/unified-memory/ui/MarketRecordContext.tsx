import './marketRecordContext.css';
import { useState, useEffect, useRef } from "react";
import { marketEvidenceView } from "../../stock-desk/shared/marketEvidenceView";
import { ArrowUpRight, ChartNoAxesCombined } from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
const capturedTime=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'UTC'});
function reportedTime(value:unknown) {
  const at=typeof value==='number' && value<1e12 ? value*1000 : value;
  return typeof at==='number'&&Number.isFinite(at)&&at>0&&at<=8.64e15 ? capturedTime.format(at)+' UTC' : 'Time unavailable';
}
const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
export default function MarketRecordContext({metadata}:{metadata:Record<string,unknown>}) {
  const snapshot=record(metadata.marketSnapshot);
  const key=JSON.stringify([metadata.canonicalObjectId, metadata.marketHeadSourceId,metadata.marketHeadRevision,
    snapshot.marketPacketId||metadata.marketPacketId]);
  return <MarketEdition key={key} metadata={metadata}/>;
}

function MarketEdition({
  metadata,
}: {
  metadata: Record<string, unknown>;
}) {
  const [loaded, setLoaded] = useState<Record<string, any> | null>(null),
    [loadError, setLoadError] = useState(""),
    [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    setLoaded(null);
    setLoadError("");
    return () => controller.current?.abort();
  }, [metadata.canonicalObjectId]);
  const openWindow = useAppStore((state) => state.openWindow);
  if (metadata.sourceApp !== "stock-desk") return null;
  const snapshot = record(metadata.marketSnapshot),
    symbols = (
      Array.isArray(metadata.symbols) ? metadata.symbols : [metadata.symbol]
    )
      .filter(
        (value): value is string =>
          typeof value === "string" && /^[A-Z0-9.\-^=]{1,24}$/.test(value),
      )
      .slice(0, 32);
  const view = record(loaded || metadata.marketView || snapshot.marketView);
  const readRetained = async () => {
    controller.current?.abort();
    const owner = new AbortController();
    controller.current = owner;
    setLoading(true);
    setLoadError("");
    try {
      const packetId = metadata.marketPacketId || snapshot.marketPacketId;
      if (typeof packetId !== "string")
        throw Error(
          "This older workspace has no immutable packet reference. Reopen its Stock Desk source to capture observations.",
        );
      const response = await fetch(
        "/api/alco/market/packets/" + encodeURIComponent(packetId),
        { signal: AbortSignal.any([owner.signal, AbortSignal.timeout(10000)]) },
      );
      if (!response.ok) throw Error("Retained source packet unavailable.");
      const data = await response.json();
      if (!owner.signal.aborted)
        setLoaded(
          marketEvidenceView(
            String(metadata.marketEndpoint || snapshot.endpoint || ""),
            symbols,
            data.packet.payload,32,
          ),
        );
    } catch (e) {
      if (!owner.signal.aborted)
        setLoadError(e instanceof Error ? e.message : "Retained read failed.");
    } finally {
      if (controller.current === owner) setLoading(false);
    }
  };
  const missing=Array.isArray(snapshot.coverage?.missing)?snapshot.coverage.missing.filter((v:unknown)=>typeof v==='string').slice(0,32):[];
  const [quotePage,setQuotePage]=useState(0);
  const quotes=Array.isArray(view.quotes)?view.quotes.slice(0,32):[];
  const prices=Array.isArray(view.history)?view.history.map((point:any)=>point.close):[];
  const minPrice=prices.length?Math.min(...prices):0,priceSpan=prices.length?Math.max(...prices)-minPrice||1:1;
  const criteria = Object.entries(
    record(snapshot.completedFilters || snapshot.filters),
  )
    .filter(
      ([key, value]) =>
        !["limit", "sortDir", "sortBy"].includes(key) &&
        value &&
        value !== "any" &&
        value !== "broad",
    )
    .slice(0, 12);
  const toAsset=(symbol:string)=>openWindow('alco','Stock Desk · '+symbol,
    {investigationContext:{kind:'market',symbol,title:symbol}},{width:1200,height:800});
  const moveScale=Math.max(0,...quotes.map((row:any)=>Number.isFinite(row.changePercent)?Math.abs(row.changePercent):0));
  const quoteCount=view.quoteCount??quotes.length;
  // A kept view with nothing to show would leave only the disclaimers and the record's title again.
  if (!loaded && Object.keys(view).length && !symbols.length && !criteria.length && !view.quotes?.length && !(view.history?.length > 1) && !view.sourceRows?.length) return null;
  return (
    <section
      className="neural-market-context"
      aria-label="Retained market context"
    >
      <h3>
        <ChartNoAxesCombined size={16}/>
        {quotes.length ? 'Quote history' : view.kind || 'Market research'}
        {!!quotes.length && <small>{quoteCount} {quoteCount===1?'instrument':'instruments'}</small>}
      </h3>
      {missing.length>0 && <p>No quote returned for {missing.join(', ')}</p>}
      {snapshot.coverage?.omittedMembers>0 && <p>{snapshot.coverage.omittedMembers} additional symbols in the saved response</p>}
      {!quotes.length && <div>
        {symbols.map(symbol=><button key={symbol} onClick={()=>toAsset(symbol)}>{symbol}<ArrowUpRight size={12}/></button>)}
      </div>}
      {!!quotes.length && (
        <div role="table" aria-label="Retained quotes" className="market-edition-quotes">
          <div role="row" className="me-columns">
            {['Instrument','Price','Change','Source and time'].map(text=><span role="columnheader" key={text}>{text}</span>)}
          </div>
          {quotes.slice(quotePage*8,quotePage*8+8).map((quote:any)=>{
            const pct=quote.changePercent, direction=!Number.isFinite(pct)||pct===0?'flat':pct>0?'up':'down';
            return <div key={quote.symbol} role="row">
              <span role="rowheader"><button onClick={()=>toAsset(quote.symbol)}>{quote.symbol}<ArrowUpRight size={12}/></button></span>
              <span role="cell" className="me-price">{Number.isFinite(quote.price) ? quote.price.toLocaleString(undefined,{maximumSignificantDigits:10}) : 'Unavailable'} {quote.currency || ''}</span>
              <span role="cell" className="me-change" data-direction={direction}>
                {Number.isFinite(pct)?(pct>0?'+':'')+pct.toLocaleString(undefined,{maximumFractionDigits:4,minimumFractionDigits:2})+'%':'Unknown'}
                {Number.isFinite(pct)&&moveScale>0&&<i aria-hidden="true"><b style={{width:Math.abs(pct)*50/moveScale+'%'}}/></i>}
              </span>
              <span role="cell" className="me-origin">
                <span>{quote.provider || 'Provider unknown'} · {quote.stale?'stale':quote.delayed?'delayed':quote.quality || 'Quality unknown'}</span>
                <small>{reportedTime(quote.observedAt)}</small>
              </span>
            </div>;
          })}
        </div>
      )}
      {quotes.length>8 && <div aria-label="Quote pages">
        <button disabled={quotePage===0} onClick={()=>setQuotePage(p=>p-1)}>Previous</button>
        <span>{1+8*quotePage}–{Math.min(quotePage*8+8,quotes.length)} of {quotes.length}</span>
        <button disabled={(quotePage+1)*8>=quotes.length} onClick={()=>setQuotePage(p=>p+1)}>Next</button>
      </div>}
      {Array.isArray(view.history) && view.history.length > 1 && (
        <figure className="neural-market-history">
          <svg
            viewBox="0 0 320 80"
            role="img"
            aria-label="Retained price history"
          >
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              points={view.history
                .map((point: any, i: number) => {
                  return `${(i * 320) / (prices.length - 1)},${75 - ((point.close - minPrice) * 70) / priceSpan}`;
                })
                .join(" ")}
            />
          </svg>
          <figcaption>
            {view.observationCount} source bars · {view.historySampling}.{" "}
            {new Date(view.history[0].time * 1000).toLocaleDateString()} –{" "}
            {new Date(view.history.at(-1).time * 1000).toLocaleDateString()}
          </figcaption>
        </figure>
      )}
      {view.sourceRows?.length > 0 && (
        <details>
          <summary>
            Retained observation rows ({view.sourceRows.length})
          </summary>
          <pre>{JSON.stringify(view.sourceRows, null, 2)}</pre>
        </details>
      )}
      {(!Object.keys(view).length || view.quoteCount>quotes.length) && (
        <button disabled={loading} onClick={() => void readRetained()}>
          {loading ? "Reading retained observations…" : view.quoteCount>quotes.length ? "Read all "+view.quoteCount+" quotes" : "Read retained observations"}
        </button>
      )}
      {loadError && <p role="alert">{loadError}</p>}
      {criteria.length > 0 && (
        <dl>
          {criteria.map(([key, value]) => (
            <div key={key}>
              <dt>{key.replace(/([a-z])([A-Z])/g, "$1 $2")}</dt>
              <dd>{String(value).replace(/([a-z])([A-Z])/g, "$1 $2")}</dd>
            </div>
          ))}
        </dl>
      )}
      <small>
        Saved observation · Provider times in UTC
      </small>
    </section>
  );
}
