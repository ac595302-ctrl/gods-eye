import React, { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  ownStockDeskRetention,
  retainMarketRead,
} from "../lib/retainMarketReads";
import "./marketContext.css";
const cell = (value: unknown) =>
  typeof value === "string" || typeof value === "number"
    ? String(value)
    : "Not supplied";
/** One shared source view in Stock Desk and Social Feed. No synthetic return scores. */
export default function QuiverSignals({ symbol }: { symbol?: string }) {
  // A changed instrument owns a fresh selection, including pending reads.
  return <QuiverSelection key={symbol || "all-instruments"} symbol={symbol} />;
}
function QuiverSelection({ symbol }: { symbol?: string }) {
  const [dataset, setDataset] = useState("congresstrading"),
    [data, setData] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const owner = useRef<AbortController | null>(null);
  const [setup, setSetup] = useState<"unknown" | "configured" | "config-missing">("unknown");
  // A local check of whether a key is set (no provider call), so a missing key is said at once, not after Load.
  useEffect(() => {
    const probe = new AbortController();
    fetch(`/api/alt/quiver?probe=1&dataset=${dataset}`, { signal: probe.signal, credentials: "same-origin" })
      .then((response) => response.json()).then((result) => { if (!probe.signal.aborted && (result?.status === "configured" || result?.status === "config-missing")) setSetup(result.status); })
      .catch(() => undefined);
    return () => probe.abort();
  }, []);
  useEffect(() => {
    const release = ownStockDeskRetention();
    return () => {
      owner.current?.abort();
      release();
    };
  }, []);
  const load = async () => {
    owner.current?.abort();
    const controller = new AbortController();
    owner.current = controller;
    setBusy(true);
    setError("");
    try {
      const path = `/alt/quiver?dataset=${dataset}${symbol ? "&symbol=" + encodeURIComponent(symbol) : ""}${data||error?'&refresh=1':''}`;
      const response = await fetch("/api" + path, {
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(12000),
        ]),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Quiver unavailable.");
      if (!controller.signal.aborted) {
        setData(result);
        if (result.status === "available") retainMarketRead(path, result);
      }
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Source unavailable.");
    } finally {
      if (owner.current === controller) setBusy(false);
    }
  };
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  return (
    <section className="stock-quiver" aria-label="Quiver alternative data">
      <div className="stock-panel-toolbar">
        <div>
          <h4>Public disclosures</h4>
          <small>Quiver Quantitative{symbol ? " · " + symbol : ""}</small>
        </div>
        <div className="stock-segmented" aria-label="Disclosure dataset">
          {[
            ["congresstrading", "Congress"],
            ["lobbying", "Lobbying"],
          ].map(([id, label]) => (
            <button
              key={id}
              aria-pressed={dataset === id}
              onClick={() => {
                owner.current?.abort();
                setBusy(false);
                setDataset(id);
                setData(null);
                setError("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {setup !== "config-missing" && <button
          className="stock-action"
          disabled={busy}
          onClick={() => void load()}
        >
          <RefreshCw size={14} />
          {busy ? "Loading…" : "Load disclosures"}
        </button>}
      </div>
      <p className="stock-panel-note">
        {setup === "config-missing" ? "Not set up: needs a Quiver Quantitative API key with dataset access (a paid account). Add it in Settings → API keys."
          : data?.note ||
          "Load ticker-linked disclosures. Trade date and disclosure date are separate; transaction values may be ranges."}
      </p>
      {error && <p role="alert">{error}</p>}
      {!!rows.length && (
        <div className="stock-table-scroll">
          <table>
            <thead>
              <tr>
                <th>Symbol / subject</th>
                <th>{dataset === "lobbying" ? "Reported date" : "Traded"}</th>
                <th>{dataset === "lobbying" ? "Issue" : "Disclosed"}</th>
                <th>Activity / amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row: any, i: number) => (
                <tr key={i}>
                  <td>
                    <strong>{cell(row.Ticker)}</strong>
                    <small>
                      {cell(
                        row.Representative ||
                          row.Senator ||
                          row.Client ||
                          row.Registrant,
                      )}
                    </small>
                  </td>
                  <td>{cell(row.TransactionDate || row.Traded || row.Date)}</td>
                  <td>{cell(row.ReportDate || row.Filed || row.Issue)}</td>
                  <td>
                    {cell(
                      row.Transaction ||
                        row.TransactionType ||
                        row.Specific_Issue,
                    )}
                    <small>
                      {dataset === "congresstrading"
                        ? row.Range
                          ? cell(row.Range)
                          : row.Amount != null
                            ? "Lower bound " + cell(row.Amount)
                            : "Amount not supplied"
                        : cell(row.Amount ?? row.Income)}
                    </small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.status === "available" && !rows.length && (
        <p className="stock-panel-note">
          The source returned no records for this selection.
        </p>
      )}
      <footer className="stock-panel-toolbar">
        <a
          href={data?.sourceUrl || "https://www.quiverquant.com/api-setup/"}
          target="_blank"
          rel="noreferrer"
        >
          Quiver source & API ↗
        </a>
        {data?.retrievedAt && (
          <small>
            Retrieved {new Date(data.retrievedAt).toLocaleString()} · first{" "}
            {rows.length} records
          </small>
        )}
      </footer>
    </section>
  );
}
