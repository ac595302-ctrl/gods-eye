import { noJson } from "../../../../shared/noJson";
import {forecastDisplay} from '../../shared/earningsForecast';
import { ipoStage, offerPrice } from "../lib/marketNumbers";
import { retainMarketRead } from "../lib/retainMarketReads";
import "./marketContext.css";
import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Radio, RefreshCw } from "lucide-react";
type Item = {
  symbol: string;
  name: string;
  date: string;
  isoDate?: string;
  epsEst?: string; epsForecast?: number; epsCurrency?: string; forecastConflict?:boolean;
  noOfEsts?: string;
  fiscalQuarterEnding?: string;
  time?: string;
  priceRange?: string;
  status?: string;
  exchange?: string;
  source?: string;
  retrievedAt?: string;
  isFallback?: boolean;
  dateBasis?: string;
  estimated?: boolean;
};
type WatchedReply = { rows: Array<{ symbol: string; name: string; isoDate: string; endIsoDate?: string; estimated: boolean; epsForecast?: number; epsCurrency?:string; source: string; retrievedAt: string }>; noDate: string[]; unavailable: string[] };
const WATCHED_LIMIT = 24;
const day = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** A watched company's date as the provider gives it: one day, or a range while the date is not set. */
const watchedDate = (row: WatchedReply["rows"][number]) => row.endIsoDate ? `${day(row.isoDate)} to ${day(row.endIsoDate)}` : day(row.isoDate);
const PAGE_SIZE = 6;
/** Provider schedules are estimates. A successful HTTP read is never a confirmed event. */
export function Calendars({
  onSelectAsset,
  onOpenCall,
  watchlist = [],
}: {
  onSelectAsset(symbol: string): void;
  /** The operator's watched symbols: the Watchlist view shows each one's own next earnings date (F-331). */
  watchlist?: string[];
  /** Opens the earnings call room for a scheduled call (24 Nov 2026). */
  onOpenCall?(symbol: string, isoDate: string): void;
}) {
  const [tab, setTab] = useState<"earnings" | "watched" | "ipo">("earnings"),
    [gaps, setGaps] = useState<{ noDate: string[]; unavailable: string[] }>({ noDate: [], unavailable: [] }),
    [rows, setRows] = useState<Item[]>([]),
    [page, setPage] = useState(0),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const owner = useRef<AbortController | null>(null);
  const load = async (refresh = false) => {
    owner.current?.abort();
    const controller = new AbortController();
    owner.current = controller;
    setLoading(true);
    setError("");
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      if (tab === "watched") {
        const query = new URLSearchParams({ symbols: watchlist.slice(0, WATCHED_LIMIT).join(",") });
        if (refresh) query.set("refresh", "1");
        const response = await fetch(`/api/calendar/earnings/watched?${query}`, { signal: controller.signal });
        const value = (await response.json().catch(noJson)) as Partial<WatchedReply> & { error?: string };
        if (!response.ok || !Array.isArray(value.rows)) throw Error(value.error || "The earnings provider is unavailable. Retry to check the dates.");
        if (controller.signal.aborted) return;
        // The read is kept in Unified Memory as it came, by the market-read owner; no further provider call.
        retainMarketRead(`/calendar/earnings/watched?symbols=${query.get("symbols")}`, value);
        setRows(value.rows.map((row) => ({ symbol: row.symbol, name: row.name, date: watchedDate(row), isoDate: row.endIsoDate ? undefined : row.isoDate, epsForecast:row.epsForecast, epsCurrency:row.epsCurrency, epsEst: row.epsForecast === undefined ? undefined : String(row.epsForecast), source: row.source, retrievedAt: row.retrievedAt, estimated: row.estimated })));
        setGaps({ noDate: value.noDate || [], unavailable: value.unavailable || [] });
        return;
      }
      let response = await fetch(
        `/api/calendar/${tab}${refresh ? "?refresh=1" : ""}`,
        { signal: controller.signal },
      );
      // A kept schedule shows at once while the providers are read again; that read replaces it.
      if (response.ok && response.headers.get("X-GodsEye-Calendar-Status") === "refreshing") {
        const kept = await response.json();
        if (controller.signal.aborted) return;
        if (Array.isArray(kept)) setRows(kept.filter((item: Item) => item.isoDate));
        response = await fetch(`/api/calendar/${tab}?wait=1`, { signal: controller.signal });
      }
      if (!response.ok) throw Error("Calendar provider unavailable.");
      const data = await response.json();
      if (!Array.isArray(data))
        throw Error("Calendar response was not a schedule.");
      if (!controller.signal.aborted) retainMarketRead(`/calendar/${tab}`, data);
      if (
        response.headers.get("X-GodsEye-Calendar-Status") ===
          "cached-on-outage" &&
        !controller.signal.aborted
      )
        setError(
          "Providers are unavailable. Showing the previously retrieved schedule; check its retrieval time.",
        );
      if (!controller.signal.aborted)
        setRows(
          data.filter(
            (item: Item) =>
              !item.isFallback && (item.symbol || item.name) && item.date,
          ),
        );
    } catch (e) {
      if (owner.current === controller)
        setError(
          controller.signal.aborted
            ? "Calendar request stopped or timed out. Retry to check the provider."
            : e instanceof Error
              ? e.message
              : "Calendar unavailable.",
        );
    } finally {
      clearTimeout(timer);
      if (owner.current === controller) {
        setLoading(false);
        owner.current = null;
      }
    }
  };
  const watchKey = watchlist.slice(0, WATCHED_LIMIT).join(",");
  useEffect(() => {
    if (tab === "watched" && !watchKey) { setTab("earnings"); return; }
    setRows([]);
    setGaps({ noDate: [], unavailable: [] });
    setPage(0);
    void load();
    return () => owner.current?.abort();
  }, [tab, tab === "watched" ? watchKey : ""]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  useEffect(() => setPage((current) => Math.min(current, pages - 1)), [pages]);
  return (
    <section className="stock-calendar" aria-label="Market calendar">
      <div className="stock-panel-toolbar">
        <div className="stock-segmented" aria-label="Calendar type">
          {(["earnings", "watched", "ipo"] as const).filter((value) => value !== "watched" || watchKey).map((value) => (
            <button
              key={value}
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
            >
              {value === "earnings" ? "Earnings" : value === "watched" ? "Watchlist" : "IPOs"}
            </button>
          ))}
        </div>
        <small>{tab === "watched" ? `${rows.length} of ${Math.min(watchlist.length, WATCHED_LIMIT)} watched with a date` : `${rows.length} provider records`}</small>
        <button
          className="stock-action"
          disabled={loading}
          onClick={() => void load(true)}
          aria-label="Refresh calendar"
        >
          <RefreshCw size={14} />
          {loading ? "Checking…" : "Refresh"}
        </button>
      </div>
      <p className="stock-panel-note">
        {tab === "earnings"
          ? "Next seven calendar days from Nasdaq, plus available Yahoo dates · up to 120 records. Consensus EPS forecast, not reported earnings. Dates and report times can change."
          : tab === "watched"
          ? `Each watched company's next date from its provider calendar${watchlist.length > WATCHED_LIMIT ? `, for the first ${WATCHED_LIMIT} on your list` : ""}. A date range means the company has not set the day. Consensus EPS forecast, not reported earnings.`
          : "US offerings, prices in dollars. A date is the filing, expected pricing, pricing or withdrawal it is labelled with; expected dates are estimates."}
      </p>
      {error && (
        <p role="alert" className="stock-panel-note">
          {error}
        </p>
      )}
      {tab === "watched" && (gaps.noDate.length > 0 || gaps.unavailable.length > 0) && (
        <p className="stock-panel-note">
          {gaps.noDate.length > 0 && `No upcoming date from the provider: ${gaps.noDate.join(", ")}.`}
          {gaps.noDate.length > 0 && gaps.unavailable.length > 0 && " "}
          {gaps.unavailable.length > 0 && `Could not be read; retry to check: ${gaps.unavailable.join(", ")}.`}
        </p>
      )}
      <div className="stock-calendar-rows">
        {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((item, i) => (
          <div className="stock-calendar-line" key={`${item.symbol}:${item.date}:${i}`}>
          <button
            type="button"
            className="stock-calendar-row"
            disabled={!item.symbol || item.symbol === "TBD"}
            onClick={() => item.symbol && onSelectAsset(item.symbol)}
          >
            <time>{item.date || "Date not supplied"}</time>
            <span>
              <strong>
                {item.symbol && item.symbol !== "TBD"
                  ? item.symbol
                  : "Ticker not supplied"}
              </strong>
              <span>{item.name}</span>
              <small>
                {item.source || "Provider not recorded"}
                {item.fiscalQuarterEnding && item.fiscalQuarterEnding !== 'TBD'
                  ? ` · quarter ending ${item.fiscalQuarterEnding.replace('/', ' ')}`
                  : ""}
                {item.exchange ? ` · ${item.exchange}` : ""}
              </small>
            </span>
            <span className="stock-calendar-values">
              {tab === "watched" ? (
                <>
                  <strong>EPS forecast {forecastDisplay(item)}</strong>
                  <small>{item.estimated ? "Estimated date" : "Provider date"} · can change</small>
                </>
              ) : tab === "earnings" ? (
                <>
                  <strong>EPS forecast {forecastDisplay(item)}</strong>
                  <small>
                    {item.noOfEsts && /^\d+$/.test(item.noOfEsts)
                      ? `${item.noOfEsts} estimates`
                      : "Estimate count unavailable"}{" "}
                    · {item.time || "Time not supplied"}
                  </small>
                </>
              ) : (
                <>
                  <strong>{item.priceRange ? offerPrice(item.priceRange) : "Price not supplied"}</strong>
                  <small>
                    {ipoStage(item.status, item.dateBasis)}
                  </small>
                </>
              )}
            </span>
            <ChevronRight size={14} />
          </button>
          {tab !== "ipo" && onOpenCall && item.symbol && item.symbol !== "TBD" && item.isoDate && (
            <button type="button" className="stock-calendar-call" onClick={() => onOpenCall(item.symbol, item.isoDate!)} aria-label={`Open the call room for ${item.symbol}`} title="Call room: results as filed, the call transcribed, beat or miss">
              <Radio size={14} aria-hidden="true" />Call
            </button>
          )}
          </div>
        ))}
      </div>
      {!rows.length && !loading && tab !== "watched" && (
        <p className="stock-empty">
          No provider schedule returned. Check the source calendar or retry; no
          dates have been generated.
        </p>
      )}
      <footer className="stock-panel-toolbar">
        {tab !== "watched" && (
          <a
            href={
              tab === "earnings"
                ? "https://www.nasdaq.com/market-activity/earnings"
                : "https://www.nasdaq.com/market-activity/ipos"
            }
            target="_blank"
            rel="noreferrer"
          >
            Source calendar ↗
          </a>
        )}
        <small>
          {rows[0]?.retrievedAt
            ? `Retrieved ${new Date(rows[0].retrievedAt).toLocaleString()}`
            : "Provider coverage only"}
        </small>
        <button
          className="stock-action"
          aria-label="Previous calendar page"
          disabled={page === 0}
          onClick={() => setPage((v) => v - 1)}
        >
          <ChevronLeft size={14} />
        </button>
        <small>
          {page + 1} / {pages}
        </small>
        <button
          className="stock-action"
          aria-label="Next calendar page"
          disabled={page + 1 >= pages}
          onClick={() => setPage((v) => v + 1)}
        >
          <ChevronRight size={14} />
        </button>
      </footer>
    </section>
  );
}
