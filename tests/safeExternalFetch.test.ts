import assert from "node:assert/strict";
import {
  createSafeExternalFetch,
  createValidatedLookup,
  isPublicExternalAddress,
  isSafeExternalHostname,
  type ResolveHostname,
} from "../src/platform/network/server/safeExternalFetch";

for (const address of [
  "8.8.8.8",
  "1.1.1.1",
  "2606:4700:4700::1111",
]) {
  assert.equal(isPublicExternalAddress(address), true, `${address} should remain a public destination`);
}

for (const address of [
  "0.0.0.0",
  "10.0.0.1",
  "100.64.0.1",
  "127.0.0.1",
  "169.254.169.254",
  "172.16.0.1",
  "192.168.0.1",
  "224.0.0.1",
  "::",
  "::1",
  "fc00::1",
  "fe80::1",
  "ff02::1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
  "64:ff9b::7f00:1",
  "2002:7f00:0001::",
]) {
  assert.equal(isPublicExternalAddress(address), false, `${address} must not be an outbound destination`);
}

assert.equal(isSafeExternalHostname("localhost."), false, "trailing-dot localhost must remain blocked");
assert.equal(isSafeExternalHostname("service.localhost"), false, "localhost subdomains must remain blocked");
assert.equal(isSafeExternalHostname("metadata.google.internal."), false, "metadata aliases must remain blocked");
assert.equal(isSafeExternalHostname("example.com"), true, "ordinary public hostnames remain eligible for DNS validation");

const lookup = createValidatedLookup(async () => [{ address: "93.184.216.34", family: 4 }]);
const selected = await new Promise<{ address: string; family: number }>((resolve, reject) => {
  lookup("example.test", {}, (error, address, family) => {
    if (error) return reject(error);
    if (typeof address !== "string") return reject(new Error("Expected one selected address"));
    resolve({ address, family: Number(family) });
  });
});
assert.deepEqual(selected, { address: "93.184.216.34", family: 4 });

const mixedResolver: ResolveHostname = async () => [
  { address: "93.184.216.34", family: 4 },
  { address: "127.0.0.1", family: 4 },
];
await assert.rejects(
  createSafeExternalFetch(mixedResolver).assertSafeExternalUrl("https://mixed-answer.test/article"),
  /private, local, or reserved/,
  "mixed public/private DNS answers must fail closed",
);

let rebindLookups = 0;
const rebindingResolver: ResolveHostname = async () => {
  rebindLookups += 1;
  return rebindLookups === 1
    ? [{ address: "93.184.216.34", family: 4 }]
    : [{ address: "127.0.0.1", family: 4 }];
};
const rebindingFetch = createSafeExternalFetch(rebindingResolver).safeExternalFetch;
await assert.rejects(
  rebindingFetch("http://rebind.test/resource", {}, { timeoutMs: 1_000, maxRedirects: 0 }),
  /fetch failed|private, local, or reserved/,
  "the connection lookup must reject a hostname that rebinds after preflight",
);
assert.ok(rebindLookups >= 2, "safe fetch must validate both preflight and connected-address DNS results");

const localResolver: ResolveHostname = async () => [{ address: "127.0.0.1", family: 4 }];
const localGuard = createSafeExternalFetch(localResolver);
await assert.rejects(localGuard.assertSafeExternalUrl("https://public-name.test"), /private, local, or reserved/);
await assert.rejects(localGuard.assertSafeExternalUrl("https://user:secret@public-name.test"), /Credentials/);

console.log("Safe external fetch tests passed: address classes, mixed DNS, connection-time rebinding, and URL credentials.");
