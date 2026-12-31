import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { _electron } from "playwright";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "desktop/package.json"));
const profile = await fs.mkdtemp(
  path.join(os.tmpdir(), "gods-eye-native-discovery-"),
);
let app;
try {
  app = await _electron.launch({
    executablePath: require("electron"),
    args: [path.join(root, "desktop")],
    env: {
      PATH: process.env.PATH,
      HOME: profile,
      USERPROFILE: profile,
      TMPDIR: process.env.TMPDIR,
      CODEX_HOME: process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
      ...(process.env.GODS_EYE_CODEX_PATH
        ? { GODS_EYE_CODEX_PATH: process.env.GODS_EYE_CODEX_PATH }
        : {}),
      GODS_EYE_DESKTOP_PROFILE: profile,
      GODS_EYE_DESKTOP_PORT: "3470",
      GODS_EYE_DESKTOP_SKIP_SETUP: "1",
    },
    timeout: 45000,
  });
  const window = await app.firstWindow();
  await window.waitForLoadState("domcontentloaded");
  const status = await window.evaluate(async () => {
    const r = await fetch(
      "/api/connectors/research/engines?engine=codex&refresh=1",
    );
    const body = await r.json();
    const engine = body.engines?.find((e) => e.id === "codex");
    return {
      http: r.status,
      installed: Boolean(engine?.installed),
      authenticated: Boolean(engine?.authenticated),
      modelCount: engine?.models?.length || 0,
      discoveryState: engine?.discovery?.state || null,
    };
  });
  console.log(
    "Native Codex discovery (no turn submitted, no login performed): " +
      JSON.stringify(status),
  );
  assert.equal(status.http, 200);
  assert.equal(status.installed, true);
  assert.equal(status.authenticated, true);
  assert(status.modelCount > 0);
} finally {
  await app?.close();
  await fs.rm(profile, { recursive: true, force: true });
}
