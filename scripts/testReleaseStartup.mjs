import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = await fs.mkdtemp(
  path.join(os.tmpdir(), "gods-eye-release-smoke-"),
);
const probe = net.createServer();
await new Promise((resolve, reject) => {
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", resolve);
});
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const env = Object.fromEntries(
  ["PATH", "HOME", "USERPROFILE", "LANG", "TMPDIR", "TEMP", "TMP", "SystemRoot"]
    .filter((key) => process.env[key])
    .map((key) => [key, process.env[key]]),
);
Object.assign(env, {
  NODE_ENV: "development",
  PORT: String(port),
  HOST: "127.0.0.1",
  GODS_EYE_DATA_DIR: path.join(fixture, "data"),
  GODS_EYE_ENV_DIR: fixture,
});
const child = spawn(
  process.execPath,
  [path.join(root, "scripts/startRelease.mjs")],
  { cwd: fixture, env, stdio: "pipe" },
);
let output = "",
  exited = false;
child.stdout.on("data", (chunk) => {
  output = (output + chunk).slice(-12000);
});
child.stderr.on("data", (chunk) => {
  output = (output + chunk).slice(-12000);
});
const stopped = new Promise((resolve) =>
  child.once("exit", (code) => {
    exited = true;
    resolve(code);
  }),
);
try {
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30000;
  let health;
  while (!health && !exited && Date.now() < deadline) {
    try {
      const response = await fetch(`${origin}/api/health`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok) health = await response.json();
    } catch {}
    if (!health) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert(health, `Release startup failed: ${output}`);
  assert.equal(
    health.environment,
    "production",
    "Launcher overrides development mode.",
  );
  assert.equal(health.status, "ok");
  const page = await fetch(origin).then((response) => response.text());
  assert.match(page, /\/assets\/.*\.js/);
  assert(
    !page.includes("/@vite/client"),
    "No development client in release mode.",
  );
  for (const asset of ["/logo.png", "/logo-64.png"])
    assert.equal((await fetch(origin + asset)).status, 200);
  const unsupported = await fetch(`${origin}/api/ai/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({
      provider: "retired-fixture",
      model: "fixture",
      messages: [],
    }),
  });
  assert.equal(
    unsupported.status,
    400,
    "Unsupported providers never silently reroute.",
  );
  console.log(
    "Production launcher, fresh isolated SQLite, assets and retired route rejection passed.",
  );
} finally {
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  await stopped;
  clearTimeout(timer);
  // Remove only the exact temporary fixture created for this test.
  await fs.rm(fixture, { recursive: true, force: true });
}
