import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { externalWebURL, grokBotURL } = require("../desktop/policy.cjs");
const { createExternalLinkOpener } = require("../desktop/externalLinks.cjs");
const origin = "http://127.0.0.1:3468";
for (const value of [
  "file:///etc/passwd",
  "javascript:alert(1)",
  "data:text/html,test",
  "mailto:user@example.org",
  "https://user:pass@example.org",
  "https://example.org\n",
  "http://localhost:3000",
  "http://127.1",
  "http://2130706433",
  "http://10.0.0.1",
  "http://172.16.0.1",
  "http://192.168.1.1",
  "http://169.254.169.254",
  "http://service.local",
  "http://[::1]",
  "http://[::ffff:c0a8:101]",
  "http://[fe80::1]",
  "http://[fc00::1]",
  origin + "/api/health",
])
  assert.equal(externalWebURL(value, origin), null, value);
for (const value of [
  "https://example.org/article",
  "http://example.org/article",
  "https://[2606:4700::1111]/",
]) {
  assert.equal(externalWebURL(value, origin), new URL(value).href);
}
const opened: string[] = [];
let response = 0,
  destroyed = false,
  currentURL = origin + "/dashboard",
  prompts = 0;
const owner = {
  isDestroyed: () => destroyed,
  webContents: { getURL: () => currentURL },
};
const opener = createExternalLinkOpener({
  origin,
  getWindow: () => owner,
  dialog: {
    showMessageBox: async (_owner: unknown, options: any) => {
      prompts++;
      assert.equal(options.defaultId, 0);
      assert.equal(options.cancelId, 0);
      return { response };
    },
  },
  shell: {
    openExternal: async (url: string) => {
      opened.push(url);
    },
  },
});
assert.equal(await opener("https://example.org/article"), false);
assert.deepEqual(opened, [], "Cancel cannot open the system browser.");
response = 1;
assert.equal(await opener("https://example.org/article"), true);
assert.deepEqual(opened, ["https://example.org/article"]);
assert.equal(await opener("file:///etc/passwd"), false);
assert.equal(prompts, 2, "Blocked protocols do not even show a dialog.");
destroyed = true;
assert.equal(await opener("https://example.org/article"), false);
destroyed = false;
currentURL = "https://example.org";
assert.equal(
  await opener("https://example.org/article"),
  false,
  "Remote pages cannot initiate OS actions.",
);
currentURL = origin + "/dashboard";
let release!: (value: { response: number }) => void;
const racing = createExternalLinkOpener({
  origin,
  getWindow: () => owner,
  dialog: {
    showMessageBox: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  },
  shell: {
    openExternal: async (url: string) => {
      opened.push(url);
    },
  },
});
const pending = racing("https://example.org/first");
assert.equal(
  await racing("https://example.org/second"),
  false,
  "One bounded prompt, no pending queue.",
);
destroyed = true;
release({ response: 1 });
assert.equal(
  await pending,
  false,
  "Owner must still exist after confirmation.",
);
assert.equal(opened.length, 1);
// Grok Bot: only its documented prompt link passes, rebuilt from checked parts (14 Dec 2026).
const prompt = "grokbot://app/v1/prompt?text=" + encodeURIComponent("Send this to my friends.\n\nReport: a test");
assert.equal(grokBotURL(prompt), prompt);
assert.equal(grokBotURL("grokbot://app/v1/prompt?id=bot_123-A&text=Hi"), "grokbot://app/v1/prompt?id=bot_123-A&text=Hi");
assert.equal(grokBotURL("grokbot://app/v1/prompt?text=" + "a".repeat(1000)), "grokbot://app/v1/prompt?text=" + "a".repeat(1000));
for (const value of [
  "grokbot://app/v1/prompt?text=" + "a".repeat(1001),
  "grokbot://app/v1/prompt",
  "grokbot://app/v1/prompt?text=%20%20",
  "grokbot://app/v1/plugin/add?id=abc",
  "grokbot://evil/v1/prompt?text=Hi",
  "grokbot://app/v1/prompt?text=Hi&run=1",
  "grokbot://app/v1/prompt?text=Hi&text=Again",
  "grokbot://app/v1/prompt?id=a/b&text=Hi",
  "grokbot://app/v1/prompt?text=Hi#send",
  "grokbot://app/v1/prompt?text=Hi%07",
  "grokbot://user:pw@app/v1/prompt?text=Hi",
  "grokbotx://app/v1/prompt?text=Hi",
  "https://grok.com/?q=Hi",
])
  assert.equal(grokBotURL(value), null, value);
assert.equal(externalWebURL(prompt, origin), null, "App links never pass as web links.");
const botOpened: string[] = [];
const botPrompts: any[] = [];
const botOpener = createExternalLinkOpener({
  origin,
  getWindow: () => owner,
  dialog: { showMessageBox: async (_owner: unknown, options: any) => { botPrompts.push(options); return { response: 1 }; } },
  shell: { openExternal: async (url: string) => { botOpened.push(url); } },
});
destroyed = false;
currentURL = origin + "/dashboard";
assert.equal(await botOpener(prompt), true);
assert.deepEqual(botOpened, [prompt]);
assert.equal(botPrompts[0].title, "Open Grok Bot?");
assert.equal(botPrompts[0].defaultId, 0, "Cancel stays the default for Grok Bot too.");
assert.equal(await botOpener("grokbot://app/v1/plugin/add?id=abc"), false);
assert.equal(botPrompts.length, 1, "Other Grok Bot links do not even show a dialog.");
console.log(
  "Desktop public URL validation, Grok Bot prompt links, explicit confirmation, cancel and race boundaries passed.",
);

// A pop-out window shows an empty page drawn by its app window: its links are checked against that app window's page
// (16 Dec 2026: links did nothing in a pop-out window). A pop-out with no live app window behind it opens nothing.
{
  const popOpened: string[] = [];
  let popPrompts = 0, appGone = false;
  const appWindow = { isDestroyed: () => appGone, webContents: { getURL: () => origin + "/dashboard" } };
  const popOut = { isDestroyed: () => false, webContents: { getURL: () => "about:blank" } };
  const popOpener = createExternalLinkOpener({
    origin,
    getWindow: () => popOut,
    pageOf: (window: unknown) => (window === popOut ? appWindow : window),
    dialog: { showMessageBox: async (shownOn: unknown) => { popPrompts++; assert.equal(shownOn, popOut, "the question shows in the pop-out"); return { response: 1 }; } },
    shell: { openExternal: async (url: string) => { popOpened.push(url); } },
  });
  assert.equal(await popOpener("https://example.org/tool"), true);
  assert.deepEqual(popOpened, ["https://example.org/tool"]);
  assert.equal(popPrompts, 1);
  appGone = true;
  assert.equal(await popOpener("https://example.org/other"), false);
  assert.equal(popPrompts, 1);
  const unguarded = createExternalLinkOpener({ origin, getWindow: () => popOut, dialog: { showMessageBox: async () => { throw Error("no question for a bare blank page"); } }, shell: { openExternal: async () => { throw Error("never"); } } });
  assert.equal(await unguarded("https://example.org/tool"), false);
}
