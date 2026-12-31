import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import "./marketContext.css";
import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Quote } from "../lib/api";
import { readOfficialMacro, type MacroSeries } from "../lib/officialMacro";
import { macroProvenance } from "../lib/provenance";
import { ProvenanceChip } from "./ProvenanceChip";
export function MarketOverviewCards(_props: {
  onSelectAsset(symbol: string): void;
  quotes?: Record<string, Quote>;
}) {
  const [rows, setRows] = useState<MacroSeries[]>([]),
    [error, setError] = useState(""),
    [sequence, setSequence] = useState(0),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    readOfficialMacro({ refresh: sequence > 0 })
      .then((next) => { if (active) setRows(next); })
      .catch((e) => {
        if (active) setError(e?.name === "TimeoutError" ? "Macro check timed out. Previous observations remain visible." : e.message);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [sequence]);
  return (
    <section className="stock-macro" aria-label="Macro observations">
      <div className="stock-panel-toolbar">
        <p>Rates, inflation and employment</p>
        <button
          className="stock-action"
          disabled={loading}
          onClick={() => setSequence((v) => v + 1)}
        >
          <RefreshCw size={14} />
          {loading ? "Checking…" : "Check sources"}
        </button>
      </div>
      <p className="stock-panel-note">
        Published observations via FRED · subject to revision. The date is the
        observation period, not a live quote.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="stock-macro-grid">
        {rows.map((row) => (
          <article key={row.id}>
            <header>
              <h4>{row.label}</h4>
              <small>{row.frequency}</small>
            </header>
            <div className="stock-macro-value">
              <strong>
                {row.latest
                  ? row.latest.value.toLocaleString(undefined, {
                      maximumFractionDigits: 3,
                    })
                  : "Unavailable"}
              </strong>
              <span>{row.unit}</span>
            </div>
            {row.refreshFailed && (
              <p role="status">
                Refresh unavailable · showing the previous observation.
              </p>
            )}
            <div className="stock-macro-date">
              {row.latest?.date}
              {row.latest && row.previous && (
                <span>
                  {" "}
                  · Δ{" "}
                  {(row.latest.value - row.previous.value).toLocaleString(
                    undefined,
                    { maximumFractionDigits: 3 },
                  )}{" "}
                  {row.unit === "%" ? "pp" : row.unit} from {row.previous.date}
                </span>
              )}
            </div>
            {row.observations.length > 1 && (
              <svg
                viewBox="0 0 240 35"
                role="img"
                aria-label={`${row.label}, ${row.observations.length} actual observations`}
              >
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  points={row.observations
                    .map((point, i) => {
                      const values = row.observations.map((p) => p.value),
                        min = Math.min(...values),
                        span = Math.max(...values) - min || 1;
                      return `${(i * 240) / (values.length - 1)},${32 - ((point.value - min) * 29) / span}`;
                    })
                    .join(" ")}
                />
              </svg>
            )}
            <p>{row.why}</p>
            <ProvenanceChip provenance={macroProvenance(row)} />
          </article>
        ))}
      </div>
      {!rows.length && loading && (
        <LoadingSkeleton label="Loading published macro series" shape="block" height={130} />
      )}
    </section>
  );
}
