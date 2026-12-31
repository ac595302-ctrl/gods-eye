const { externalWebURL, grokBotURL, isAppURL } = require("./policy.cjs");

/** No renderer bridge; every OS handoff has a bounded, native confirmation. */
// pageOf: the window whose page is checked. A pop-out window shows an empty page that its app window draws into, so its
// links are checked against that app window's page (owner, 16 Dec 2026: links did nothing in a pop-out window).
function createExternalLinkOpener({ origin, getWindow, dialog, shell, pageOf = (owner) => owner }) {
  const appPage = (owner) => { const page = pageOf(owner); return page && !page.isDestroyed() && isAppURL(page.webContents.getURL(), origin); };
  let pending = false;
  return async (rawURL) => {
    const web = externalWebURL(rawURL, origin);
    const grokBot = web ? null : grokBotURL(rawURL);
    const url = web || grokBot;
    const owner = getWindow();
    if (
      !url ||
      pending ||
      !owner ||
      owner.isDestroyed() ||
      !appPage(owner)
    )
      return false;
    pending = true;
    try {
      const result = await dialog.showMessageBox(owner, grokBot ? {
        type: "question",
        title: "Open Grok Bot?",
        message: "Open Grok Bot with this text in its message box?",
        detail: "Grok Bot must be installed and signed in on this computer. Nothing is sent until you press Send in Grok Bot.",
        buttons: ["Cancel", "Open Grok Bot"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      } : {
        type: "question",
        title: "Open source in your browser?",
        message: `Open ${new URL(url).hostname} outside God's Eye?`,
        detail: `${url}\n\nThe website will use your default browser, not the app's private API session.`,
        buttons: ["Cancel", "Open in browser"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (
        result.response !== 1 ||
        owner.isDestroyed() ||
        !appPage(owner)
      )
        return false;
      await shell.openExternal(url);
      return true;
    } catch {
      // No arbitrary URL/error payload or credentials enter the renderer/logs.
      return false;
    } finally {
      pending = false;
    }
  };
}
module.exports = { createExternalLinkOpener };
