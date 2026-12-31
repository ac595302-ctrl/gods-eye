import { readBoundedResponseBody } from "../../../../platform/network/server/boundedResponseBody";
import { createOwnedReadCache } from "./ownedReadCache";
import { createHash } from "node:crypto";
import type express from "express";
import type { StockDeskDependencies } from "../legacyRuntime";
import { createHttpRequestLifetime } from "../../../../server/httpRequestLifetime";
import { CURVE_TENORS, curveRowsFromSeries, yieldCurveSnapshot } from "./yieldCurve";
import { FX_CURRENCIES, fxSnapshotFromSeries } from "../../shared/fxReference";
import { readEconomicCalendar } from "./economicCalendar";
/** Each series names its agency and licence: government series are public domain; VIX is Cboe's. */
const SERIES = [
  {
    id: "DGS10",
    label: "10-year Treasury",
    unit: "%",
    frequency: "Daily",
    why: "Long-term funding and valuation discount rates.",
    source: "Federal Reserve H.15",
    licence: "public-domain",
  },
  {
    id: "DGS2",
    label: "2-year Treasury",
    unit: "%",
    frequency: "Daily",
    why: "Rate expectations over the near term.",
    source: "Federal Reserve H.15",
    licence: "public-domain",
  },
  {
    id: "DFF",
    label: "Effective federal funds",
    unit: "%",
    frequency: "Daily",
    why: "Overnight policy rate and funding conditions.",
    source: "Federal Reserve H.15",
    licence: "public-domain",
  },
  {
    id: "CPIAUCSL",
    label: "Consumer prices",
    unit: "index, 1982–84 = 100",
    frequency: "Monthly · seasonally adjusted",
    why: "Inflation context. Index level; not an inflation percentage.",
    source: "BLS CPI",
    licence: "public-domain",
  },
  {
    id: "UNRATE",
    label: "Unemployment",
    unit: "%",
    frequency: "Monthly · seasonally adjusted",
    why: "Labor-market slack and household demand.",
    source: "BLS Employment Situation",
    licence: "public-domain",
  },
  {
    id: "PAYEMS",
    label: "Nonfarm payrolls",
    unit: "thousand jobs",
    frequency: "Monthly · seasonally adjusted",
    why: "Employment level. Period change is in thousands, not percent.",
    source: "BLS Employment Situation",
    licence: "public-domain",
  },
  {
    id: "VIXCLS",
    label: "VIX close",
    unit: "index points",
    frequency: "Daily close",
    why: "Implied 30-day S&P 500 volatility at the close. Official daily value, not a live quote.",
    source: "Cboe",
    // Cboe licenses VIX to FRED for display; it is not a government work.
    licence: "personal-use",
  },
  {
    id: "DTWEXBGS",
    label: "Broad dollar index",
    unit: "index, Jan 2006 = 100",
    frequency: "Daily",
    why: "Trade-weighted US dollar against major and emerging-market currencies.",
    source: "Federal Reserve H.10",
    licence: "public-domain",
  },
  {
    id: "DCOILWTICO",
    label: "WTI crude oil",
    unit: "US$ per barrel",
    frequency: "Daily spot",
    why: "Energy input costs and inflation pressure.",
    source: "EIA",
    licence: "public-domain",
  },
] as const;
export function parseFredCsv(text: string, id: string, keep = 32) {
  const lines = text.trim().split(/\r?\n/),
    headers = lines.shift()?.split(",") || [],
    index = headers.indexOf(id);
  if (index < 1) throw Error("Series header not returned.");
  return lines
    .flatMap((line) => {
      const values = line.split(","),
        value = values[index];
      return /^\d{4}-\d{2}-\d{2}$/.test(values[0]) &&
        value?.trim() &&
        value !== "." &&
        Number.isFinite(Number(value))
        ? [{ date: values[0], value: Number(value) }]
        : [];
    })
    .slice(-keep);
}
/** One FRED series (about 18 months of observations) through the guarded fetch. Shared by the macro cards and
 * the valuation inputs, so the 10-year rate a cash-flow model uses is the same dated observation the desk shows. */
export async function fetchFredSeries(deps: Pick<StockDeskDependencies, "safeExternalFetch">, id: string, signal?: AbortSignal, keep = 32) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}&cosd=${new Date(Date.now() - 550 * 86400000).toISOString().slice(0, 10)}`;
  const { response } = await deps.safeExternalFetch(
    url,
    { headers: { "User-Agent": "GodsEye/1.0 public economic research", Accept: "text/csv" } },
    { timeoutMs: 8000, maxRedirects: 1, signal },
  );
  if (!response.ok) throw Error(`Source HTTP ${response.status}`);
  return parseFredCsv(new TextDecoder().decode(await readBoundedResponseBody(response, 200000, { timeoutMs: 8000, signal })), id, keep);
}

export function registerPublicMarketContext(
  app: express.Express,
  deps: StockDeskDependencies,
) {
  const cache = createOwnedReadCache<any>({
    ttlMs: 3600000,
    maxEntries: 32,
    maxInflight: 4,
  });
  app.get("/api/alt/macro", deps.requireSensitiveRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      if (req.query.refresh === "1") cache.invalidate("macro");
      const result = await cache.read(
        "macro",
        lifetime.signal,
        async (signal) => {
          const rows: any[] = [];
          for (let offset = 0; offset < SERIES.length; offset += 3) {
            signal.throwIfAborted();
            rows.push(
              ...(await Promise.all(
                SERIES.slice(offset, offset + 3).map(async (series) => {
                  try {
                    const observations = await fetchFredSeries(deps, series.id, signal);
                    const latest = observations.at(-1),
                      previous = observations.at(-2);
                    return {
                      ...series,
                      status: latest ? "available" : "empty",
                      latest,
                      previous,
                      observations,
                      sourceUrl: `https://fred.stlouisfed.org/series/${series.id}`,
                      retrievedAt: new Date().toISOString(),
                    };
                  } catch (error) {
                    console.warn("FRED observation unavailable", series.id, error instanceof Error ? error.message : "Source failure");
                    return {
                      ...series,
                      status: "unavailable",
                      reason: error instanceof Error && /timed out/i.test(error.message) ? "timeout" : "source-unavailable",
                      observations: [],
                      sourceUrl: `https://fred.stlouisfed.org/series/${series.id}`,
                    };
                  }
                }),
              )),
            );
          }
          return {
            provider: "FRED",
            rows,
            note: "Latest published observations; different frequencies and reference periods. Subject to revision; not real-time quotes.",
          };
        },
        (value) => value.rows.every((row: any) => row.status !== "unavailable"),
      );
      if (!lifetime.signal.aborted) res.json(result);
    } catch {
      if (!lifetime.signal.aborted)
        res.status(502).json({ error: "Macro sources unavailable." });
    } finally {
      lifetime.dispose();
    }
  });
  // The Treasury curve: eight maturities, one FRED request each, cached for an hour (published once a business day).
  app.get("/api/alt/yield-curve", deps.requireSensitiveRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      if (req.query.refresh === "1") cache.invalidate("yield-curve");
      const result = await cache.read("yield-curve", lifetime.signal, async (signal) => {
        // One series per request, as FRED serves them (the macro cards use the same reader); three at a time.
        const series: Record<string, Array<{ date: string; value: number }>> = {};
        for (let offset = 0; offset < CURVE_TENORS.length; offset += 3) {
          signal.throwIfAborted();
          await Promise.all(CURVE_TENORS.slice(offset, offset + 3).map(async (tenor) => { series[tenor.id] = await fetchFredSeries(deps, tenor.id, signal, 420); }));
        }
        return { ...yieldCurveSnapshot(curveRowsFromSeries(series)), licence: 'public-domain', retrievedAt: new Date().toISOString() };
      });
      if (!lifetime.signal.aborted) res.json(result);
    } catch (error) {
      if (!lifetime.signal.aborted) res.status(502).json({ error: error instanceof Error && /maturity|curve/.test(error.message) ? error.message : "The Treasury curve source is unavailable." });
    } finally {
      lifetime.dispose();
    }
  });
  // ECB reference rates (via Frankfurter): the last two published days for the cross matrix; cached for an hour.
  app.get("/api/alt/fx-reference", deps.requireSensitiveRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      if (req.query.refresh === "1") cache.invalidate("fx-reference");
      const result = await cache.read("fx-reference", lifetime.signal, async (signal) => {
        const start = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
        const { response } = await deps.safeExternalFetch(`https://api.frankfurter.dev/v1/${start}..?base=USD&symbols=${FX_CURRENCIES.filter((code) => code !== "USD").join(",")}`,
          { headers: { "User-Agent": "GodsEye/1.0 public economic research", Accept: "application/json" } }, { timeoutMs: 8000, maxRedirects: 1, signal });
        if (!response.ok) throw Error(`Source HTTP ${response.status}`);
        return fxSnapshotFromSeries(JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 100000, { timeoutMs: 8000, signal }))));
      });
      if (!lifetime.signal.aborted) res.json(result);
    } catch (error) {
      if (!lifetime.signal.aborted) res.status(502).json({ error: error instanceof Error && /reference-rate/.test(error.message) ? error.message : "The reference-rate source is unavailable." });
    } finally {
      lifetime.dispose();
    }
  });
  // Economic calendar (§4 #14): BLS release schedule with actual, prior and revisions from ALFRED vintages; cached for an hour.
  app.get("/api/alt/economic-calendar", deps.requireSensitiveRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      if (req.query.refresh === "1") cache.invalidate("economic-calendar");
      const result = await cache.read("economic-calendar", lifetime.signal, (signal) => readEconomicCalendar(async (url, accept, maxBytes, readSignal) => {
        const { response } = await deps.safeExternalFetch(url, { headers: { "User-Agent": "GodsEye/1.0 public economic research", Accept: accept } }, { timeoutMs: 10000, maxRedirects: 1, signal: readSignal });
        if (!response.ok) throw Error(`Source HTTP ${response.status}`);
        return new TextDecoder().decode(await readBoundedResponseBody(response, maxBytes, { timeoutMs: 10000, signal: readSignal }));
      }, signal));
      if (!lifetime.signal.aborted) res.json(result);
    } catch {
      if (!lifetime.signal.aborted) res.status(502).json({ error: "The BLS release schedule is unavailable." });
    } finally {
      lifetime.dispose();
    }
  });
  app.get("/api/alt/quiver", deps.requireSensitiveRead, async (req, res) => {
    const dataset =
        req.query.dataset === "lobbying" ? "lobbying" : "congresstrading",
      symbol = String(req.query.symbol || "").toUpperCase();
    if (symbol && !/^[A-Z][A-Z0-9.\-]{0,15}$/.test(symbol))
      return res.status(400).json({ error: "Invalid symbol." });
    const key = deps.getEnv("QUIVER_QUANT_API_KEY");
    // Whether a key is set, without a provider call: the panel says at once that it needs one (24 Nov 2026).
    if (req.query.probe === "1")
      return res.json({ status: key ? "configured" : "config-missing", provider: "Quiver Quantitative", dataset, rows: [],
        note: key ? "" : "Needs a Quiver Quantitative API key with dataset access (a paid account). Add it in Settings → API keys.", sourceUrl: "https://www.quiverquant.com/api-setup/" });
    if (!key)
      return res.json({
        status: "config-missing",
        provider: "Quiver Quantitative",
        dataset,
        rows: [],
        note: "Configure Quiver Quantitative in Settings → API keys. An account with dataset access is required.",
        sourceUrl: "https://www.quiverquant.com/api-setup/",
      });
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const credentialScope = createHash("sha256")
        .update(key)
        .digest("hex")
        .slice(0, 20);
      const cacheKey = `quiver:${credentialScope}:${dataset}:${symbol}`;
      if (req.query.refresh === "1") cache.invalidate(cacheKey);
      const value = await cache.read(
        cacheKey,
        lifetime.signal,
        async (signal) => {
          const url = `https://api.quiverquant.com/beta/${symbol ? "historical" : "live"}/${dataset}${symbol ? "/" + encodeURIComponent(symbol) : ""}`;
          const { response } = await deps.safeExternalFetch(
            url,
            {
              headers: {
                Accept: "application/json",
                Authorization: `Token ${key}`,
              },
            },
            { timeoutMs: 9000, maxRedirects: 0, signal },
          );
          if (!response.ok)
            throw Error(`Dataset access unavailable (${response.status}).`);
          const data = JSON.parse(
            new TextDecoder().decode(
              await readBoundedResponseBody(response, 2000000, {
                timeoutMs: 9000,
                signal,
              }),
            ),
          );
          if (!Array.isArray(data)) throw Error("Unexpected source response.");
          return {
            status: "available",
            provider: "Quiver Quantitative",
            dataset,
            rows: data.slice(0, 40),
            retrievedAt: new Date().toISOString(),
            sourceUrl:
              "https://www.quiverquant.com/" +
              (dataset === "lobbying" ? "lobbying/" : "congresstrading/"),
            note:
              dataset === "lobbying"
                ? "Disclosed lobbying activity; amounts and periods are as reported. No causal claim."
                : "Disclosed trades can be reported after execution. Amount ranges are not exact transaction values.",
          };
        },
      );
      if (!lifetime.signal.aborted) res.json(value);
    } catch (error) {
      if (!lifetime.signal.aborted)
        res.status(502).json({
          status: "unavailable",
          provider: "Quiver Quantitative",
          rows: [],
          error:
            error instanceof Error ? error.message : "Dataset unavailable.",
        });
    } finally {
      lifetime.dispose();
    }
  });
  return () => cache.clear();
}
