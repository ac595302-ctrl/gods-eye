import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IntelRuntimeStore } from "../src/platform/memory/server/intelRuntimeStore";
import { AlcoMarketStore } from "../src/features/stock-desk/server/market/store";
import { retainMarketReadEvidence } from "../src/features/stock-desk/server/market/workspaceMemory";
import {
  createWorldMemoryGraphV2Page,
  createWorldMemoryGraphEdgePage,
} from "../src/platform/memory/server/worldMemoryGraphV2";
import { NeuralResearchSources } from "../src/features/ask-ai/server/research/neuralSources";
import { connectionSupport } from "../src/features/neural-map/runtime/connectionSupport";
import { companyWikipediaPage } from "../src/features/stock-desk/shared/wikiCompanies";
import { parseFredCsv } from "../src/features/stock-desk/server/alternative-data/publicContext";
const nodes = (page: ReturnType<typeof createWorldMemoryGraphV2Page>) => [
  ...page.seedNodes,
  ...page.contextNodes,
  ...page.evidenceOnlyRecords,
];
const root = fs.mkdtempSync(path.join(os.tmpdir(), "gods-eye-remediation-"));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, "memory");
let memory = new IntelRuntimeStore(path.join(root, "memory.sqlite"));
const market = new AlcoMarketStore(path.join(root, "market.sqlite"));
try {
  assert.equal(companyWikipediaPage("AAPL"), "Apple_Inc.");
  assert.equal(companyWikipediaPage("AMD"), "Advanced_Micro_Devices");
  assert.equal(companyWikipediaPage("SPY"), null);
  assert.deepEqual(
    parseFredCsv(
      "observation_date,DGS10\n2026-10-19,4.15\n2026-10-20,.\n2026-10-21,4.12",
      "DGS10",
    ),
    [
      { date: "2026-10-19", value: 4.15 },
      { date: "2026-10-21", value: 4.12 },
    ],
  );
  const captured = retainMarketReadEvidence(
    {
      endpoint: "/alco/market/quotes?symbols=NVDA",
      data: {
        NVDA: {
          c: 217.1,
          dp: -1.2,
          marketTimestamp: 1792600000000,
          provider: "Fixture delayed feed",
          sourceQuality: "delayed",
        },
      },
    },
    market,
    memory,
  );
  const instrument = memory.getWorldMemoryObject(
    captured.instruments[0].objectId,
  )!;
  assert.equal(instrument.kind, "entity");
  assert.equal(instrument.subtype, "market_instrument");
  assert.equal(instrument.displayLabel, "NVDA");
  assert(!instrument.description.includes("not a verified listing"));
  const scope = { app: "stock-desk", topic: "NVDA" };
  const graph = createWorldMemoryGraphV2Page(memory, {
    provenance: scope,
    limit: 20,
  });
  assert(nodes(graph).some((node) => node.id === instrument.id));
  const snapshot = nodes(graph).find(
    (node) => node.id === captured.snapshotId,
  )!;
  assert.equal((snapshot.metadata!.marketView as any).quotes[0].price, 217.1);
  assert.equal(
    (snapshot.metadata!.marketView as any).quotes[0].observedAt,
    1792600000000,
  );
  assert.equal(
    (snapshot.metadata!.marketView as any).quotes[0].quality,
    "delayed",
  );
  const unscoped = new NeuralResearchSources(memory);
  assert.equal(unscoped.read(instrument.id, { provenance: scope }), null,
    "a provenance filter cannot grant access to a model without a receiving app");
  assert(!unscoped.search("NVDA", 0, { provenance: scope }).objects.some(row => row.id === instrument.id));
  const research = unscoped.forAudience("stock-desk");
  assert.equal(research.read(instrument.id, { provenance: scope })?.object.id, instrument.id);
  assert(
    research
      .search("NVDA", 0, { provenance: scope })
      .objects.some((row) => row.id === instrument.id),
  );
  assert.equal(
    research.read(instrument.id, { provenance: { app: "world-map" } }),
    null,
    "direct reads cannot escape the applied app filter",
  );
  assert.equal(
    createWorldMemoryGraphEdgePage(memory, {
      objectIds: [snapshot.id, instrument.id],
      provenance: { app: "world-map" },
      graphRevision: graph.graphRevision,
    }).edges.length,
    0,
  );
  assert.equal(
    nodes(
      createWorldMemoryGraphV2Page(memory, {
        provenance: { app: "stock-desk", topic: "sports" },
        limit: 20,
      }),
    ).length,
    0,
    "source criteria intersect instead of broadening",
  );
  assert.equal(
    connectionSupport({
      relationType: "mentions",
      confidence: 1,
      metadata: {
        basis: "explicit_snapshot_membership",
        canonicalRelationId: "fixture",
        confidenceOrigin: "supplied",
      },
    }).score,
    undefined,
    "explicit membership is not a 100% probability",
  );
  assert.throws(()=>retainMarketReadEvidence({endpoint:'/chart?symbol=BAD',data:{s:'fallback',source:'ALCO deterministic chart guardrail',c:[100,200],t:[1,2]}},market,memory),
    /No provider observation/, 'generated prices must be rejected before they can create records');
  const sourcePacket = retainMarketReadEvidence(
    {
      endpoint: "/chart?symbol=NVDA&resolution=D",
      data: {
        s: 'ok', t: [1000, 2000, 3000],
        o: [10, 11, 12],
        h: [12, 13, 14],
        l: [9, 10, 11],
        c: [11, 12, 13],
        v: [10, 20, 30],
      },
    },
    market,
    memory,
  );
  assert.deepEqual(
    (
      memory.getWorldMemoryObject(sourcePacket.snapshotId)!.metadata
        .marketView as any
    ).history.map((p: any) => p.close),
    [11, 12, 13],
  );
  const revisions = [];
  for (const [index, producer] of ["cbs-sports", "cbs-sports-nfl"].entries()) {
    const item = memory.ingestCanonicalNewsObservation({
      provider: "rss",
      producerId: producer,
      url:
        "https://www.cbssports.com/nfl/news/fixture-injury-report/?utm_source=" +
        producer,
      title: "Fixture injury report",
      summary: "Published injury update " + index,
      publisher: "CBS Sports",
      publishedAt: "2026-10-22T01:02:39Z",
      topic: "sports",
    });
    memory.reviewCanonicalNewsProjection(item.projection.id, {
      decision: "approve",
      reason: "Fixture review",
    });
    memory.promoteCanonicalNewsProjection(item.projection.id, {
      reason: "Fixture source projection",
    });
    revisions.push(item);
  }
  assert.equal(
    revisions[0].article.id,
    revisions[1].article.id,
    "two feeds retain one canonical article",
  );
  assert.notEqual(
    revisions[0].revision.id,
    revisions[1].revision.id,
    "different source bodies keep their own immutable revision",
  );
  // Old saved rows predate the revision-number presentation field. Adapt reads
  // from their immutable revision receipt rather than rewriting source history.
  (memory as any).db.prepare("UPDATE intel_world_memory_objects SET metadata_json=json_remove(metadata_json,'$.canonicalRevisionNumber') WHERE json_extract(metadata_json,'$.canonicalArticleId')=?").run(revisions[0].article.id);
  const discovered = memory.listWorldMemoryObjects({
    query: "Fixture injury report",
    limit: 50,
  });
  assert.equal(
    discovered.objects.filter((row) => row.kind === "evidence").length,
    1,
    "ordinary discovery does not count revisions as separate publications",
  );
  assert.equal(memory.listWorldMemoryObjects({query:'Fixture injury report',compactMetadata:true}).objects.find(row=>row.kind==='evidence')?.metadata.canonicalRevisionNumber,2,'old graph publication rows expose the actual immutable revision number');
  assert.equal(memory.listWorldMemoryObjects({query:'Fixture injury report',provenance:{app:'global-feed'}}).objects.filter(row=>row.kind==='evidence').length,1,'reviewed publication provenance remains filterable without changing independent promotion ownership');
  const old = (memory as any).db
    .prepare(
      "SELECT id FROM intel_world_memory_objects WHERE json_extract(metadata_json,'$.canonicalArticleId')=? AND kind='evidence'",
    )
    .all(revisions[0].article.id);
  // F-095: both revisions extend the article's one record; its ID stays the citation.
  assert.equal(old.length, 1, "two feed receipts extend one Memory record");
  assert.equal(
    memory.listWorldMemoryObjects({ objectIds: [old[0].id] }).objects.length,
    1,
    "exact-ID citations to the publication resolve",
  );
  const currentGraph = createWorldMemoryGraphV2Page(memory, {
    query: "Fixture injury report",
    limit: 50,
  });
  assert.equal(
    nodes(currentGraph).filter((row) => row.kind === "evidence").length,
    1,
    "topic-neighbor expansion does not reintroduce earlier revisions",
  );
  memory.close();
  memory = new IntelRuntimeStore(path.join(root, "memory.sqlite"));
  assert.equal(
    memory.getWorldMemoryObject(instrument.id)!.subtype,
    "market_instrument",
  );
  assert.equal(
    new NeuralResearchSources(memory).forAudience("stock-desk")
      .search("NVDA", 0, { provenance: scope })
      .objects.some((row) => row.id === instrument.id),
    true,
    "shared scope and observations survive restart",
  );
} finally {
  memory.close();
  market.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(
  "Surface remediation: source → retention → graph → scoped research → restart passed.",
);
