import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The packaged app runs under the hardened runtime. Without the device entitlements macOS blocks the microphone and
// camera even after the person allows them; Info.plist only supplies the prompt text (F-335, 7 Dec 2026: the installed
// build had neither entitlement).
const plist = readFileSync(new URL('../desktop/entitlements.mac.plist', import.meta.url), 'utf8');
for (const key of ['com.apple.security.device.audio-input', 'com.apple.security.device.camera', 'com.apple.security.cs.allow-jit'])
  assert.match(plist, new RegExp(`<key>${key.replace(/\./g, '\\.')}</key>\\s*<true/>`), key);
const builder = readFileSync(new URL('../desktop/builder.cjs', import.meta.url), 'utf8');
assert.match(builder, /entitlements: "entitlements\.mac\.plist"/);
assert.match(builder, /entitlementsInherit: "entitlements\.mac\.plist"/);
assert.match(builder, /NSMicrophoneUsageDescription/);
console.log('desktopEntitlements: ok');
