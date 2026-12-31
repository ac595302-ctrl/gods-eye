import {useAppStore} from '../../../store/useAppStore';
import type {
  MarketResearchRequest,
  StockDeskResearchContext,
} from "../../stock-desk/ui/lib/marketResearchRequest";
import {readerCitationLaunch} from '../../article-reader/runtime/readerLaunchIdentity';
import React, { useEffect, useMemo, useRef, useState } from "react";
import { lazy } from "../../../platform/lazyView";
import { Search, X } from "lucide-react";
import type { Article } from "../../../store/useNewsStore";
import ResearchPanel from "../../ask-ai/ui/research/ResearchPanel";
import { researchClient } from "../../ask-ai/ui/research/researchClient";
import "../../ask-ai/ui/research/research.css";
import "../../ask-ai/ui/research/agentActivity.css";
import "./AskFeedPane.css";
import "./askFeedStart.css";
import { publishedLabel } from "../../../shared/publishedLabel";
import AskFeedStart from "./AskFeedStart";
import { useFeedWorkbench } from "./FeedWorkbench";
import type { SportsDeskContext } from "../contracts/researchSports";

function NewsSources({
  selected,
  available,
  onAdd,
}: {
  selected: Article[];
  available: Article[];
  onAdd(article: Article): void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Article[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    if (query.trim().length < 2) {
      setResults([]);
      setLoading(false);
      setError("");
      return;
    }
    setResults([]);
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      fetch(
        `/api/news/feed/articles/search?q=${encodeURIComponent(query.trim())}`,
        { signal: controller.signal, credentials: "same-origin" },
      )
        .then(async (response) => {
          if (!response.ok) throw new Error("News search unavailable.");
          return response.json();
        })
        .then((value) => {
          if (!controller.signal.aborted)
            setResults(Array.isArray(value.articles) ? value.articles : []);
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setError("Could not search the news index. Try again.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  const choices = (query.trim().length >= 2 ? results : available).filter(
    (article) => !selected.some((item) => item.id === article.id),
  );
  return (
    <div className="research-news-sources">
      <label className="research-quick-search">
        <Search size={15} strokeWidth={1.7} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search all Global Feed stories"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search all stories"
          maxLength={200}
        />
      </label>
      {loading && <p role="status">Searching news…</p>}
      {error && <p role="alert">{error}</p>}
      <div className="research-quick-model-list">
        {choices.slice(0, 40).map((article) => (
          <button
            type="button"
            className="research-quick-option"
            key={article.id}
            disabled={selected.length >= 8}
            onClick={() => onAdd(article)}
          >
            <span>
              <strong>{article.title}</strong>
              <small>{[article.source, publishedLabel(article.pubDate)].filter(Boolean).join(" · ")}</small>
            </span>
          </button>
        ))}
      </div>
      {!choices.length && !loading && (
        <p>No matches. Your question still searches every story.</p>
      )}
      {selected.length >= 8 && (
        <p>Eight stories are attached. The answer still searches the rest.</p>
      )}
    </div>
  );
}

type AskFeedDesk = "stock" | "sports";

const StockContextBrief = lazy(
  () => import("../../stock-desk/ui/components/StockContextBrief"),
);

/** Account Research itself; only the source adapter is news-specific. */
export default function AskFeedPane({
  active,
  selected,
  availableStories,
  onRemove,
  onClear,
  onClose,
  onOpenStory,
  onAddStory,
  expanded,
  onToggleExpanded,
  desk,
  screenStories = [],
  screenSection = "",
  stockContext: currentStock,
  stockDraft,
  onStockSymbol,
  sportsContext,
  asOf,
}: {
  /** The Feed's as-of day: Ask Feed's own searches stop at its end (owner, 7 Dec 2026). */
  asOf?: string;
  active: boolean;
  selected: Article[];
  availableStories: Article[];
  onRemove(id: string): void;
  onClear(): void;
  onClose(): void;
  onOpenStory(article: Article): void;
  onAddStory(article: Article): void;
  expanded: boolean;
  onToggleExpanded(): void;
  desk?: AskFeedDesk;
  /** The stories in view now, in their order: what the pane offers to ask about before the first question. */
  screenStories?: Article[];
  /** The section and view these stories belong to; another one brings its own. */
  screenSection?: string;
  stockContext?: StockDeskResearchContext;
  stockDraft?: { sequence: number; request: MarketResearchRequest; opening?: boolean } | null;
  onStockSymbol?(symbol: string): void;
  sportsContext?: SportsDeskContext;
}) {
  const [dragging, setDragging] = useState(false);
  const [omitted, setOmitted] = useState<number>();
  const privateView = desk === 'stock' && currentStock?.view === 'portfolio';
  const explicit = stockDraft && !stockDraft.opening && !stockDraft.request.configureModel &&
    stockDraft.request.privatePositions ? stockDraft : undefined;
  const selection = privateView && active ? explicit : undefined;
  const changed = !!selection && (!selection.request.portfolioKey ||
    selection.request.portfolioKey !== currentStock?.request?.portfolioKey);
  // Switching views or removing a position is final for this selection.
  // Returning to an earlier account does not attach it again.
  useEffect(() => {
    if (explicit && (!selection || changed)) setOmitted(explicit.sequence);
  }, [changed, explicit, selection]);
  // Requests sent by a desk button carry the exact evidence the user selected.
  // A price update may not swap it for the general context of the active tab.
  const offered=stockDraft && !stockDraft.opening && !stockDraft.request.configureModel &&
    !stockDraft.request.privatePositions ? stockDraft : null;
  const origin=offered?.request.selection;
  const inScope=!!currentStock && !currentStock.request?.privatePositions && active && desk==='stock' &&
    !privateView && (!origin || (origin.view===currentStock.view && origin.symbol===currentStock.symbol));
  useEffect(()=>{if (offered && !inScope) setOmitted(offered.sequence);},[inScope,offered]);
  const accepted=offered && inScope && omitted!==offered.sequence ? offered.request : undefined;
  const drawingKey=accepted?.drawingKey;
  const drawnOnce=useRef<string>('');
  const positions = selection && !changed && omitted !== selection.sequence ? selection.request : undefined;
  const stockContext = useMemo(() => {
    if (currentStock && accepted) return {...currentStock,request:accepted,
      symbol:accepted.symbols[0] || currentStock.symbol, watchlist:accepted.symbols.slice(0,8)};
    if (!currentStock || (!privateView && !currentStock.request?.privatePositions)) return currentStock;
    return { ...currentStock, request: positions, symbol: positions?.symbols[0] || 'SPY', watchlist: [] };
  }, [currentStock, privateView, positions, accepted]);
  const positionScope = positions ? ((positions.snapshot as {scope?:string}).scope === 'one holding'
    ? 'holding' as const : 'portfolio' as const) : undefined;
  const stockScope = positions ? ':' + positionScope + ':' + positions.portfolioKey
    : drawingKey ? ':drawings:'+drawingKey : accepted ? ':selected:'+offered?.sequence : privateView ? ':without-positions' : '';
  const workbench = useFeedWorkbench({
    expanded,
    onToggleExpanded,
    onClose,
    selected,
    availableStories,
    onOpenStory,
    onAddStory,
    desk,
    stockContext, stockScope,
    onStockSymbol,
  });
  // Warm discovery on feed entry, before the user opens the pane. The shared
  // client coalesces this with account Research and automatically reuses sign-in.
  useEffect(() => {
    void researchClient.getEngines().catch(() => undefined);
  }, []);
  // A new client would interrupt unrelated attachments and discovery on
  // every quote refresh. Read the current committed selection at Send.
  const stockRef = useRef({ context: stockContext, key: workbench.contextKey, positions, positionScope });
  React.useLayoutEffect(() => {
    stockRef.current = { context: stockContext, key: workbench.contextKey, positions, positionScope };
    return () => { stockRef.current = { context: undefined, key: '', positions: undefined, positionScope: undefined }; };
  }, [stockContext, workbench.contextKey, positions, positionScope]);
  const adaptedClient = useMemo(
    () =>
      desk !== "stock"
        ? researchClient
        : {
            ...researchClient,
            runFeed: async (
              input: Parameters<NonNullable<typeof researchClient.runFeed>>[0],
              signal: AbortSignal,
              onEvent: Parameters<
                NonNullable<typeof researchClient.runFeed>
              >[2],
            ) => {
              const { context, key, positions, positionScope } = stockRef.current;
              if (!key || key !== input.contextKey) throw Error('The Stock Desk selection changed. Review it again.');
              const request = context?.request;
              if (!request) return researchClient.runFeed!(input, signal, onEvent);
              if (request.drawingKey && drawnOnce.current===request.drawingKey)
                throw Error('These drawings were used for one question. Remove them or select them again in Terminal.');
              signal.throwIfAborted();
              // Snapshot is captured on Send; changing views alone never uploads or runs a model.
              const attachment = await researchClient.uploadAttachment!(
                new File([request.context], "stock-desk-context.txt", {
                  type: "text/plain",
                }),
                signal,
              );
              if (signal.aborted || key !== stockRef.current.key || positions !== stockRef.current.positions ||
                  request !== stockRef.current.context?.request) {
                await researchClient.removeAttachment?.(attachment.id).catch(() => {});
                signal.throwIfAborted();
                throw Error('The Stock Desk selection changed. Review it again.');
              }
              if (request.drawingKey) drawnOnce.current=request.drawingKey;
              return researchClient.runFeed!(
                {
                  ...input,
                  attachmentIds: [
                    ...(input.attachmentIds || []),
                    attachment.id,
                  ],
                  deskContext: {
                    desk: "stock",
                    symbol: context.symbol,
                    watchlist: positions||request.drawingKey ? [] : context.watchlist.slice(0, 8),
                    ...(request.drawingKey ? {drawingKey:request.drawingKey}:{}),
                    ...(positions ? {positionScope, portfolioKey: positions.portfolioKey} : {}),
                  },
                },
                signal,
                onEvent,
              );
            },
          },
    [desk],
  );
  const appliedDraft = useRef<number | null>(null);
  useEffect(() => {
    if (
      active &&
      desk === "stock" &&
      stockDraft &&
      appliedDraft.current !== stockDraft.sequence
    ) {
      appliedDraft.current = stockDraft.sequence;
      if ((offered && !accepted) || (explicit && !positions)) return;
      // A request whose guidance is hidden (Strategies) opens the conversation with the operator's own message box.
      if(stockDraft.request.configureModel)workbench.configureModel();else if(stockDraft.request.send&&stockDraft.request.question)workbench.send(stockDraft.request.question);else if(stockDraft.request.question && !(stockDraft.opening && stockDraft.request.privatePositions))(stockDraft.opening?workbench.suggest:workbench.draft)(stockDraft.request.question);
    }
  }, [active, desk, stockDraft?.sequence, workbench.draft, workbench.send, workbench.suggest, workbench.configureModel]);
  const sources = (
    <NewsSources
      selected={selected}
      available={availableStories}
      onAdd={onAddStory}
    />
  );
  // Each opening starts from what is on the screen then.
  const opening = useRef({ active: false, count: 0 });
  if (active && !opening.current.active) opening.current.count++;
  opening.current.active = active;
  // The story that the last start question attached: another question about another story takes its place.
  const started = useRef("");
  const askAboutStory = (article: Article, question: string) => {
    if (started.current && started.current !== article.id && selected.some((item) => item.id === started.current))
      onRemove(started.current);
    if (!selected.some((item) => item.id === article.id)) {
      started.current = article.id;
      onAddStory(article);
    }
    // Attached without a question, the words that a person has typed stay as they are.
    if (question) workbench.draft(question);
  };
  const emptyState = {
    placeholder:
      desk === "stock"
        ? "Ask about this view…"
        : desk === "sports"
          ? "Ask about a match, a team or a player…"
          : "Ask about these stories or anything in the news…",
    body:
      desk === "stock" && stockContext?.request ? (
        <React.Suspense fallback={<p>Preparing market brief…</p>}>
          <StockContextBrief
            request={stockContext.request}
            view={stockContext.view} onDraft={workbench.draft}
          />
        </React.Suspense>
      ) : privateView ? (
        <div className="stock-brief"><h3>Your positions are private</h3>
          <p>Use Ask about it on a holding or the portfolio to preview and include it in a question.</p>
        </div>
      ) : (
        <AskFeedStart
          key={opening.current.count}
          stories={screenStories}
          section={(desk || "") + screenSection}
          onAsk={askAboutStory}
          onOpen={onOpenStory}
        />
      ),
  };
  return (
    <div
      className={
        workbench.className + (desk === "stock" ? " stock-ask-feed" : "")
      }
      data-chat-open={workbench.conversationOpen}
      onDragOver={(event) => {
        if (
          event.dataTransfer.types.includes(
            "application/x-gods-eye-feed-article",
          )
        ) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        const id = event.dataTransfer.getData(
          "application/x-gods-eye-feed-article",
        );
        if (!id) return;
        event.preventDefault();
        const article = availableStories.find((item) => item.id === id);
        if (article) onAddStory(article);
      }}
    >
      {dragging && (
        <div className="ask-feed-drop-overlay">
          Drop story to focus Research
        </div>
      )}
      {workbench.controls}
      <ResearchPanel
        key="persistent-research"
        active={active}
        cohesiveAnswer={expanded}
        documentFallback={expanded ? workbench.documentFallback : undefined}
        workspaceLabel={
          desk === "stock"
            ? "Stock Desk Research"
            : desk === "sports"
              ? "Sports Desk Research"
              : undefined
        }
        emptyState={emptyState}
        visualPlacement={workbench.visualPlacement}
        onWorkspaceSnapshot={workbench.onSnapshot}
        expanded={expanded}
        onToggleExpanded={onToggleExpanded}
        onClose={onClose}
        onManageGrants={() => {}}
        client={adaptedClient}
        deskContext={
          desk === "stock"
            ? {
                desk: "stock",
                symbol: workbench.symbol,
                ...(positions ? {positionScope, portfolioKey: positions.portfolioKey} : {}),
                ...(drawingKey ? {drawingKey}:{}),
                watchlist: (positions||drawingKey ? [] : stockContext?.watchlist || [])
                  .filter((item) => /^[A-Z0-9.\-^=]{1,24}$/.test(item))
                  .slice(0, 8),
              }
            : desk === "sports"
              ? sportsContext || { desk: "sports" }
              : undefined
        }
        contextKey={workbench.contextKey}
        workspaceCommand={workbench.command}
        onMarketSymbol={(symbol) => {
          const previous = workbench.symbol;
          workbench.chooseSymbol(symbol);
          return () => workbench.chooseSymbol(previous);
        }}
        onPanelAction={(change) => {
          if (change.mode === "close") onClose();
          else if ((change.mode === "expand") !== expanded) onToggleExpanded();
        }}
        onOpenCitation={(citation) => {
          if (citation.provider !== "news") return;
          if(citation.remoteId.startsWith('sports:')){
            useAppStore.getState().openWindow('database','Sports source',{sportsReceipt:{sportsCitation:citation.remoteId}});
            return;
          }
          const launch=readerCitationLaunch(citation);
          if(launch)onOpenStory({id:citation.remoteId,title:citation.title,source:citation.author||'',link:citation.url||'',pubDate:citation.date||'',image:'',contentSnippet:'',...launch} as Article);
        }}
        feed={{
          surface: "feed",
          runSurface: desk,
          ...(desk ? {} : { asOf }),
          sceneMode: expanded ? "reconstruct" : undefined,
          selectedIds: selected.map((item) => item.id),
          sources,
          onClear,
          context: (
            <>
              {accepted && offered && <div className="research-attachments" aria-label="Selected Stock Desk evidence">
                <div className="research-file-chip research-news-chip">
                  <span>{drawingKey?'Private drawings · one question':'Selected snapshot'} · {accepted.title}</span>
                  <button type="button" aria-label="Use current view instead" onClick={()=>setOmitted(offered.sequence)}><X size={14}/></button>
                </div>
              </div>}
              {selection && <div className="research-attachments" aria-label="Selected portfolio evidence">
                {!positions ? <span role="status">{changed ? 'Positions changed. Select the holding again.' : 'Positions removed.'}</span>
                  : <div className="research-file-chip research-news-chip">
                    <span>{selection.request.title}</span>
                    <button type="button" aria-label="Remove private positions" onClick={() => setOmitted(selection.sequence)}><X size={14}/></button>
                  </div>}
              </div>}
              {desk === "stock" &&
                workbench.hasTurns &&
                stockContext?.request && (
                  <details
                    key={stockContext.view}
                    className="stock-research-context"
                  >
                    <summary>
                      <span>{accepted?'Selected':'In view'} · {stockContext.request.title}</span>
                      <small>
                        {stockContext.request.symbols.slice(0, 3).join(" · ")}
                      </small>
                    </summary>
                    <div>
                      <React.Suspense
                        fallback={<p>Preparing current market brief…</p>}
                      >
                        <StockContextBrief
                          request={stockContext.request}
                          view={stockContext.view} onDraft={workbench.draft}
                        />
                      </React.Suspense>
                    </div>
                  </details>
                )}
              {selected.length > 0 && (
                <div
                  className="research-attachments"
                  aria-label="Attached news stories"
                >
                  {selected.map((article) => (
                    <div
                      className="research-file-chip research-news-chip"
                      key={article.id}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenStory(article)}
                        title={article.title}
                      >
                        {article.image && <img src={article.image} alt="" />}
                        <span>{article.title}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${article.title}`}
                        onClick={() => onRemove(article.id)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ),
        }}
      />
    </div>
  );
}
