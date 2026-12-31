import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { once } from "node:events";
import { IntelRuntimeStore } from "../src/platform/memory/server/intelRuntimeStore";
import { createWorldMemoryGraphV2Page } from "../src/platform/memory/server/worldMemoryGraphV2";
import { registerNeuralDiscoveryRoutes } from "../src/features/neural-map/server/neuralDiscoveryRoutes";
import type { WorldMemoryReadService } from "../src/platform/memory/server/worldMemoryReadService";
const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "memory-provenance-continuity-"),
);
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, "world");
const store = new IntelRuntimeStore(path.join(root, "memory.sqlite"));
const app = express();
app.use(express.json());
registerNeuralDiscoveryRoutes(app, (_q, _s, next) => next(), {
  catalog: async (input) => store.listWorldMemoryObjects(input),
} as WorldMemoryReadService);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const source = (id: string, app: string) =>
    store.ingestWorldMemoryPacket(
      {
        id,
        title: id,
        sourceApp: app,
        sourceKind: "app_data",
        text: "Synthetic retained context.",
      },
      { materializeCanonical: false },
    ).source;
  const stock = source("stock-source", "stock-desk"),
    mail = source("mail-source", "gmail");
  const entity = (id: string, label: string) =>
    store.upsertWorldMemoryObject(
      { id, kind: "entity", subtype: "person", displayLabel: label },
      { sourceId: stock.id },
    );
  const a = entity("person-a", "Donald Trump"),
    b = entity("person-b", "Other fixture person");
  store.upsertWorldMemoryObject({ ...a }, { sourceId: mail.id });
  store.upsertWorldMemoryObject({ ...b }, { sourceId: mail.id });
  store.approveWorldMemoryEntityAlias(a.id, "Trump");
  const unrelated=source('lookalike-source','stock-desk-copy');
  const unrelatedObject=store.upsertWorldMemoryObject({id:'lookalike',kind:'entity',displayLabel:'Lookalike'},{sourceId:unrelated.id});
  const scopedApps=store.listWorldMemoryObjects({provenance:{apps:['stock-desk','gmail']},limit:50}).objects;
  assert(scopedApps.some(object=>object.id===a.id));
  assert(!scopedApps.some(object=>object.id===unrelatedObject.id),'app scopes use exact producer identity, not substring matches');
  const foreign = store.upsertWorldMemoryRelation({
    sourceObjectId: a.id,
    targetObjectId: b.id,
    relationType: "mail_mentions",
    originSourceId: mail.id,
  });
  const stockEdge = store.upsertWorldMemoryRelation({
    sourceObjectId: a.id,
    targetObjectId: b.id,
    relationType: "stock_mentions",
    originSourceId: stock.id,
  });
  assert.deepEqual(
    store.listWorldMemoryObjects({
      objectIds: [a.id],
      sourceIds: [stock.id],
      provenance: { app: "gmail" },
    }).objects,
    [],
    "source IDs and app predicate must intersect on the same source receipt",
  );
  const graph = createWorldMemoryGraphV2Page(store, {
    query: "Donald Trump",
    provenance: { app: "stock-desk" },
    limit: 12,
  });
  assert(
    !graph.edges.some((edge) => edge.id === foreign.id),
    "an unrelated origin edge cannot leak through two shared entities",
  );
  assert(graph.edges.some((edge) => edge.id === stockEdge.id));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/world-memory/discovery`;
  const search = async (body: unknown) =>
    (
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    ).json();
  const result = await search({
    query: "Trump",
    provenance: { app: "stock-desk" },
  });
  assert.equal(result.records[0].id, a.id);
  assert.equal(result.records[0].basis, "entity name or alias");
  const excluded = await search({
    query: "Trump",
    sourceIds: [stock.id],
    provenance: { app: "gmail" },
  });
  assert.deepEqual(excluded.records, []);
  console.log(
    "Provenance continuity: same-receipt intersection, relation origin, neighborhood and alias discovery passed.",
  );
} finally {
  server.close();
  await once(server, "close");
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
