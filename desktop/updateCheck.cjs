// Tells the person when a newer public release is on GitHub. It only reads the repository's latest published release
// (no account, no telemetry, nothing about this computer but the request itself) and never downloads or installs
// anything: the download page opens in the browser when the person asks. Local builds (version 0.0.0) never check.
const fs = require("node:fs");
const path = require("node:path");

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 90 * 1000;
const RESPONSE_LIMIT_BYTES = 256 * 1024;

/** "1.2.3" or "v1.2.3-beta.1" as comparable parts; null for anything else. */
function parseVersion(text) {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?$/.exec(String(text || "").trim());
  if (!match) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split(".") : [] };
}

/** Semantic-version order: positive when a is newer than b. A release without a pre-release label outranks one with it. */
function compareVersions(a, b) {
  const left = parseVersion(a), right = parseVersion(b);
  if (!left || !right) return 0;
  for (let index = 0; index < 3; index++) if (left.core[index] !== right.core[index]) return left.core[index] - right.core[index];
  if (!left.pre.length || !right.pre.length) return right.pre.length - left.pre.length;
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index++) {
    const x = left.pre[index], y = right.pre[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (xn !== yn) return xn ? -1 : 1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** "owner/name" from package.json's repository field, only for github.com. */
function githubRepository(repository) {
  const url = typeof repository === "string" ? repository : repository && repository.url;
  const match = /^(?:git\+)?https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(String(url || ""));
  return match ? `${match[1]}/${match[2]}` : null;
}

/** A local build is any version this check cannot compare: 0.0.0 is what source builds carry. */
function isLocalBuild(version) {
  return !parseVersion(version) || /^0\.0\.0(?:-|$)/.test(String(version));
}

/** The release page, only when it is this repository's own release page on github.com. */
function releasePage(release, repository) {
  const url = String(release && release.html_url || "");
  return url.startsWith(`https://github.com/${repository}/releases/`) ? url : null;
}

/** Reads the latest published release (drafts and pre-releases are not "latest" on GitHub). */
async function readLatestRelease({ repository, fetchImpl, signal }) {
  const response = await fetchImpl(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "GodsEye-Desktop-Update-Check", "X-GitHub-Api-Version": "2022-11-28" },
    redirect: "error",
    signal,
  });
  if (response.status === 404) return { state: "none" };
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const text = await response.text();
  if (text.length > RESPONSE_LIMIT_BYTES) throw new Error("GitHub's answer was larger than expected");
  const release = JSON.parse(text);
  const version = String(release && release.tag_name || "");
  if (!parseVersion(version) || release.draft || release.prerelease) return { state: "none" };
  return { state: "found", version: version.replace(/^v/, ""), page: releasePage(release, repository) };
}

function createUpdateCheck({ currentVersion, repository, preferencesFile, fetchImpl = globalThis.fetch, now = () => Date.now(), notify, log = () => {} }) {
  const readPreferences = () => {
    try {
      const value = JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
      return { automatic: value.automatic !== false, lastCheckedAt: Number(value.lastCheckedAt) || 0, notifiedVersion: typeof value.notifiedVersion === "string" ? value.notifiedVersion : "" };
    } catch {
      return { automatic: true, lastCheckedAt: 0, notifiedVersion: "" };
    }
  };
  const writePreferences = (next) => {
    try {
      fs.mkdirSync(path.dirname(preferencesFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(preferencesFile, JSON.stringify(next, null, 2), { mode: 0o600 });
    } catch (error) { log("update preferences not saved: " + (error && error.message)); }
  };
  let timer, controller;

  /** One check. `manual` answers the person even when nothing is new; automatic checks speak only about a new version, once. */
  async function check({ manual = false } = {}) {
    if (!repository) return { state: "unconfigured" };
    if (isLocalBuild(currentVersion)) return { state: "local-build" };
    controller?.abort();
    controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 15_000);
    try {
      const latest = await readLatestRelease({ repository, fetchImpl, signal: controller.signal });
      const preferences = readPreferences();
      writePreferences({ ...preferences, lastCheckedAt: now() });
      if (latest.state !== "found" || compareVersions(latest.version, currentVersion) <= 0) return { state: "current", latest: latest.version || null };
      const result = { state: "newer", version: latest.version, page: latest.page };
      if (manual || preferences.notifiedVersion !== latest.version) {
        writePreferences({ ...readPreferences(), notifiedVersion: latest.version });
        notify?.(result, { manual });
      }
      return result;
    } catch (error) {
      log("update check failed: " + (error && error.message));
      return { state: "failed", reason: error && error.name === "AbortError" ? "GitHub did not answer within 15 seconds." : "GitHub could not be reached." };
    } finally {
      clearTimeout(deadline);
    }
  }

  /** Automatic checks: the first a while after start, then at most once a day while the app stays open. */
  function start() {
    if (!repository || isLocalBuild(currentVersion) || timer) return;
    const schedule = (delay) => {
      timer = setTimeout(async () => {
        timer = undefined;
        const preferences = readPreferences();
        if (preferences.automatic && now() - preferences.lastCheckedAt >= DAY_MS) await check();
        schedule(DAY_MS);
      }, delay);
      timer.unref?.();
    };
    schedule(FIRST_CHECK_DELAY_MS);
  }

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    controller?.abort();
  }

  return {
    check,
    start,
    stop,
    automatic: () => readPreferences().automatic,
    setAutomatic: (automatic) => writePreferences({ ...readPreferences(), automatic: Boolean(automatic) }),
    available: () => Boolean(repository) && !isLocalBuild(currentVersion),
  };
}

module.exports = { createUpdateCheck, compareVersions, parseVersion, githubRepository, isLocalBuild, releasePage, readLatestRelease };
