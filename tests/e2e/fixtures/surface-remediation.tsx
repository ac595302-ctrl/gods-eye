import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Dashboard } from "../../../src/features/stock-desk/ui/components/Dashboard";
import ModelReasoningPicker from "../../../src/features/ask-ai/ui/research/ModelReasoningPicker";
import MemorySourceFilter from "../../../src/features/neural-map/ui/MemorySourceFilter";
import PrivateGmailEvidence from "../../../src/features/neural-map/ui/PrivateGmailEvidence";
import GmailNeuralGrant from "../../../src/features/external-apps/ui/GmailNeuralGrant";
import ReaderFeedImage from "../../../src/features/article-reader/ui/ReaderFeedImage";
import GlobalFeedSocial from "../../../src/features/global-feed/ui/GlobalFeedSocial";
import QuiverSignals from "../../../src/features/stock-desk/ui/components/QuiverSignals";
import { useAppStore } from "../../../src/store/useAppStore";
import "../../../src/features/stock-desk/ui/stockDesk.css";
import "./appStyles";
(window as any).surfaceFixtureStore = useAppStore;
function Fixture() {
  const [action, setAction] = useState(""),
    [effort, setEffort] = useState("medium"),
    [symbol, setSymbol] = useState("NVDA");
  const model = {
    id: "fixture-model",
    name: "Synthetic catalog model",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    defaultEffort: "medium",
  };
  const engine = {
    id: "codex" as const,
    name: "Codex",
    installed: true,
    authenticated: true,
    models: [model],
  };
  const mode = new URLSearchParams(location.search).get("mode");
  return (
    <main
      style={{
        minHeight: "100vh",
        padding: 20,
        background: "#040d18",
        color: "#b3cad8",
      }}
    >
      <p style={{ fontSize: 11, marginBottom: 12 }}>
        Synthetic surface qualification · fixture observations, not live market
        claims
      </p>
      <output aria-label="Fixture action">{action}</output>
      {mode === "private" ? <><GmailNeuralGrant sourceId="fixture-private-source" messageId="fixture-message" contentRevision="fixture-revision" title="Synthetic private grant label"/><div style={{position:"relative",height:650}}><PrivateGmailEvidence filter={{connector:'gmail'}}/></div></> : mode === "image" ? <ReaderFeedImage image="https://cdn.example.com/feed-image.jpg" sourceUrl="https://www.example.com/story"/> : mode === "picker" ? (
        <div
          style={{
            position: "relative",
            width: "min(330px,100%)",
            marginTop: 20,
          }}
        >
          <ModelReasoningPicker
            engines={[engine]}
            engine={engine}
            model={model}
            effort={effort}
            disabled={false}
            onEffort={setEffort}
            onModel={() => {}}
            onEngine={() => {}}
            onManage={() => setAction("manage")}
            onClose={() => setAction("close")}
          />
        </div>
      ) : mode === "filter" ? (
        <MemorySourceFilter
          onApply={(filter) => setAction(JSON.stringify(filter))}
          onClose={() => {}}
        />
      ) : mode === "quiver-selection" ? (
        <>
          <button onClick={() => setSymbol("NVDA")}>Select NVDA</button>
          <button onClick={() => setSymbol("AAPL")}>Select AAPL</button>
          <QuiverSignals symbol={symbol}/>
        </>
      ) : mode === "social" ? (
        <GlobalFeedSocial
          onOpenExternalApps={() => setAction("external-apps")}
        />
      ) : (
        <Dashboard
          watchlist={["NVDA", "AAPL", "SPY"]}
          onSelectAsset={(symbol) => setAction("asset:" + symbol)}
          onResearch={(request) => setAction("question:" + request.question)}
          onSendToStrategies={(symbols) =>
            setAction("strategies:" + symbols.join(","))
          }
          onOpenTerminal={() => setAction("terminal")}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
