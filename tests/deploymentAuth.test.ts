import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createDeploymentSession,
  isLoopbackBindHost,
  resolveDeploymentAuthPolicy,
  timingSafeSecretEqual,
  verifyDeploymentSession,
} from "../src/server/deploymentAuth";

const strongToken = "b4d9e630d1f84a57a3c2f0e8761bd459f8a024ec8b2d4c72";
const strongVaultKey = "e2d6496cf46b4199ae4b85dbe4e6213fa76e7364ca814933";

assert.equal(isLoopbackBindHost("127.0.0.1"), true);
assert.equal(isLoopbackBindHost("127.42.0.9"), true);
assert.equal(isLoopbackBindHost("::1"), true);
assert.equal(isLoopbackBindHost("0.0.0.0"), false);
assert.equal(isLoopbackBindHost("192.168.1.5"), false);

assert.deepEqual(
  resolveDeploymentAuthPolicy({ host: "127.0.0.1" }),
  {
    mode: "local",
    bindHost: "127.0.0.1",
    adminToken: "",
    publicOrigin: null,
    sessionTtlMs: 12 * 60 * 60_000,
  },
  "loopback keeps the zero-configuration local product contract",
);

assert.throws(
  () => resolveDeploymentAuthPolicy({ host: "0.0.0.0" }),
  /at least 32 UTF-8 bytes/,
  "a remote bind must not start without token auth",
);
assert.throws(
  () => resolveDeploymentAuthPolicy({ host: "0.0.0.0", authMode: "local" }),
  /Local auth mode may bind only/,
);
assert.throws(
  () => resolveDeploymentAuthPolicy({ host: "0.0.0.0", adminToken: "short", publicOrigin: "https://eye.example" }),
  /at least 32 UTF-8 bytes/,
);
assert.throws(
  () => resolveDeploymentAuthPolicy({ host: "0.0.0.0", adminToken: strongToken }),
  /GODS_EYE_VAULT_KEY/,
);
assert.throws(
  () => resolveDeploymentAuthPolicy({ host: "0.0.0.0", adminToken: strongToken, vaultKey: strongVaultKey }),
  /HTTPS origin/,
);

const remote = resolveDeploymentAuthPolicy({
  host: "0.0.0.0",
  adminToken: strongToken,
  vaultKey: strongVaultKey,
  publicOrigin: "https://eye.example",
  sessionTtlMs: 90_000,
});
assert.equal(remote.mode, "token");
assert.equal(remote.publicOrigin, "https://eye.example");
assert.equal(remote.sessionTtlMs, 5 * 60_000, "session lifetime must retain a safe minimum");

assert.equal(timingSafeSecretEqual(strongToken, strongToken), true);
assert.equal(timingSafeSecretEqual(`${strongToken}x`, strongToken), false);
assert.equal(timingSafeSecretEqual(strongToken.slice(0, -1), strongToken), false);

const expiresAt = 1_900_000_000_000;
const session = createDeploymentSession(strongToken, expiresAt);
assert.equal(verifyDeploymentSession(session, strongToken, expiresAt - 1), true);
assert.equal(verifyDeploymentSession(session, strongToken, expiresAt), false, "expired sessions fail closed");
assert.equal(verifyDeploymentSession(`${session.slice(0, -1)}x`, strongToken, expiresAt - 1), false, "tampered sessions fail closed");
assert.equal(verifyDeploymentSession(session, `${strongToken}changed`, expiresAt - 1), false, "key rotation invalidates prior sessions");

const intelClientSource = fs.readFileSync(path.resolve(import.meta.dirname, "../src/application/clients/intelRuntimeClient.ts"), "utf8");
assert.doesNotMatch(intelClientSource, /GODS_EYE_ADMIN_TOKEN|window\.fetch\s*=/,
  "browser code must not persist the deployment credential or monkey-patch global fetch");

console.log("Deployment auth tests passed: bind policy, key strength, constant-time comparison, and signed expiry.");
