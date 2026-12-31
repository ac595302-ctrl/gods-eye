const path = require("node:path");
const { isIP, BlockList } = require("node:net");
const privateAddresses = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["100.64.0.0", 10],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]) {
  privateAddresses.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::", 96],
  ["::ffff:0:0", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
]) {
  privateAddresses.addSubnet(address, prefix, "ipv6");
}
function desktopPort(value) {
  const port = Number(value || 3467);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Invalid desktop port.");
  return port;
}
function isAppURL(value, origin) {
  try {
    return new URL(value).origin === origin;
  } catch {
    return false;
  }
}
function paths(profile, resources) {
  return {
    data: path.join(profile, "data"),
    config: path.join(profile, "config"),
    client: path.join(resources, "dist"),
  };
}
/** Only public web URLs may be offered to the OS browser, never app protocols. */
function externalWebURL(value, origin) {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    /[\x00-\x20\x7f]/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.origin === origin
    )
      return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!host.includes(".") && !host.includes(":")) return null;
    if (host === "localhost" || /\.(localhost|local|internal)$/.test(host))
      return null;
    const address = host.replace(/^\[|\]$/g, "");
    const family = isIP(address);
    if (
      family &&
      privateAddresses.check(address, family === 6 ? "ipv6" : "ipv4")
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
/** Grok Bot's documented prompt link and nothing else (14 Dec 2026): grokbot://app/v1/prompt with an optional Bot id
 * and 1 to 1,000 characters of text. It only fills the Bot's message box; the operator presses Send in Grok Bot. The
 * link is rebuilt from its checked parts, so no other parameter or path reaches the OS. */
function grokBotURL(value) {
  if (typeof value !== "string" || value.length > 12000 || /[\x00-\x20\x7f]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "grokbot:" || url.hostname !== "app" || url.pathname !== "/v1/prompt" || url.username || url.password || url.port || url.hash)
      return null;
    const keys = [...url.searchParams.keys()];
    if (keys.some((key) => key !== "id" && key !== "text") || new Set(keys).size !== keys.length) return null;
    const id = url.searchParams.get("id");
    const text = url.searchParams.get("text");
    if (id !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
    if (!text || !text.trim() || [...text].length > 1000 || /[\x00-\x09\x0b-\x1f\x7f]/.test(text)) return null;
    return `grokbot://app/v1/prompt?${id ? `id=${encodeURIComponent(id)}&` : ""}text=${encodeURIComponent(text)}`;
  } catch {
    return null;
  }
}
/** Frame getters may throw during navigation/shutdown. Fail closed without
 * dereferencing a destroyed BrowserWindow or leaving a request callback pending. */
function desktopRequestHeaders(details, { webContentsId, webContentsIds, popOutIds, origin, token, alive }) {
  const headers = { ...details.requestHeaders };
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'x-gods-eye-desktop') delete headers[key];
  }
  try {
    const frame = details.frame;
    const owned = webContentsIds ? webContentsIds.has(details.webContentsId) : details.webContentsId === webContentsId;
    // A feature pop-out (desktop/main.cjs): the empty page an app window opened and draws into. It has the app's origin and
    // cannot navigate, so the pictures and media drawn into it load as they do in the app window.
    const popOut = Boolean(popOutIds?.has(details.webContentsId)) && frame?.url === 'about:blank' && frame?.origin === origin;
    if (alive && (owned || popOut) && frame
      && frame.parent === null && (isAppURL(frame.url, origin) || popOut)) {
      headers['x-gods-eye-desktop'] = token;
    }
  } catch { /* Detached frames are never authorized. */ }
  return headers;
}
module.exports = { desktopPort, isAppURL, paths, externalWebURL, grokBotURL, desktopRequestHeaders };
