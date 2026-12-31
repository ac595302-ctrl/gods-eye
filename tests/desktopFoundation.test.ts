import assert from "node:assert/strict";
import express from "express";
import { createRequire } from "node:module";
import path from "node:path";
import { desktopRequestGuard } from "../src/server/desktopRequestGuard";
import {
  runtimeClientDirectory,
  runtimeEnvironmentDirectory,
  runtimeResourceDirectory,
} from "../src/server/runtimePaths";

const require = createRequire(import.meta.url);
const { desktopPort, isAppURL, paths } = require("../desktop/policy.cjs");
assert.equal(desktopPort(undefined), 3467);
assert.throws(() => desktopPort("0"));
assert.throws(() => desktopPort("1234.5"));
assert.equal(
  isAppURL("http://127.0.0.1:3467/dashboard", "http://127.0.0.1:3467"),
  true,
);
assert.equal(
  isAppURL("http://127.0.0.1:3467.evil.example", "http://127.0.0.1:3467"),
  false,
);
assert.equal(isAppURL("https://example.org", "http://127.0.0.1:3467"), false);
const profile = path.resolve("fixture/profile");
const resources = path.resolve("fixture/resources");
const config = path.resolve("fixture/config");
const owned = paths(profile, resources);
assert.equal(owned.data, path.join(profile, "data"));
assert.equal(owned.config, path.join(profile, "config"));
const env = {
  GODS_EYE_RESOURCE_DIR: resources,
  GODS_EYE_ENV_DIR: config,
};
assert.equal(runtimeResourceDirectory(env), resources);
assert.equal(runtimeClientDirectory(env), path.join(resources, "dist"));
assert.equal(runtimeEnvironmentDirectory(env), config);

const app = express();
app.use("/private", desktopRequestGuard("synthetic-capability"));
app.use("/web", desktopRequestGuard());
app.get(["/private", "/web"], (_req, res) => res.json({ ok: true }));
const listener = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => listener.once("listening", resolve));
try {
  const address = listener.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  assert.equal((await fetch(`${origin}/private`)).status, 401);
  assert.equal(
    (
      await fetch(`${origin}/private`, {
        headers: { "x-gods-eye-desktop": "wrong" },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch(`${origin}/private`, {
        headers: { "x-gods-eye-desktop": "synthetic-capability" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await fetch(`${origin}/web`)).status,
    200,
    "Desktop guard must not change normal web mode.",
  );
} finally {
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
}
console.log(
  "Desktop path separation, origin policy, API capability and unchanged web mode passed.",
);
