import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  parseTrustProxy,
  permitsUnauthenticatedLocalAccess,
} from "../src/server/requestAccessPolicy";

const localRequest = (overrides: Parameters<typeof permitsUnauthenticatedLocalAccess>[0] = {}) =>
  permitsUnauthenticatedLocalAccess({
    remoteAddress: "127.0.0.1",
    host: "localhost:3000",
    ...overrides,
  });

assert.equal(localRequest(), true, "an IPv4 loopback peer with a loopback Host is local");
assert.equal(localRequest({ host: "[::1]:3000", remoteAddress: "::1" }), true, "an IPv6 loopback peer with a loopback Host is local");
assert.equal(localRequest({ host: "localhost:3000", remoteAddress: "::ffff:127.0.0.1" }), true, "an IPv4-mapped loopback peer is local");
assert.equal(localRequest({ host: "attacker.example:3000" }), false, "a spoofed Host cannot authorize local access");
assert.equal(localRequest({ host: "localhost.evil:3000" }), false, "a lookalike Host cannot authorize local access");
assert.equal(
  permitsUnauthenticatedLocalAccess({ remoteAddress: "203.0.113.8", host: "localhost:3000" }),
  false,
  "a remote transport peer remains remote even when a caller could send X-Forwarded-For: 127.0.0.1",
);
assert.equal(localRequest({ origin: "http://attacker.example:3000" }), false, "a cross-origin browser Origin cannot authorize local access");
assert.equal(localRequest({ origin: "null" }), false, "an opaque browser Origin cannot authorize local access");
assert.equal(localRequest({ secFetchSite: "cross-site" }), false, "cross-site Fetch Metadata cannot authorize local access");
assert.equal(localRequest({ secFetchSite: "same-site" }), false, "same-site is not sufficient for same-origin local access");
assert.equal(localRequest({ origin: "http://localhost:3000", secFetchSite: "same-origin" }), true, "same-origin app requests remain allowed");
assert.equal(localRequest({ origin: "http://127.0.0.1:3000" }), false, "different loopback authorities are not the same browser origin");

assert.equal(parseTrustProxy(undefined, false), false, "production defaults to no trusted proxy");
assert.equal(parseTrustProxy(undefined, true), "loopback", "development retains loopback-only proxy trust");
assert.equal(parseTrustProxy("1", false), 1, "an explicit hop count remains available");
assert.deepEqual(parseTrustProxy("10.0.0.0/8, 192.0.2.10", false), ["10.0.0.0/8", "192.0.2.10"]);
assert.throws(() => parseTrustProxy("true", false), /Invalid TRUST_PROXY/);
assert.throws(() => parseTrustProxy("all", false), /Invalid TRUST_PROXY/);

const root = path.resolve(import.meta.dirname, "..");
const runtimeAdminToken = "7c6b0df2a8174ea98f531d0ceae4b629a777a8dcb9504f4e";

async function startServer(options: { nodeEnv: "development" | "production"; adminToken?: string }) {
  const directory = mkdtempSync(path.join(tmpdir(), "gods-eye-request-policy-"));
  const port = 41_000 + Math.floor(Math.random() * 7_000);
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), path.join(root, "server.ts")], {
    cwd: directory,
    env: {
      ...process.env,
      NODE_ENV: options.nodeEnv,
      HOST: "127.0.0.1",
      PORT: String(port),
      DISABLE_HMR: "true",
      GODS_EYE_DATA_DIR: path.join(directory, ".data"),
      GODS_EYE_CONNECTOR_DB: path.join(directory, ".data/connectors.sqlite"),
      GODS_EYE_ADMIN_TOKEN: options.adminToken || "",
      GODS_EYE_VAULT_KEY: options.adminToken ? "8293dc53275e45a7a16f31fbc4149bc1913d1eae234c498f" : "",
      GODS_EYE_WORKSPACE_DB: path.join(directory, "workspace.sqlite"),
      GODS_EYE_WORLD_MEMORY_DIR: path.join(directory, "world-memory"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  child.stdout?.on("data", (chunk) => { output = (output + String(chunk)).slice(-8_000); });
  child.stderr?.on("data", (chunk) => { output = (output + String(chunk)).slice(-8_000); });
  const deadline = Date.now() + 45_000;
  while (!output.includes("Server running on") && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited before startup:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.match(output, /Server running on/, `server did not start:\n${output}`);
  return { child, directory, baseUrl: `http://127.0.0.1:${port}` };
}

async function stopServer(child: ChildProcess, directory: string) {
  child.kill("SIGTERM");
  if (child.exitCode === null) {
    await Promise.race([
      once(child, "exit"),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ]);
  }
  if (child.exitCode === null) child.kill("SIGKILL");
  rmSync(directory, { recursive: true, force: true });
}

function requestStatus(url: string, method = "GET", headers: Record<string, string> = {}) {
  const parsed = new URL(url);
  return new Promise<number>((resolve, reject) => {
    const request = httpRequest({
      hostname: parsed.hostname,
      port: parsed.port,
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers,
    }, (response) => {
      response.resume();
      response.once("end", () => resolve(response.statusCode || 0));
    });
    request.once("error", reject);
    request.end();
  });
}

const unauthenticated = await startServer({ nodeEnv: "development" });
try {
  const request = (headers: Record<string, string> = {}) => requestStatus(`${unauthenticated.baseUrl}/api/config/keys`, "GET", headers);
  const port = new URL(unauthenticated.baseUrl).port;
  assert.equal(await request(), 200, "normal IPv4 localhost HTTP remains a valid local sensitive read");
  assert.equal(await request({ Host: `localhost:${port}` }), 200, "localhost authority remains valid");
  assert.equal(await request({ Host: `attacker.example:${port}` }), 403, "spoofed Host is rejected by actual route middleware");
  assert.equal(await request({ Host: `localhost:${port}`, "X-Forwarded-For": "203.0.113.8" }), 200, "spoofed X-Forwarded-For does not replace the actual loopback peer");
  assert.equal(await request({ Origin: "http://attacker.example" }), 403, "cross-origin Origin is rejected");
  assert.equal(await request({ "Sec-Fetch-Site": "cross-site" }), 403, "cross-site Fetch Metadata is rejected");
  assert.equal(await request({ Origin: unauthenticated.baseUrl, "Sec-Fetch-Site": "same-origin" }), 200, "same-origin browser access remains allowed");

  const mutation = (headers: Record<string, string> = {}) => requestStatus(`${unauthenticated.baseUrl}/api/ai/cooldown/reset`, "POST", headers);
  assert.equal(await mutation(), 200, "normal local mutation remains allowed");
  assert.equal(await mutation({ "Sec-Fetch-Site": "cross-site" }), 403, "cross-site local mutation is rejected");

  const localSecretWrite = await fetch(`${unauthenticated.baseUrl}/api/config/keys`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: unauthenticated.baseUrl,
      "Sec-Fetch-Site": "same-origin",
    },
    body: JSON.stringify({ updates: { OPENAI_API_KEY: "isolated-local-secret" } }),
  });
  assert.equal(localSecretWrite.status, 200, await localSecretWrite.text());
  const localEnvPath = path.join(unauthenticated.directory, ".env.local");
  assert.equal(statSync(localEnvPath).mode & 0o777, 0o600, "locally managed provider secrets must be owner-readable only");
  assert.match(readFileSync(localEnvPath, "utf8"), /OPENAI_API_KEY="isolated-local-secret"/);
} finally {
  await stopServer(unauthenticated.child, unauthenticated.directory);
}

const tokenServer = await startServer({ nodeEnv: "production", adminToken: runtimeAdminToken });
try {
  const guarded = (headers: Record<string, string>) => requestStatus(`${tokenServer.baseUrl}/api/config/keys`, "GET", headers);
  assert.equal(await guarded({ "x-gods-eye-admin-token": "wrong-token" }), 401, "invalid admin token keeps the existing 401 semantics");
  assert.equal(await guarded({
    "x-gods-eye-admin-token": runtimeAdminToken,
    Host: "attacker.example:443",
    Origin: "https://attacker.example",
    "X-Forwarded-For": "203.0.113.8",
  }), 200, "explicit admin token retains remote access behavior");

  assert.equal(
    await requestStatus(`${tokenServer.baseUrl}/api/config/status`),
    401,
    "token mode protects ordinary API reads, not only historically sensitive routes",
  );
  assert.equal(
    await requestStatus(`${tokenServer.baseUrl}/api/config/status`, "GET", { Authorization: `Bearer ${runtimeAdminToken}` }),
    200,
    "bearer authentication protects non-browser deployment clients",
  );
  const remoteSecretWrite = await fetch(`${tokenServer.baseUrl}/api/config/keys`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${runtimeAdminToken}`,
    },
    body: JSON.stringify({ updates: { OPENAI_API_KEY: "must-not-persist-remotely" } }),
  });
  assert.equal(remoteSecretWrite.status, 403, "remote token mode must not write deployment secrets to a local dotenv file");
  assert.equal((await remoteSecretWrite.json() as any).code, "REMOTE_SECRET_PERSISTENCE_DISABLED");

  const login = await fetch(`${tokenServer.baseUrl}/auth/admin/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ token: runtimeAdminToken }),
  });
  assert.equal(login.status, 200);
  const sessionCookie = login.headers.getSetCookie()[0]?.split(";", 1)[0] || "";
  assert.match(sessionCookie, /^gods_eye_admin_session=/, "browser login must return an HTTP-only session cookie");
  assert.match(login.headers.getSetCookie()[0] || "", /HttpOnly/i);
  assert.match(login.headers.getSetCookie()[0] || "", /SameSite=Strict/i);
  assert.equal(
    await requestStatus(`${tokenServer.baseUrl}/api/config/status`, "GET", { Cookie: sessionCookie }),
    200,
    "the signed browser session must authorize API reads without exposing the deployment key to JavaScript",
  );
  assert.equal(
    await requestStatus(`${tokenServer.baseUrl}/api/ai/cooldown/reset`, "POST", {
      Cookie: sessionCookie,
      Origin: tokenServer.baseUrl,
      "Sec-Fetch-Site": "same-origin",
    }),
    200,
    "same-origin session mutations remain available",
  );
  assert.equal(
    await requestStatus(`${tokenServer.baseUrl}/api/ai/cooldown/reset`, "POST", {
      Cookie: sessionCookie,
      Origin: "https://attacker.example",
      "Sec-Fetch-Site": "cross-site",
    }),
    403,
    "session-cookie mutations must reject cross-site requests",
  );
} finally {
  await stopServer(tokenServer.child, tokenServer.directory);
}

console.log("Request access policy tests passed: transport, Host, Origin/Fetch Metadata, trust proxy, actual middleware and token auth.");
