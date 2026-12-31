import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IntelRuntimeStore } from "../src/platform/memory/server/intelRuntimeStore";
import { NeuralResearchSources } from "../src/features/ask-ai/server/research/neuralSources";
import { ResearchService } from "../src/features/ask-ai/server/research/researchService";
import { FeedResearchSourceIndex } from "../src/features/ask-ai/server/research/feedSources";
import type {
  ResearchEngine,
  ResearchEvent,
} from "../src/shared/externalResearch";
import { EncryptedResearchConversationStore } from "../src/features/ask-ai/server/research/conversationStore";
import { createResearchConversationPersistence } from "../src/features/ask-ai/server/research/conversationAdapter";
import { runFeedWithConversation } from "../src/features/ask-ai/server/research/conversationRoutes";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neural-research-test-"));
const previousDir = process.env.GODS_EYE_WORLD_MEMORY_DIR,
  previousKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(dir, "memory");
process.env.GODS_EYE_VAULT_KEY = "synthetic-neural-research-test";
const store = new IntelRuntimeStore(path.join(dir, "runtime.sqlite")),
  feed = new FeedResearchSourceIndex(":memory:");
try {
  for (const id of ["a", "b", "quarantine", "rejected"])
    store.upsertWorldMemoryObject({
      id,
      kind: "entity",
      displayLabel: `Alpha ${id}`,
      description: `Evidence for ${id}`,
      reviewStatus: id === "rejected" ? "rejected" : "unreviewed",
      epistemicClass: "asserted_claim",
      quarantineStatus: id === "quarantine" ? "quarantined" : "clear",
    });
  store.upsertWorldMemoryRelation({
    id: "ab",
    sourceObjectId: "a",
    targetObjectId: "b",
    relationType: "linked_to",
    status: "draft",
    epistemicStatus: "asserted",
    validationStatus: "valid",
    quarantineStatus: "clear",
    evidence: [{ text: "Recorded support" }],
  });
  store.upsertWorldMemoryRelation({
    id: "aq",
    sourceObjectId: "a",
    targetObjectId: "quarantine",
    relationType: "linked_to",
    status: "verified",
    epistemicStatus: "asserted",
    validationStatus: "valid",
    quarantineStatus: "clear",
  });
  const sources = new NeuralResearchSources(store);
  assert.deepEqual(
    new Set(sources.search("Alpha", 0, {}).objects.map((item) => item.id)),
    new Set(["a", "b"]),
  );
  assert.equal(
    sources.search("Alpha", 0, { sourceIds: [] }).objects.length,
    0,
    "empty isolated scope never expands to all memory",
  );
  assert.equal(
    sources.read("a", { sourceIds: ["unrelated-source"] }),
    null,
    "source filter applies to exact object reads",
  );
  const read = sources.read("a", {})!;
  assert.deepEqual(
    read.relations.map((item) => item.id),
    ["ab"],
  );
  assert.equal(read.peers.length, 2);
  assert.equal(sources.read("quarantine", {}), null);
  assert.equal(sources.read("rejected", {}), null);
  const chats = createResearchConversationPersistence(
    new EncryptedResearchConversationStore(path.join(dir, "chats.json")),
  );
  const project = chats.createProject("Memory", "Neural Map"),
    chat = chats.createConversation(project.id, "Trace Alpha");
  const engine: ResearchEngine = {
    id: "codex",
    login: async () => ({ status: "unsupported" }),
    dispose: async () => {},
    status: async () => ({
      id: "codex",
      installed: true,
      authenticated: true,
      models: [{ id: "fixture", name: "Fixture", efforts: [] }],
    }),
    run: async (input) => {
      assert.ok(input.tools.some((tool) => tool.name === "neural_search"));
      assert.match(input.prompt, /independent of the displayed graph/);
      assert.match(input.prompt, /2277/);assert.match(input.prompt, /never call it the entire displayed chart/);
      const directSample=await input.callTool("neural_read",{id:"a"}) as any;assert.equal(directSample.object.id,"a","current displayed sample IDs can be read without broad search");
      assert.doesNotMatch(input.prompt, /NEURAL MAP INTERACTIVE INVESTIGATION/,'Native visual brief is not duplicated in the question/context channel');
      assert.match(input.developerInstructions||'', /NEURAL MAP INTERACTIVE INVESTIGATION/,'feature instructions reach the native developer-instruction channel, not just user prose');
      assert.doesNotMatch(input.developerInstructions||'', /GLOBAL FEED INTERACTIVE INVESTIGATION/);
      assert.match(input.developerInstructions||'',/COHESIVE VISUAL ANSWER/);
      const found = (await input.callTool("neural_search", {
        query: "Alpha",
      })) as any;
      assert.equal(found.objects.length, 2);
      const record = (await input.callTool("neural_read", { id: "a" })) as any;
      assert.equal(record.relations[0].status, "draft");
      assert.equal(record.relations[0].confidence,undefined,"legacy graph weight must not reach the model as an assessment");
      assert.equal(record.relations[0].assessment.state,"unassessed");
      assert.equal(
        record.relations[0].evidence.includes("Recorded support"),
        true,
      );
      assert.ok(
        ((await input.callTool("neural_read", { id: "quarantine" })) as any)
          .error,
      );
      assert.ok(
        (
          (await input.callTool("neural_search", {
            query: "Alpha",
            objectIds: ["quarantine"],
          })) as any
        ).error,
        "unknown fields cannot change policy",
      );
      input.session?.onThreadId("synthetic-memory-thread");
      return `Alpha has a recorded draft connection, not causal proof [${record.object.citationId}].`;
    },
  };
  const service = new ResearchService({
    engines: [engine],
    feedSources: feed,
    neuralSources: sources,
    scope: () => ({
      gmail: { granted: false, labelIds: [] },
      x: { granted: false },
    }),
    policyBinding: () => "",
    invoke: async () => {
      throw new Error("No accounts in this test");
    },
  });
  const events: ResearchEvent[] = [];
  await runFeedWithConversation(
    chats,
    service,
    {
      conversationId: chat.id,
      requestKey: crypto.randomUUID(),
      engine: "codex",
      model: "fixture",
      surface: "neural",
      sceneMode: "reconstruct",
      contextKey:'neural:fixture',
      neuralScope: {storyFocus:{clusterId:"current-story",leadObjectId:"a",isolated:true},focusedClusterId:"current-story",viewClusters:[{id:"current-story",nodeIds:["a","b"],basis:"structural",method:"weighted-community",edgeCount:1,density:1}],viewSnapshot:{nodeCount:2277,linkCount:3263,graphRevision:20563,hasMore:true,nodeIds:["a"]}},
      selectedIds: [],
      question: "What connects Alpha?",
    },
    (event) => events.push(event),
    new AbortController().signal,
  );
  assert.ok(
    events.some(
      (event) => event.type === "completed" && event.state === "completed",
    ),
  );
  const reopened = createResearchConversationPersistence(
    new EncryptedResearchConversationStore(path.join(dir, "chats.json")),
  ).getConversation(chat.id);
  assert.equal(reopened.turns[0].citations[0].provider, "memory");
  const projected=events.filter(event=>event.type==='view').at(-1);
  assert.ok(projected?.type==='view');
  assert.deepEqual(projected.view.nodes.map(node=>node.id).sort(),['a','b']);
  assert.deepEqual(projected.view.edges.map(edge=>edge.id),['ab']);
  assert.match(projected.view.nodes[0].status,/unreviewed/);
  assert.match(projected.view.edges[0].status,/draft/);
  assert.deepEqual(reopened.turns[0].view,projected.view,'qualified display data survives encrypted conversation reload');
  assert.equal(reopened.turns[0].contextKey,'neural:fixture');
  assert.deepEqual(reopened.nativeEngines, ["codex"]);
  assert.throws(() =>
    service.readNeuralCitation({ id: "a", scope: { sourceIds: [] } }),
  );
  assert.equal(
    service.readNeuralCitation({ id: "a", scope: {} }).object.id,
    "a",
  );
  console.log(
    "Neural research: canonical policy, empty/source-scoped isolation, eligible neighbors, citation validation and encrypted native chat persistence passed.",
  );
} finally {
  store.close();
  feed.close();
  if (previousDir === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
  else process.env.GODS_EYE_WORLD_MEMORY_DIR = previousDir;
  if (previousKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = previousKey;
  fs.rmSync(dir, { recursive: true, force: true });
}
