import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createPermissionPolicy } = require("../desktop/permissions.cjs");
const origin = "http://127.0.0.1:3468";
let response = 0,
  prompts = 0,
  destroyed = false;
const contents = { getURL: () => origin + "/dashboard" };
const window = { isDestroyed: () => destroyed, webContents: contents };
const policy = createPermissionPolicy({
  origin,
  getWindow: () => window,
  dialog: {
    showMessageBox: async () => {
      prompts++;
      return { response };
    },
  },
});
const details = { requestingUrl: origin + "/dashboard", isMainFrame: true };
const request = (permission: string, info = details, web = contents) =>
  new Promise((resolve) => policy.request(web, permission, resolve, info));
assert.equal(policy.check(contents, "geolocation", origin, details), false);
assert.equal(await request("geolocation"), false);
response = 1;
assert.equal(await request("geolocation"), true);
assert.equal(policy.check(contents, "geolocation", origin, details), true);
assert.equal(
  await request("geolocation", { ...details, isMainFrame: false }),
  false,
);
assert.equal(
  await request("geolocation", {
    ...details,
    requestingUrl: "https://remote.example",
  }),
  false,
);
assert.equal(
  await request("geolocation", details, { getURL: () => origin }),
  false,
);
assert.equal(
  await request("media", { ...details, mediaTypes: ["video", "audio"] } as any),
  true,
);
assert.equal(
  policy.check(contents, "media", origin, { ...details, mediaType: "video" }),
  true,
);
assert.equal(
  policy.check(contents, "media", origin, { ...details, mediaType: "unknown" }),
  false,
);
assert.equal(await request("usb"), false);
assert.equal(await request("display-capture"), false);
assert.equal(await request("fullscreen"), true);
assert.equal(await request("clipboard-sanitized-write"), true);
assert.equal(await request("clipboard-read"), true);
policy.clear();
assert.equal(policy.check(contents, "geolocation", origin, details), false);
destroyed = true;
assert.equal(await request("geolocation"), false);
assert.equal(prompts, 4);
destroyed = false;
const mediaInfo = {...details, mediaTypes: ['audio']};
const osRequests: string[] = [];
let osAllowed = false;
const osPolicy = createPermissionPolicy({origin, getWindow: () => window,
  dialog: {showMessageBox: async () => ({response})},
  requestMediaAccess: async (kind: string) => {osRequests.push(kind); return osAllowed;},
});
const askMedia = (info = mediaInfo) => new Promise(resolve => osPolicy.request(contents, 'media', resolve, info));
response = 0; assert.equal(await askMedia(), false); assert.deepEqual(osRequests, []);
response = 1; assert.equal(await askMedia(), false);
assert.deepEqual(osRequests, ['microphone']);
assert.equal(osPolicy.check(contents, 'media', origin, {...details, mediaType: 'audio'}), false, 'OS denial must not leave a session grant');
osAllowed = true; assert.equal(await askMedia(), true);
assert.equal(osPolicy.check(contents, 'media', origin, {...details, mediaType: 'audio'}), true);
const before = osRequests.length; assert.equal(await askMedia(), true); assert.equal(osRequests.length, before, 'approved session does not reprompt');
osPolicy.clear(); assert.equal(await askMedia({...mediaInfo, isMainFrame: false}), false); assert.equal(osRequests.length, before);
const movedPolicy = createPermissionPolicy({origin, getWindow: () => window,
  dialog: {showMessageBox: async () => ({response:1})}, requestMediaAccess: async () => {destroyed = true; return true;},
});
assert.equal(await new Promise(resolve => movedPolicy.request(contents, 'media', resolve, mediaInfo)), false, 'window loss during OS approval must fail closed');
console.log(
  "Desktop permissions: scoped prompts, cancel, session grants, read/write clipboard and untrusted-frame denial passed.",
);

// This computer's sound for the call room (24 Nov 2026): only the app's own window, after a click, after the operator
// allows it once per session; the share is a whole screen with loopback audio.
{
  const mainFrame = { url: origin + "/dashboard" };
  const shareWindow = { isDestroyed: () => false, webContents: { getURL: () => origin + "/dashboard", mainFrame } };
  let answer = 0, asked = 0;
  const sharePolicy = createPermissionPolicy({ origin, getWindow: () => shareWindow, dialog: { showMessageBox: async () => { asked++; return { response: answer }; } } });
  const capturer = { getSources: async () => [{ id: "screen:1:0", name: "Entire screen" }] };
  const handle = sharePolicy.displayMedia(capturer, "darwin");
  const share = (request: Record<string, unknown>) => new Promise<any>((resolve) => handle({ frame: mainFrame, securityOrigin: origin, audioRequested: true, videoRequested: true, userGesture: true, ...request }, resolve));
  assert.deepEqual(await share({}), {}, "Not now denies");
  answer = 1;
  assert.deepEqual(await share({}), { video: { id: "screen:1:0", name: "Entire screen" }, audio: "loopback" }, "allowed: the screen with loopback audio");
  assert.deepEqual(await share({}), { video: { id: "screen:1:0", name: "Entire screen" }, audio: "loopback" });
  assert.equal(asked, 2, "asked once per session after it is allowed");
  assert.deepEqual(await share({ frame: { url: origin + "/embedded" } }), {}, "another frame is refused");
  assert.deepEqual(await share({ securityOrigin: "https://remote.example" }), {}, "another origin is refused");
  assert.deepEqual(await share({ userGesture: false }), {}, "no share without a click");
  assert.deepEqual(await share({ audioRequested: false }), {}, "a picture-only share is refused");
}
console.log("Desktop computer-sound share: own window, click, one approval per session, loopback audio.");
