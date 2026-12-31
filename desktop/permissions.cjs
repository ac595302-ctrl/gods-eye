const { isAppURL } = require("./policy.cjs");
const names = {
  audio: "microphone",
  video: "camera",
  geolocation: "location",
  "clipboard-read": "clipboard",
};
function permissionKinds(permission, details) {
  if (permission === "geolocation") return ["geolocation"];
  if (permission === "clipboard-read") return ["clipboard-read"];
  if (permission !== "media") return [];
  const types =
    details.mediaTypes || (details.mediaType ? [details.mediaType] : []);
  return types.length &&
    types.every((type) => type === "audio" || type === "video")
    ? [...new Set(types)]
    : [];
}
function createPermissionPolicy({ origin, getWindow, dialog, requestMediaAccess = async () => true }) {
  const grants = new Set();
  let pending = false;
  const owns = (contents, details, requestOrigin) => {
    const window = getWindow();
    return Boolean(
      window &&
        !window.isDestroyed() &&
        contents === window.webContents &&
        details.isMainFrame === true &&
        isAppURL(contents.getURL(), origin) &&
        isAppURL(requestOrigin || details.requestingUrl || "", origin),
    );
  };
  return {
    check(contents, permission, requestOrigin, details = {}) {
      if (["fullscreen", "clipboard-sanitized-write"].includes(permission))
        return owns(contents, details, requestOrigin);
      const kinds = permissionKinds(permission, details);
      return (
        owns(contents, details, requestOrigin) &&
        kinds.length > 0 &&
        kinds.every((kind) => grants.has(kind))
      );
    },
    request(contents, permission, callback, details = {}) {
      if (["fullscreen", "clipboard-sanitized-write"].includes(permission))
        return callback(owns(contents, details));
      const kinds = permissionKinds(permission, details);
      if (!owns(contents, details) || !kinds.length || pending)
        return callback(false);
      if (kinds.every((kind) => grants.has(kind))) return callback(true);
      pending = true;
      void (async () => {
        let allowed = false;
        try {
          const window = getWindow();
          const result = await dialog.showMessageBox(window, {
            title: "Allow device access?",
            type: "question",
            message: `Allow God's Eye to use your ${kinds.map((kind) => names[kind]).join(" and ")}?`,
            detail:
              "Only this app window can use this access. Embedded news/websites cannot. This approval expires when the app closes; your operating system may also ask for permission.",
            buttons: ["Not now", "Allow for this session"],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          });
          allowed = result.response === 1 && owns(contents, details);
          // Session approval is not OS permission. Ask only for the devices
          // explicitly approved here, then recheck frame ownership after await.
          if (allowed) for (const kind of kinds) {
            if (kind === 'audio' || kind === 'video') {
              if (!await requestMediaAccess(kind === 'audio' ? 'microphone' : 'camera')) { allowed = false; break; }
            }
          }
          allowed = allowed && owns(contents, details);
          if (allowed) kinds.forEach((kind) => grants.add(kind));
        } catch {
        } finally {
          pending = false;
          callback(allowed);
        }
      })();
    },
    /** The computer's own sound for the earnings call room (owner, 24 Nov 2026: build in-app system-audio capture).
     * Only the app's own window, after a click, after the operator allows it once per session. The share's picture is
     * a whole screen because the OS requires one; the page stops it at once and keeps only the sound, which is
     * transcribed on this computer. macOS asks for Screen & System Audio Recording permission the first time. */
    displayMedia(desktopCapturer, platform = process.platform) {
      let asking = false;
      return (request, callback) => {
        const deny = () => callback({});
        const window = getWindow();
        const frame = request.frame;
        const mine = Boolean(window && !window.isDestroyed() && frame && frame === window.webContents.mainFrame &&
          isAppURL(window.webContents.getURL(), origin) && isAppURL(request.securityOrigin || frame.url || "", origin));
        if (!mine || !request.audioRequested || !request.userGesture || asking) return deny();
        void (async () => {
          asking = true;
          try {
            if (!grants.has("computer-sound")) {
              const result = await dialog.showMessageBox(window, {
                title: "Capture this computer's sound?",
                type: "question",
                message: "Allow God's Eye to listen to this computer's sound for this session?",
                detail: "Used to transcribe a call or webcast playing on this computer, on this computer. Nothing is recorded or sent online. " +
                  (platform === "darwin" ? "Your system asks for Screen & System Audio Recording permission the first time; the picture is discarded and only the sound is used." : "The picture is discarded and only the sound is used."),
                buttons: ["Not now", "Allow for this session"],
                defaultId: 0,
                cancelId: 0,
                noLink: true,
              });
              if (result.response !== 1) return deny();
              grants.add("computer-sound");
            }
            const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
            if (!sources.length || !getWindow() || getWindow().isDestroyed()) return deny();
            callback({ video: sources[0], audio: "loopback" });
          } catch {
            deny();
          } finally {
            asking = false;
          }
        })();
      };
    },
    clear() {
      grants.clear();
    },
  };
}
module.exports = { createPermissionPolicy };
