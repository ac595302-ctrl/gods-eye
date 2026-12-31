import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from "node:stream";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ResearchEngineRun, ResearchTool } from "../src/shared/externalResearch";
import type { ResearchMessageUpdate } from "../src/shared/researchMessages";
import { createOpenCodeResearchEngine, OpenCodeResearchError } from "../src/features/ask-ai/server/research/opencodeEngine";
import { ENGINE_TOOLS } from "../src/features/ask-ai/server/research/engineTools";
import { OpenCodeTurnReader, openCodeFailureCode, openCodeRetryVerdict, timeOfDay } from "../src/features/ask-ai/server/research/opencodeTurn";
import { OpenCodeCatalogue } from "../src/features/ask-ai/server/research/opencodeCatalogue";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "opencode-engine-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
/** A folder that already holds a list of models, as after the first start. */
function catalogueFolder(listed = true) {
  const folder = path.join(scratch, `catalogue-${++folders}`);
  mkdirSync(path.join(folder, "opencode"), { recursive: true });
  if (listed) writeFileSync(path.join(folder, "opencode", "models.json"), "{\"paper\":{}}");
  return folder;
}

const encoder = new TextEncoder();
const toolDefinitions: ResearchTool[] = [
  {
    name: "research_search",
    description: "Search the scoped external sources.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "research_read",
    description: "Read a scoped source result.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

function providerPayload(connected: string[]) {
  return {
    providers: [
      {
        id: "paper",
        name: "Paper Provider",
        models: {
          "reasoning-model": {
            id: "reasoning-model",
            name: "Reasoning Model",
            variants: { low: { title: "Low" }, high: { title: "High" } },
            defaultVariant: "high",
          },
          "no-variants": { id: "no-variants", name: "No Variants" },
        },
      },
      {
        id: "unconnected",
        name: "Not Connected",
        models: { hidden: { id: "hidden", name: "Hidden Model", variants: { pretend: {} } } },
      },
    ].filter((provider) => connected.includes(provider.id)),
    default: { paper: "reasoning-model" },
  };
}

class FakeOpenCode {
  connected: string[];
  readonly children: Array<ChildProcess & { stopped?: boolean }> = [];
  readonly configs: Array<Record<string, unknown>> = [];
  readonly processOptions: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv; cwd?: string }> = [];
  readonly requests: Array<{ method: string; path: string; body?: Record<string, unknown>; headers?: Headers }> = [];
  readonly sessions = new Set<string>();
  readonly directories = new Map<string, string>();
  readonly onPrompt?: (request: {
    body: Record<string, unknown>;
    signal?: AbortSignal | null;
    config: Record<string, unknown>;
    harness: FakeOpenCode;
  }) => Promise<Response>;
  readonly providerError?: boolean;
  providers?: () => unknown;
  /** Sends one event of the running session. */
  emit: (event: Record<string, unknown>) => void = () => undefined;
  private sequence = 0;

  constructor(options: {
    connected?: string[];
    onPrompt?: FakeOpenCode["onPrompt"];
    providerError?: boolean;
  } = {}) {
    this.connected = options.connected ?? [];
    this.onPrompt = options.onPrompt;
    this.providerError = options.providerError;
  }

  spawn = (command: string, args: string[], options: SpawnOptions): ChildProcess => {
    const env = options.env as NodeJS.ProcessEnv;
    this.processOptions.push({ command, args, env, cwd: options.cwd as string });
    const config = JSON.parse(readFileSync(`${env.OPENCODE_CONFIG_DIR}/opencode.json`, "utf8")) as Record<string, unknown>;
    this.configs.push(config);
    // OpenCode installs its 200 MB plugin SDK into a config folder unless every declared package is already in its lock.
    for (const folder of [env.OPENCODE_CONFIG_DIR, `${env.XDG_CONFIG_HOME}/opencode`]) {
      const declared = JSON.parse(readFileSync(`${folder}/package.json`, "utf8")).dependencies;
      const locked = JSON.parse(readFileSync(`${folder}/package-lock.json`, "utf8")).packages[""].dependencies;
      assert.ok(declared["@opencode-ai/plugin"] && existsSync(`${folder}/node_modules`), "the plugin SDK looks installed before OpenCode starts");
      assert.deepEqual(locked, declared);
    }
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stderr: PassThrough;
      killed: boolean;
      kill(signal?: NodeJS.Signals | number): boolean;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.kill = (_signal) => {
      if (child.killed) return true;
      child.killed = true;
      child.emit("exit", 0, "SIGTERM");
      return true;
    };
    this.children.push(child as unknown as ChildProcess & { stopped?: boolean });
    queueMicrotask(() => child.stdout.write(`OpenCode server listening at http://127.0.0.1:${41_000 + this.sequence++}\n`));
    return child as unknown as ChildProcess;
  };

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "127.0.0.1", "engine API traffic must stay on loopback");
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    const headers = new Headers(init.headers);
    this.requests.push({ method, path: url.pathname, body, headers });
    if (url.pathname === "/global/health") return Response.json({ healthy: true, version: "1.18.30" });
    if (url.pathname === "/provider") throw new Error("the 8.6 MB list of every known provider is never read");
    if (url.pathname === "/config/providers") {
      if (this.providerError) return new Response("failed", { status: 503 });
      return Response.json(this.providers?.() ?? providerPayload(this.connected));
    }
    if (url.pathname === "/provider/auth") {
      return Response.json({
        paper: [
          { type: "oauth", label: "Sign in with OAuth" },
          { type: "api", label: "Enter an API key" },
        ],
        unconnected: [{ type: "api", label: "Manual key only" }],
      });
    }
    if (url.pathname === "/provider/paper/oauth/authorize") {
      return Response.json({ url: "https://accounts.example.test/authorize?client=opencode", method: "code", instructions: "Sign in, then paste the returned code." });
    }
    if (url.pathname === "/provider/paper/oauth/callback") {
      assert.deepEqual(body, { method: 0, code: "one-time-code" });
      this.connected = ["paper"];
      return Response.json(true);
    }
    if (url.pathname === "/session" && method === "POST") {
      const sessionId = `session-${this.sessions.size + 1}`;
      this.sessions.add(sessionId);
      this.directories.set(sessionId, this.processOptions.at(-1)!.cwd!);
      return Response.json({ id: sessionId, title: "External research", directory: this.directories.get(sessionId) });
    }
    if (url.pathname === "/event") {
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => { this.emit = (event) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); },
      });
      return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
    }
    const messageMatch = url.pathname.match(/^\/session\/([^/]+)\/message$/);
    if (messageMatch && method === "POST") {
      if (!this.onPrompt) return Response.json({ info: { role: "assistant" }, parts: [{ type: "text", text: "Verified answer" }] });
      return this.onPrompt({ body: body ?? {}, signal: init.signal, config: this.configs.at(-1)!, harness: this });
    }
    const abortMatch = url.pathname.match(/^\/session\/([^/]+)\/abort$/);
    if (abortMatch && method === "POST") return Response.json(true);
    const summarizeMatch = url.pathname.match(/^\/session\/([^/]+)\/summarize$/);
    if (summarizeMatch && method === 'POST') { assert.deepEqual(body, { providerID: 'paper', modelID: 'reasoning-model' }); return Response.json(true); }
    const deleteMatch = url.pathname.match(/^\/session\/([^/]+)$/);
    if (deleteMatch && method === 'GET') return Response.json({ id: deleteMatch[1], directory: this.directories.get(deleteMatch[1]) });
    if (deleteMatch && method === "DELETE") {
      this.sessions.delete(decodeURIComponent(deleteMatch[1]));
      return Response.json(true);
    }
    return new Response("not found", { status: 404 });
  };

  engineOptions() {
    return {
      process: {
        spawn: this.spawn,
        env: {
          HOME: "/Users/research-user",
          XDG_DATA_HOME: "/Users/research-user/.local/share",
          PATH: "/usr/bin:/bin",
          OPENAI_API_KEY: "must-not-be-inherited",
          OPENCODE_CONFIG_DIR: "/untrusted/user/config",
          OPENCODE_SERVER_PASSWORD: "untrusted-password",
          OPENCODE_DATA_DIR: "/ignored-by-opencode/version-1.18.30",
        },
      },
      fetch: this.fetch,
      catalogueRoot: catalogueFolder(),
      startupTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
      runTimeoutMs: 2_000,
    };
  }
}

function testRun(overrides: Partial<ResearchEngineRun> = {}): ResearchEngineRun {
  return {
    model: "paper/reasoning-model",
    effort: "high",
    prompt: "Research this question using only scoped tools.",
    tools: toolDefinitions,
    signal: new AbortController().signal,
    callTool: async (name, input) => ({ name, input, items: ["source"] }),
    onText: () => undefined,
    ...overrides,
  };
}

{
  const root = mkdtempSync(path.join(os.tmpdir(), 'research-native-opencode-'));
  const harness = new FakeOpenCode({ connected: ['paper'] });
  const engine = createOpenCodeResearchEngine({ ...harness.engineOptions(), sessionRoot: root });
  let threadId: string | undefined;
  const native = { key: '79554cdd-d71d-4c58-b305-22162cb89d55', onThreadId: (id: string) => { threadId = id; } };
  try {
    assert.equal(await engine.run(testRun({ session: native })), 'Verified answer');
    assert.ok(threadId);
    const cwd = harness.processOptions.at(-1)!.cwd!;
    assert.ok(existsSync(cwd));
    assert.equal(harness.sessions.size, 1, 'saved native session is retained');
    assert.equal(await engine.run(testRun({ session: { ...native, threadId } })), 'Verified answer');
    assert.equal(harness.processOptions.at(-1)!.cwd, cwd);
    assert.equal(harness.requests.filter(request => request.path === '/session' && request.method === 'POST').length, 1);
    await engine.compact!({ ...native, threadId }, new AbortController().signal, { model: 'paper/reasoning-model' });
    assert.ok(harness.requests.some(request => request.path.endsWith('/summarize')));
    assert.equal(harness.requests.some(request => request.method === 'DELETE'), false);
    harness.directories.set(threadId!, '/foreign/workspace');
    await assert.rejects(engine.run(testRun({ session: { ...native, threadId } })), /could not complete safely|workspace/i);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

{
  const harness = new FakeOpenCode();
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  const status = await engine.status();
  assert.equal(status.installed, true);
  assert.equal(status.authenticated, false);
  assert.deepEqual(status.models, [], "models from unconnected providers must not appear available");
  assert.deepEqual(status.providers?.map((provider) => [provider.id, provider.name, provider.connected]), [
    ["paper", "Paper", false],
    ["unconnected", "Unconnected", false],
  ]);
  assert.deepEqual(status.providers?.[0].loginMethods, [
    { index: 0, label: "Sign in with OAuth", type: "oauth" },
    { index: 1, label: "Enter an API key", type: "api" },
  ]);

  const started = await engine.login({ provider: "paper", method: 0 });
  assert.equal(started.status, "pending");
  assert.equal(started.url, "https://accounts.example.test/authorize?client=opencode");
  assert.ok(started.loginId);
  assert.ok(harness.requests.some((request) => request.path === "/provider/paper/oauth/authorize" && request.method === "POST"));
  const completed = await engine.login({ loginId: started.loginId, code: "one-time-code" });
  assert.equal(completed.status, "completed");
  assert.ok(harness.requests.some((request) => request.path === "/provider/paper/oauth/callback"));

  const authenticated = await engine.status();
  assert.equal(authenticated.authenticated, true);
  assert.deepEqual(authenticated.models.map((model) => model.id), ["paper/no-variants", "paper/reasoning-model"]);
  const reasoning = authenticated.models.find((model) => model.id === "paper/reasoning-model");
  assert.deepEqual(reasoning?.efforts, ["low", "high"], "efforts must come from OpenCode's actual model variants");
  assert.equal(reasoning?.defaultEffort, "high");
  assert.deepEqual(authenticated.models.find((model) => model.id === "paper/no-variants")?.efforts, []);
  const disconnected = await engine.setEnabled(false);
  assert.equal(disconnected.disabled, true, "disconnect is app-local and reported separately from native provider authentication");
  assert.equal(disconnected.authenticated, true, "the adapter does not pretend shared native credentials were deleted");
  const processCount = harness.children.length;
  await assert.rejects(engine.run(testRun()), /disconnected in this app/);
  assert.equal(harness.children.length, processCount, "disabled engines do not start a run process");
  assert.equal((await engine.setEnabled(true)).disabled, false, "app-local reconnect restores access");
  await engine.dispose();
  assert.ok(harness.children.every((child) => child.killed));
}

{
  let onTextChunks: string[] = [];
  let actualToolInput: unknown;
  let discoveredTools: string[] = [];
  const harness = new FakeOpenCode({
    connected: ["paper"],
    onPrompt: async ({ body, signal, config, harness }) => {
      assert.deepEqual(body.model, { providerID: "paper", modelID: "reasoning-model" });
      assert.equal(body.variant, "high");
      assert.equal(body.agent, "external-research");
      const imagePart = (body.parts as Array<Record<string, unknown>>)[1];
      assert.deepEqual(imagePart, { type: 'file', mime: 'image/png', filename: 'picture.png', url: 'data:image/png;base64,iVBORw0KGgo=' });
      assert.deepEqual((body.parts as Array<Record<string, unknown>>).slice(2), [
        { type: 'file', mime: 'image/jpeg', filename: 'clip.mp4-frame-1.jpg', url: 'data:image/jpeg;base64,Ymx1ZQ==' },
        { type: 'file', mime: 'audio/wav', filename: 'clip.mp4-audio.wav', url: 'data:audio/wav;base64,c291bmQ=' },
      ]);
      assert.deepEqual(Object.keys(body.tools ?? {}), ["godseye_research_search", "godseye_research_read"]);
      assert.equal(body.system, "Answer in one sentence.", "the app's instructions reach the model");
      harness.emit({ type: "message.updated", properties: { sessionID: "session-1", info: { id: "question", sessionID: "session-1", role: "user" } } });
      harness.emit({ type: "message.part.updated", properties: { sessionID: "session-1", part: { id: "asked", messageID: "question", sessionID: "session-1", type: "text", text: "Research this question" } } });
      harness.emit({ type: "message.updated", properties: { sessionID: "session-1", info: { id: "reply", sessionID: "session-1", role: "assistant" } } });
      harness.emit({ type: "message.part.updated", properties: { sessionID: "session-1", part: { id: "text-1", messageID: "reply", sessionID: "session-1", type: "text", text: "" } } });
      harness.emit({ type: "message.part.delta", properties: { sessionID: "session-1", messageID: "reply", partID: "text-1", field: "text", delta: "Verified " } });

      const mcp = (config.mcp as Record<string, { url: string; headers: Record<string, string> }>).godseye;
      const transport = new StreamableHTTPClientTransport(new URL(mcp.url), {
        requestInit: { headers: mcp.headers },
      });
      const client = new Client({ name: "opencode-adapter-test", version: "1.0.0" });
      await client.connect(transport);
      const list = await client.listTools();
      discoveredTools = list.tools.map((tool) => tool.name).sort();
      const called = await client.callTool({ name: "research_search", arguments: { query: "recent evidence" } });
      assert.equal(called.isError, undefined);
      const returnedContent = (called as unknown as { content?: Array<{ text?: unknown }> }).content;
      assert.match(String(returnedContent?.[0]?.text), /source-1/);
      await client.close();

      const permission = config.permission as Record<string, string>;
      const globalTools = config.tools as Record<string, boolean>;
      const agent = (config.agent as Record<string, Record<string, unknown>>)["external-research"];
      assert.equal(permission["*"], "deny");
      assert.equal(permission.godseye_research_search, "allow");
      assert.equal(permission.godseye_research_read, "allow");
      assert.equal(globalTools["*"], false);
      assert.deepEqual(Object.keys(config.mcp as object), ["godseye"], "the run config must contain no inherited MCP servers");
      assert.equal((agent.tools as Record<string, boolean>)["*"], false);

      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(onTextChunks, ["Verified "], "the answer is shown while it is written, and the question is not part of it");
      assert.equal(signal?.aborted, false);
      return Response.json({ info: { role: "assistant", time: { completed: Date.now() } }, parts: [{ id: "text-1", type: "text", text: "Verified answer" }] });
    },
  });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  const messages: ResearchMessageUpdate[] = [];
  const answer = await engine.run(testRun({
    developerInstructions: "Answer in one sentence.",
    onMessage: (update) => messages.push(update),
    attachments: [
      { id: 'image-fixture', name: 'picture.png', mime: 'image/png', size: 8, kind: 'image', data: Buffer.from('89504e470d0a1a0a', 'hex') },
      { id: 'video-fixture', name: 'clip.mp4', mime: 'video/mp4', size: 8, kind: 'video', frames: [{ data: Buffer.from('blue'), mime: 'image/jpeg', label: 'Synthetic blue frame' }], audio: Buffer.from('sound') },
    ],
    onText: (text) => onTextChunks.push(text),
    callTool: async (name, input) => {
      assert.equal(name, "research_search");
      actualToolInput = input;
      return { sources: [{ id: "source-1", title: "Evidence" }] };
    },
  }));
  assert.equal(answer, "Verified answer");
  assert.deepEqual(onTextChunks, ["Verified ", "answer"], "what the events had not sent comes with the finished message");
  assert.deepEqual(messages, [
    { type: "message_delta", id: "text-1", kind: "assistant", text: "Verified " },
    { type: "message", message: { id: "text-1", kind: "assistant", text: "Verified answer", state: "completed", phase: "final_answer" } },
  ]);
  assert.deepEqual(discoveredTools, ["research_read", "research_search"], "MCP must expose only the supplied read tools");
  assert.deepEqual(actualToolInput, { query: "recent evidence" });
  assert.equal(harness.sessions.size, 0, "run sessions are deleted after completion");
  assert.equal(harness.children.length, 1);
  assert.equal(harness.children[0].killed, true, "the disposable run server is stopped after completion");

  assert.equal(harness.configs.length, 1);
  const child = harness.processOptions[0];
  assert.equal(child.command, "opencode", "the executable is resolved portably through PATH");
  assert.deepEqual(child.args, ["serve", "--hostname", "127.0.0.1", "--port", "0", "--pure"]);
  assert.ok(child.env.HOME?.includes("godseye-opencode-"), "OpenCode runs with a private HOME");
  assert.equal(child.env.XDG_CONFIG_HOME, `${child.env.HOME}/xdg-config`, "OpenCode config and user MCP/plugin roots are isolated");
  assert.ok(child.env.XDG_CACHE_HOME?.startsWith(scratch), "the list of models is kept between servers");
  assert.equal(child.env.XDG_DATA_HOME, "/Users/research-user/.local/share", "native auth discovery uses the verified OpenCode data home");
  assert.equal(child.env.OPENCODE_DATA_DIR, undefined, "the unsupported OPENCODE_DATA_DIR variable is not relied upon");
  assert.equal(child.env.OPENAI_API_KEY, undefined, "provider API keys are not inherited from the app process");
  assert.notEqual(child.env.OPENCODE_SERVER_PASSWORD, "untrusted-password", "server Basic Auth uses a fresh private secret");
  assert.notEqual(child.env.OPENCODE_CONFIG_DIR, "/untrusted/user/config", "the user's MCP/plugin/config directory is not inherited");
  await engine.dispose();
}

{
  let messageStarted!: () => void;
  const started = new Promise<void>((resolve) => { messageStarted = resolve; });
  const harness = new FakeOpenCode({
    connected: ["paper"],
    onPrompt: async ({ signal }) => new Promise<Response>((_resolve, reject) => {
      messageStarted();
      signal?.addEventListener("abort", () => reject(signal.reason ?? new Error("cancelled")), { once: true });
    }),
  });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  const controller = new AbortController();
  let onTextCalled = false;
  const running = engine.run(testRun({ signal: controller.signal, onText: () => { onTextCalled = true; } }));
  await started;
  controller.abort(new Error("user cancelled"));
  await assert.rejects(running, /cancel/i);
  assert.ok(harness.requests.some((request) => request.path.endsWith("/abort") && request.method === "POST"), "cancellation calls OpenCode's native session abort endpoint");
  assert.ok(harness.requests.some((request) => request.method === "DELETE" && request.path.startsWith("/session/")), "cancellation deletes its disposable session");
  assert.equal(onTextCalled, false, "cancelled, unverified text is never exposed");
  assert.equal(harness.children[0].killed, true, "cancellation tears down the disposable child process");
  await engine.dispose();
}

{
  const harness = new FakeOpenCode({ providerError: true });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  const status = await engine.status();
  assert.equal(status.installed, true);
  assert.equal(status.authenticated, false);
  assert.match(status.error ?? "", /HTTP 503/);
  assert.deepEqual(status.models, []);
  await engine.dispose();
}

{
  const harness = new FakeOpenCode({
    connected: ["paper"],
    onPrompt: async () => Response.json({
      info: { role: "assistant", error: { name: "ProviderAuthError", data: { message: "token=must-not-leak" } } },
      parts: [],
    }),
  });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  let deliveredText = false;
  await assert.rejects(engine.run(testRun({ onText: () => { deliveredText = true; } })), (error: unknown) => error instanceof OpenCodeResearchError && error.code === "not_signed_in" && !error.message.includes("must-not-leak"));
  assert.equal(deliveredText, false, "assistant errors are rejected before text is exposed");
  await engine.dispose();
}

{
  const harness = new FakeOpenCode({
    connected: ["paper"],
    onPrompt: async () => Response.json({
      info: {
        role: "assistant",
        error: {
          name: "APIError",
          data: {
            statusCode: 403,
            message: "OpenCode's free tier can only be used from within OpenCode",
            responseBody: "secret-provider-response-must-not-leak",
            responseHeaders: { authorization: "Bearer secret-token-must-not-leak" },
          },
        },
      },
      parts: [],
    }),
  });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  let deliveredText = false;
  await assert.rejects(engine.run(testRun({ onText: () => { deliveredText = true; } })), (error: unknown) => {
    assert.ok(error instanceof OpenCodeResearchError);
    assert.equal(error.code, "provider_policy_restricted");
    assert.match(error.message, /free tier allows requests only from the OpenCode app \(HTTP 403\)/);
    assert.doesNotMatch(`${error.name} ${error.message}`, /secret-provider-response|secret-token/);
    return true;
  });
  assert.equal(deliveredText, false, "provider policy failures never expose assistant text");
  await engine.dispose();
}

{
  const harness = new FakeOpenCode({
    connected: ["paper"],
    onPrompt: async ({ body, config }) => {
      assert.deepEqual(body.tools, {}, "chat-only turn sends no native tool definitions");
      assert.equal(Object.hasOwn(config, "mcp"), false, "chat-only turn creates no MCP bridge");
      assert.deepEqual((config.permission as Record<string, string>), { "*": "deny" });
      return Response.json({ info: { role: "assistant" }, parts: [{ type: "text", text: "Verified answer" }] });
    },
  });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  let callbackCalls = 0;
  assert.equal(await engine.run(testRun({ tools: [], callTool: async () => { callbackCalls++; return {}; } })), "Verified answer");
  assert.equal(callbackCalls, 0, "chat-only turn does not invoke external callbacks");
  await engine.dispose();
}

{
  const harness = new FakeOpenCode({ connected: ['paper'], onPrompt: async ({ config }) => {
    const nativePermission = config.permission as Record<string, string>;
    assert.equal(nativePermission.godseye_feed_search, 'allow');
    assert.equal(nativePermission.godseye_feed_read, 'allow');
    assert.equal(nativePermission.godseye_research_search, undefined, 'news tools do not silently enable account tools');
    return Response.json({ info: { role: 'assistant', time: { completed: Date.now() } }, parts: [{ type: 'text', text: 'Verified answer' }] });
  } });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  try {
    assert.equal(await engine.run(testRun({ tools: ['feed_search', 'feed_read'].map(name => ({ name, description: 'Scoped news', inputSchema: { type: 'object' } })) })), 'Verified answer');
  } finally { await engine.dispose(); }
}

{
  // Every God's Eye tool is accepted: the OpenCode view offers memory_search and memory_read on each turn, and the engine
  // once refused both, so no message was ever answered (owner, 19 Dec 2026).
  const harness = new FakeOpenCode({ connected: ['paper'], onPrompt: async () => Response.json({ info: { role: 'assistant', time: { completed: Date.now() } }, parts: [{ type: 'text', text: 'Verified answer' }] }) });
  const engine = createOpenCodeResearchEngine(harness.engineOptions());
  try {
    assert.equal(await engine.run(testRun({ tools: [...ENGINE_TOOLS].map(name => ({ name, description: name, inputSchema: { type: 'object' } })) })), 'Verified answer');
    await assert.rejects(engine.run(testRun({ tools: [{ name: 'shell', description: 'Run a command', inputSchema: { type: 'object' } }] })), /does not offer/);
  } finally { await engine.dispose(); }
}

{
  // The status server goes a moment after its last use; a sign-in in progress keeps it, and the next read starts it again.
  const harness = new FakeOpenCode({ connected: ['paper'] });
  const engine = createOpenCodeResearchEngine({ ...harness.engineOptions(), controlIdleMs: 20 });
  const gone = async (index: number) => { for (let tries = 0; tries < 100 && !harness.children[index].killed; tries++) await new Promise((done) => setTimeout(done, 5)); return harness.children[index].killed; };
  try {
    await Promise.all([engine.status(), engine.status()]);
    assert.equal(harness.children.length, 1, 'two reads share one server');
    assert.equal(await gone(0), true, 'an idle status server is stopped');
    assert.equal((await engine.status()).authenticated, true);
    assert.equal(harness.children.length, 2);
    assert.equal(await gone(1), true);
    harness.connected = [];
    const login = await engine.login({ provider: 'paper', method: 0 });
    assert.equal(login.status, 'pending');
    await new Promise((done) => setTimeout(done, 80));
    assert.equal(harness.children[2].killed, false, 'the sign-in can still be completed');
    await engine.cancelLogin?.();
    assert.equal(await gone(2), true, 'a cancelled sign-in releases it');
  } finally { await engine.dispose(); }
}

{
  // Owner, 20 Dec 2026: "opencode has no reply". OpenCode repeats a refused request for ever and says so only in an
  // event, so the chat stayed on "Working". The turn now ends with the reason.
  const cases = [
    { message: "Upstream request failed: Model is unavailable.", next: 0, tries: 2, code: "model_unavailable", says: /does not offer this model now/ },
    { message: "Provider returned error: secret-account-name", next: 0, tries: 4, code: "provider_busy", says: /did not answer after several tries/ },
    { message: "Free usage limit reached. Subscribe at https://example.test/secret", next: 3 * 3_600_000, tries: 1, code: "free_limit", says: /free models reached their limit until (?:\w{3} )?\d\d:\d\d/ },
    { message: "Rate limit exceeded for this model", next: 3 * 3_600_000, tries: 1, code: "rate_limited", says: /limit for this model is reached until (?:\w{3} )?\d\d:\d\d/ },
  ];
  for (const refused of cases) {
    const harness = new FakeOpenCode({
      connected: ["paper"],
      onPrompt: async ({ signal, harness }) => {
        for (let attempt = 1; attempt <= refused.tries; attempt++) harness.emit({ type: "session.status", properties: { sessionID: "session-1",
          status: { type: "retry", attempt, message: refused.message, next: Date.now() + (refused.next || 2_000) } } });
        return new Promise<Response>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
      },
    });
    const engine = createOpenCodeResearchEngine(harness.engineOptions());
    const retries: number[] = [];
    await assert.rejects(engine.run(testRun({ onRetry: (retry) => retries.push(retry.attempt) })), (error: unknown) => {
      assert.ok(error instanceof OpenCodeResearchError, String(error));
      assert.equal(error.code, refused.code);
      assert.match(error.message, refused.says);
      assert.doesNotMatch(error.message, /secret/);
      return true;
    });
    assert.deepEqual(retries, Array.from({ length: refused.tries - 1 }, (_, index) => index + 1), "each try before the last is told");
    assert.ok(harness.requests.some((request) => request.path.endsWith("/abort")), "OpenCode stops asking");
    await engine.dispose();
  }
}

{
  // What a new chat starts on: a model that answered here, then free ones, then the rest. A limited one goes last.
  const model = (id: string, extra: Record<string, unknown> = {}) => [id, { id, name: id, status: "active", capabilities: { toolcall: true, output: { text: true } }, cost: { input: 1, output: 2 }, ...extra }];
  const free = { input: 0, output: 0 };
  const harness = new FakeOpenCode({
    connected: ["opencode", "openrouter"],
    onPrompt: async ({ body, signal, harness }) => {
      if ((body.model as { modelID: string }).modelID !== "maker/talk:free") {
        harness.emit({ type: "session.status", properties: { sessionID: Array.from(harness.sessions).at(-1), status: { type: "retry", attempt: 1, message: "Free usage limit reached", next: Date.now() + 3_600_000 } } });
        return new Promise<Response>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
      }
      return Response.json({ info: { role: "assistant" }, parts: [{ type: "text", text: "Hello" }] });
    },
  });
  harness.providers = () => ({ providers: [
    { id: "openrouter", name: "OpenRouter", models: Object.fromEntries([
      model("maker/paid"), model("maker/talk:free", { name: "Talk (free)", cost: free, release_date: "2026-01-01" }),
      model("openrouter/auto", { cost: free }), model("maker/picture", { capabilities: { toolcall: true, output: { text: false } } }),
      model("maker/no-tools", { capabilities: { toolcall: false, output: { text: true } } }), model("maker/old", { status: "deprecated" }),
    ]) },
    { id: "opencode", name: "OpenCode", models: Object.fromEntries([
      model("older-free", { name: "Older Free", cost: free, release_date: "2026-03-01" }), model("newer-free", { name: "Newer Free", cost: free, release_date: "2026-12-01" }),
      model("trial-free", { name: "Trial Free", cost: free, status: "beta", release_date: "2026-12-10" }),
    ]) },
  ] });
  const options = { ...harness.engineOptions(), controlIdleMs: 10_000 };
  const engine = createOpenCodeResearchEngine(options);
  try {
    const order = async () => (await engine.status()).models.map((entry) => entry.id);
    const paid = ["openrouter/maker/paid", "openrouter/openrouter/auto"];
    assert.deepEqual(await order(), ["opencode/newer-free", "opencode/older-free", "opencode/trial-free", "openrouter/maker/talk:free", ...paid]);
    const first = (await engine.status()).models[3];
    assert.deepEqual([first.name, first.provider, first.free], ["Talk", "OpenRouter", true]);
    assert.equal((await engine.status()).models.at(-1)!.free, undefined, "a router bills the model it picks");
    assert.equal(await engine.run(testRun({ model: "openrouter/maker/talk:free", effort: undefined, tools: [] })), "Hello");
    assert.equal((await order())[0], "openrouter/maker/talk:free", "a model that answered comes first");
    await assert.rejects(engine.run(testRun({ model: "opencode/newer-free", effort: undefined, tools: [] })), /free models reached their limit until/);
    const limited = (await engine.status()).models;
    assert.deepEqual(limited.map((entry) => entry.id).slice(0, 3), ["openrouter/maker/talk:free", ...paid], "the provider counts its free models together");
    assert.ok(limited.slice(3).every((entry) => /^Limit reached until/.test(entry.note || "")));
    const next = createOpenCodeResearchEngine(options);
    assert.equal((await next.status()).models[0].id, "openrouter/maker/talk:free", "kept for the next start of the app");
    await next.dispose();
  } finally { await engine.dispose(); }
}

{
  // The first start has no list of models: the server reads one while it runs, and the app starts it again to use it.
  const harness = new FakeOpenCode({ connected: ["paper"] });
  const folder = catalogueFolder(false), list = path.join(folder, "opencode", "models.json");
  const engine = createOpenCodeResearchEngine({ ...harness.engineOptions(), catalogueRoot: folder, controlIdleMs: 10_000, firstListMs: 3_000 });
  try {
    const reading = engine.status();
    setTimeout(() => writeFileSync(list, "{\"paper\":{}}"), 30);
    assert.equal((await reading).models.length, 2);
    assert.equal(harness.children.length, 2, "the second server starts with the new list");
    await engine.status();
    assert.equal(harness.children.length, 2, "a server with the current list stays");
    utimesSync(list, new Date(), new Date(Date.now() + 5_000));
    await engine.status();
    assert.equal(harness.children.length, 3, "a renewed list needs a new server");
    engine.invalidateMetadata!();
    await engine.status();
    assert.equal(harness.children.length, 4, "the person asked for the models again");
  } finally { await engine.dispose(); }
  const offline = new FakeOpenCode({ connected: ["paper"] });
  const without = createOpenCodeResearchEngine({ ...offline.engineOptions(), catalogueRoot: catalogueFolder(false), firstListMs: 20 });
  assert.equal((await without.status()).models.length, 2, "with no network the built-in list is used");
  await without.dispose();
  const own = path.join(scratch, "own-models.json");
  writeFileSync(own, "{\"own\":{}}");
  const copied = new OpenCodeCatalogue(path.join(scratch, "copied"), own);
  assert.ok(await copied.prepare(), "the person's own current list saves the first wait");
}

{
  // Text around tools: what comes before a tool is a comment; a long or split answer stays one message.
  const updates: ResearchMessageUpdate[] = [], text: string[] = [];
  const reader = new OpenCodeTurnReader("s", { onText: (value) => text.push(value), onMessage: (update) => updates.push(update), onFatal: () => assert.fail("no failure") });
  const part = (id: string, type: string, value: string, extra: Record<string, unknown> = {}) => reader.read({ type: "message.part.updated", properties: { part: { id, messageID: "m", sessionID: "s", type, text: value, ...extra } } });
  reader.read({ type: "message.part.delta", properties: { sessionID: "other", messageID: "m", partID: "x", field: "text", delta: "another chat" } });
  reader.read({ type: "message.updated", properties: { info: { id: "m", sessionID: "s", role: "assistant" } } });
  reader.read({ type: "message.part.delta", properties: { sessionID: "s", messageID: "m", partID: "a", field: "text", delta: "Let me " } });
  part("a", "text", "");
  reader.read({ type: "message.part.delta", properties: { sessionID: "s", messageID: "m", partID: "a", field: "text", delta: "look." } });
  part("t", "tool", "");
  part("b", "text", "One. ");
  part("c", "text", "Two.");
  const rest = reader.finish([{ id: "b", text: "One. " }, { id: "c", text: "Two. Three." }]);
  assert.equal(rest, " Three.");
  assert.deepEqual(text, ["Let me ", "look.", "One. ", "Two."]);
  assert.deepEqual(updates.filter((update) => update.type === "message").map((update) => update.type === "message" && [update.message.id, update.message.phase, update.message.text]), [
    ["a", "commentary", "Let me look."], ["b", "commentary", ""], ["c", "final_answer", "One. Two. Three."],
  ]);
  for (const [message, status, name, code] of [
    ["insufficient credits", undefined, "", "no_credits"], ["", 429, "", "rate_limited"], ["No endpoints found for this model", 404, "", "model_unavailable"],
    ["", 401, "", "not_signed_in"], ["bad gateway", 502, "", "provider_busy"], ["", undefined, "ContextOverflowError", "chat_too_long"], ["something else", undefined, "", undefined],
  ] as const) assert.equal(openCodeFailureCode(message, status, name), code);
  // OpenCode Zen's used-up free allowance (as logged on 21 Dec 2026): stopped at the first try, with our own words.
  const refusal = "Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going: https://opencode.ai/go";
  assert.equal(openCodeFailureCode(refusal), "free_limit");
  const stopped = openCodeRetryVerdict({ type: "retry", attempt: 1, message: refusal, next: Date.now() + 2000 });
  assert.ok(stopped && "stop" in stopped && stopped.stop.code === "free_limit" && /free models reached their limit/.test(stopped.stop.message) && !/https?:/.test(stopped.stop.message));
  const later = openCodeRetryVerdict({ type: "retry", attempt: 1, message: refusal, next: Date.now() + 3 * 3_600_000 });
  assert.ok(later && "stop" in later && / until /.test(later.stop.message), "a stated opening time is told");
  const waits = openCodeRetryVerdict({ type: "retry", attempt: 1, message: "bad gateway", next: Date.now() + 2000 });
  assert.ok(waits && "retry" in waits && waits.retry.code === "provider_busy", "a busy provider is tried again");
  assert.equal(openCodeRetryVerdict({ type: "busy" }), null);
  const noon = new Date(2026, 11, 20, 12, 5).getTime();
  assert.equal(timeOfDay(noon, noon - 3_600_000), "12:05");
  assert.equal(timeOfDay(noon, noon - 86_400_000), "Sun 12:05");
}
console.log("OpenCode research engine tests passed: current models, native OAuth callback, scoped MCP tools, live text, refusals, limits, cancellation, and errors.");
