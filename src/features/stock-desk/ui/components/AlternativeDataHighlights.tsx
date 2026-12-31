import "./marketContext.css";
import React, { useEffect, useState } from "react";
import {
  fetchWikipediaPageviews,
  fetchOpenSecretsFeed,
  fetchRedditSentiment,
  fetchOpenSecretsSignals,
} from "../services/api/alternativeData";
import { companyWikipediaPage } from "../../shared/wikiCompanies";
import { useAppStore } from "../../../../store/useAppStore";
import { openAlcoArticleInReader } from "../lib/newsReader";
import QuiverSignals from "./QuiverSignals";
export function AlternativeDataHighlights({
  onSelectAsset,
  symbols = ["NVDA", "TSLA", "AAPL", "AMD"],
  companyName,
  scopedSymbol,
}: {
  onSelectAsset?(symbol: string): void;
  symbols?: string[];
  companyName?: string;
  scopedSymbol?: string;
}) {
  const [wiki, setWiki] = useState<any[]>([]),
    [articles, setArticles] = useState<any[]>([]),
    [posts, setPosts] = useState<any[]>([]),
    [busy, setBusy] = useState(true),
    [failed, setFailed] = useState(false);
  const openWindow = useAppStore((state) => state.openWindow);
  useEffect(() => {
    let alive = true;
    const owner = new AbortController();
    setBusy(true);
    setWiki([]);
    setArticles([]);
    setPosts([]);
    setFailed(false);
    // Each source shows as it answers: the news search takes seconds on a first read and held the whole panel.
    const pageviews = Promise.all(
      symbols.slice(0, 4).map(async (symbol) => {
        const values = await fetchWikipediaPageviews(
          symbol,
          owner.signal,
        ).catch(() => []);
        return {
          symbol,
          page: companyWikipediaPage(symbol),
          values,
          total: Array.from(values).reduce((sum, v) => sum + v.views, 0),
        };
      }),
    ).then((results) => {
      if (alive) setWiki(results);
    });
    const reporting = (scopedSymbol
      ? fetchOpenSecretsSignals(scopedSymbol, companyName, owner.signal)
      : fetchOpenSecretsFeed(5, owner.signal)
    )
      .catch(() => null)
      .then((news) => {
        if (!alive) return;
        const newsArticles = (news as { articles?: unknown } | null)?.articles;
        setArticles(Array.isArray(newsArticles) ? newsArticles : []);
        setFailed(!news);
      });
    const forum = fetchRedditSentiment(scopedSymbol || "NVDA", owner.signal)
      .catch(() => [])
      .then((reddit) => {
        if (alive) setPosts(Array.isArray(reddit) ? reddit : []);
      });
    void Promise.allSettled([pageviews, reporting, forum]).then(() => {
      if (alive) setBusy(false);
    });
    return () => {
      alive = false;
      owner.abort();
    };
  }, [symbols.join("|"), scopedSymbol, companyName]);
  return (
    <div className="stock-alt-context">
      <section>
        <div className="stock-panel-toolbar">
          <h4>Company attention</h4>
          <small>Wikipedia · 30 complete UTC days · human pageviews</small>
        </div>
        <div className="stock-attention-grid">
          {wiki.map((row) => {
            const content = (
              <>
                <strong>{row.symbol}</strong>
                <span>
                  {row.values.length
                    ? row.total.toLocaleString()
                    : "Unavailable"}
                </span>
                <small>
                  {row.page?.replace(/_/g, " ")} · {row.values.length} daily
                  observations
                </small>
              </>
            );
            return onSelectAsset ? (
              <button
                key={row.symbol}
                onClick={() => onSelectAsset(row.symbol)}
              >
                {content}
              </button>
            ) : (
              <a
                key={row.symbol}
                href={`https://en.wikipedia.org/wiki/${encodeURIComponent(row.page || row.symbol)}`}
                target="_blank"
                rel="noreferrer"
              >
                {content}
              </a>
            );
          })}
        </div>
        {busy && (
          <p className="stock-panel-note">Checking alternative sources…</p>
        )}
        <p className="stock-panel-note">
          Attention is a usage measure, not sentiment or investment quality.{" "}
          <a
            href="https://pageviews.wmcloud.org/"
            target="_blank"
            rel="noreferrer"
          >
            Inspect Wikipedia pageviews ↗
          </a>
        </p>
      </section>
      <QuiverSignals symbol={scopedSymbol} />
      <section>
        <div className="stock-panel-toolbar">
          <h4>OpenSecrets reporting</h4>
          <a
            href="https://www.opensecrets.org/"
            target="_blank"
            rel="noreferrer"
          >
            Source ↗
          </a>
        </div>
        <p className="stock-panel-note">
          Publisher articles only. Lobbying totals and contribution records
          require an organization match and an available official dataset.
        </p>
        {articles.map((article: any, i: number) => (
          <button
            className="stock-alt-article"
            key={article.id || i}
            onClick={() =>
              openAlcoArticleInReader(openWindow, {
                url: article.url || article.link,
                headline: article.title,
                source: article.source || "OpenSecrets",
              })
            }
          >
            {article.title}
          </button>
        ))}
        {!articles.length && (
          <p className="stock-panel-note">
            {failed
              ? "OpenSecrets could not be reached."
              : "No verified OpenSecrets publisher links returned."}
          </p>
        )}
      </section>
      <section>
        <div className="stock-panel-toolbar">
          <h4>Forum context</h4>
          <small>WallStreetBets · {scopedSymbol || "NVDA"} search</small>
        </div>
        {posts.slice(0, 4).map((post: any, i: number) => (
          <a
            className="stock-alt-article"
            href={post.url}
            target="_blank"
            rel="noreferrer"
            key={i}
          >
            {post.title} ↗
          </a>
        ))}
        {!posts.length && (
          <p className="stock-panel-note">
            No forum posts returned. This is not a zero-mention count or
            sentiment reading.
          </p>
        )}
      </section>
    </div>
  );
}
