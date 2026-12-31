import React from "react";
import type { SimulationResult } from "../../shared/strategySimulation";

const money = (n: number) =>
  n.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });

/** A measured run's equity against equal-weight buy and hold, from the run's own curve. Drawn by Strategy Lab and by a
 * saved run's record in Unified Files (18 Dec 2026). Styles: strategyEquity.css, loaded by each host. */
export function EquityCurve({ result }: { result: SimulationResult }) {
  const all = [
      result.initialCapital,
      ...result.curve.flatMap((p) => [p.equity, p.benchmark]),
    ],
    low = Math.min(...all),
    span = Math.max(1, Math.max(...all) - low);
  const path = (field: "equity" | "benchmark") =>
    result.curve
      .map(
        (p, i) =>
          `${i ? "L" : "M"}${((i / (result.curve.length - 1)) * 960 + 10).toFixed(1)},${(190 - ((p[field] - low) / span) * 170).toFixed(1)}`,
      )
      .join(" ");
  return (
    <figure className="stock-equity-chart">
      <figcaption>
        <span>
          <i />
          Strategy equity
        </span>
        <span>
          <i />
          Equal-weight buy & hold
        </span>
        <strong>{money(result.curve.at(-1)!.equity)}</strong>
      </figcaption>
      <svg
        viewBox="0 0 980 210"
        role="img"
        aria-label="Strategy equity compared with buy and hold"
      >
        <path
          d="M10 20H970M10 105H970M10 190H970"
          stroke="var(--ge-hair)"
          fill="none"
        />
        <path
          d={path("benchmark")}
          stroke="var(--ge-ink-3)"
          strokeWidth="2"
          fill="none"
        />
        <path
          d={path("equity")}
          stroke="var(--ge-accent)"
          strokeWidth="2.5"
          fill="none"
        />
      </svg>
      <footer>
        <span>{new Date(result.startTime * 1000).toLocaleDateString()}</span>
        <span>{result.observations} daily observations</span>
        <span>{new Date(result.endTime * 1000).toLocaleDateString()}</span>
      </footer>
    </figure>
  );
}
