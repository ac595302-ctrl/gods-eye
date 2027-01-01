[![Install](tabs/install.svg)](../../INSTALL/README.md) [![Install with an agent](tabs/agent.svg)](../../INSTALL/AGENTS.md) [![Docs (current)](tabs/docs-active.svg)](README.md) [![Gallery](tabs/gallery.svg)](GALLERY.md) [![History](tabs/history.svg)](HISTORY.md) [![Vision](tabs/vision.svg)](VISION.md) [![About me](tabs/about.svg)](ABOUT.md) [![Donations](tabs/donations.svg)](DONATIONS.md)

# Release mode and desktop preview

The [Release workflow](../../.github/workflows/release.yml) builds an existing version tag on
`macos-26` (Apple silicon), Windows and Ubuntu. It checks for one nonempty installer
per system, writes `SHA256SUMS.txt` and attaches the files to a draft. Review before
publishing. A rerun refuses to replace assets on a published release. The preview
has no Developer ID, notarization or Windows code signing.

[Install the Electron app](../../INSTALL/README.md) · [Configure providers](../../INSTALL/AGENTS.md)

[Back to Docs](README.md) · [Release downloads](https://github.com/ac595302-ctrl/gods-eye/releases)

## Browser release mode for development

Use Node 24 and install the root dependencies with `npm ci`. Then:

```sh
npm run build
npm start
```

`npm start` launches the compiled backend with `NODE_ENV=production`, serving the built frontend without Vite/HMR. It does not improve the cost of large graphs by itself. Keep the default loopback host; this app is not qualified as an internet-facing, multi-user service.

Configuration and data remain local. `GODS_EYE_ENV_DIR` selects the configuration directory, `GODS_EYE_DATA_DIR` selects the mutable-data directory, and `GODS_EYE_CLIENT_DIST_DIR` selects built client assets. Do not point two active instances at the same databases. Back up both configuration and data before a migration.

## Developer desktop preview

After installing the root dependencies:

```sh
npm run desktop:install
npm run desktop:build
npm run desktop:start
```

The nested desktop dependency tree is intentionally separate. Do not rebuild native dependencies in the root `node_modules` for Electron: that can break the existing Node server. The desktop SQLite package uses its N-API build; `npm --prefix desktop run rebuild` is available for platform verification. Desktop runtime packages are pinned in `desktop/package-lock.json`.

The Electron main process owns one loopback Express backend in a utility process. The renderer has Node integration disabled, sandboxing and context isolation enabled, and no credential-bearing preload bridge. Backend APIs require a per-launch capability added only to requests from the app's main frame. Existing account, read and mutation authorization remains in place. Remote embedded content does not acquire that capability.

Article/source links can request opening a public HTTP(S) URL in the system browser after a native confirmation (Cancel is the default). Unsupported protocols, URLs with embedded credentials and local/private address literals are denied. Remote content is never loaded into the privileged app window, and external redirects cannot replace it. The automated test verifies actual Electron navigation hooks while substituting only the native dialog and OS handoff so it does not launch unrelated browser tabs.

The default port is 3467. A conflict is a visible error; the app does not attach to or kill an existing listener. Stable origin and persistent partition preserve browser settings across launches.

The desktop window defaults to **90% native Chromium zoom** (`webPreferences.zoomFactor: 0.9`), rather than CSS transforms or scaled map coordinates. Browser/web app CSS is unchanged: use Chrome's own 90% setting there so scaling is not applied twice. Reload, route changes and process relaunch are checked at this default zoom in the desktop test. See [Electron zoom preferences](https://www.electronjs.org/docs/latest/api/structures/web-preferences).

The default profile is the OS application-data directory's `GodsEyeDesktopPreview` folder. It has separate `data` and `config` subdirectories. It does not automatically import the browser installation's databases, secrets or browser storage. Custom logos are written into the profile rather than installed resources. `GODS_EYE_DESKTOP_PROFILE` and `GODS_EYE_DESKTOP_PORT` are explicit developer overrides, primarily for disposable tests.

On a Mac, drag the app from the DMG to Applications. **Setup** lets you review the
checklist, engine and key settings and display preferences. **Launch God's Eye**
continues to session selection without requiring credentials. Choose **INITIATE**,
name the new session and press Enter. Later launches skip the initial setup panel.
The packaged app includes its runtime. The launcher checks for updates without delaying startup. Preview builds check GitHub for numbered previews and stable releases, reusing results for four hours. Stable releases check daily and ignore previews. Turn off **Check for Updates Automatically** in the application menu to check only on demand. Only a manual action starts a download.

### Updating from Preview 4 onward

Choose **Update & restart** in the launcher. On macOS, run the app from a writable Applications folder, outside the DMG. Windows uses the installer and portable Linux updates the AppImage in place. On Debian or Ubuntu, **Open installer** hands the verified package to your system software installer. Approve any prompts there, then restart the app. If the app cannot update in place, download the appropriate installer from [Releases](https://github.com/ac595302-ctrl/gods-eye/releases). Your work stays in your profile.

The launcher verifies the release's Ed25519 signature over the exact checksum file, the version and platform names, then the SHA256 of the installer. This is separate from Apple notarization and Windows code signing. Never disable operating system protections to install an update.

### Publishing a launcher update

1. Build the version tag with the Release workflow. Leave it in draft until CI and installed checks pass. Verify the four full downloads against the workflow checksums and GitHub digests.
2. Download the draft's original `SHA256SUMS.txt` and run `node scripts/signDesktopUpdate.mjs VERSION PATH_TO_SHA256SUMS.txt` on the signing machine. VERSION excludes the leading v. The signing key is held outside the repository and CI. Keep an encrypted backup offline. Only the verification key in `desktop/updateKey.cjs` ships.
3. Upload `SHA256SUMS.txt.sig` alongside the unchanged checksum file. Verify it against the embedded public key before publishing. If assets change, repeat verification and signing. A missing or invalid signature stops installation.
4. Forks distributing their own builds must change the repository in both the desktop package and installer and provision their own key pair before distribution.

To prepare a development installer:

```sh
npm run desktop:install
npm run desktop:build
npm run desktop:assets
npm run desktop:installer:mac
```

The generated installer is under `desktop/out/`. On Linux x86-64, `npm run desktop:installer:linux` builds the AppImage and the Debian package from the same unpacked application. The manual Desktop platforms workflow runs the AppImage directly, then installs and removes the Debian package on the hosted Ubuntu VM. For a local test without root, run `xvfb-run -a node scripts/qualifyDebian.mjs debian-report` from the repository root. This verifies and launches an extracted payload. Only the hosted test checks package-manager integration. Builds never publish a GitHub Release automatically. Packaged production dependencies are unpacked for Node workers/native modules; duplicate server bundles and stale frontend chunks are excluded. Playwright browser binaries are not downloaded into the installer.

## Remaining desktop release gates

- Sign/notarize the tested macOS development DMG, qualify platform-specific candidates, and test clean machines/architectures. Launcher downloads require a signed checksum file.
- Qualify OAuth and connector popup flows with real credentials and registered desktop callback URLs. OAuth/local popup windows remain blocked; ordinary public source links use the confirmed system-browser handoff. Google/X login is **not desktop-parity complete**.
- Camera/microphone/location and clipboard-read requests now have native, session-only confirmations, restricted to the main app frame. Remote frames and unrelated device APIs remain denied. Hardware/OS grant paths must still be exercised by the operator; automated tests do not accept real camera/microphone/location prompts. Ordinary main-frame clipboard writes/fullscreen are supported.
- Existing native Codex/ChatGPT authentication and discovery of 10 models were verified on macOS without submitting an AI turn or copying credential bytes. Custom CODEX_HOME/runtime paths are passed through; live inference, connector credentials, browser capture binaries, optional native vector extensions and cross-OS worker behavior still need qualification.
- Implement a backed-up, versioned import/export flow, database rollback and installed-resource cleanup rules. Do not silently share an active browser workspace.
- Measure long-session RAM/startup and crash recovery in the installed app. Electron does not inherently cure renderer memory growth.
- Resolve project licensing before redistribution. `desktop:build` writes `THIRD_PARTY_NOTICES.txt` into the app from the production packages' licence files; that is not a legal review.

## Verification

```sh
npm run lint
npm test
npm run release:test-startup
npm run desktop:test
```

The last two commands require built resources. They create disposable profiles/data, launch real production processes, and close only their owned processes. The desktop test uses port 3468 and should not run concurrently with another desktop smoke test. It uses an empty temporary home to avoid reading existing Codex credentials, checks API denial from subframes, edits a synthetic note, reloads/restarts to check persistence, exercises routes, and retains screenshots outside the repo. It also runs real graph and article/image extraction workers in the packaged runtime. Live AI, account authorization and populated operator databases are not part of this test. Browser compatibility tests cover retired-provider settings preservation and the historical connector shortcut's current destination.

`desktop:test-setup` uses port 3469 for the real launch screen and its file-only setup bridge. `desktop:test-native-discovery` uses port 3470 and intentionally reads the existing native Codex account through its own CLI protocol; run it only with the operator's authorization. It does not log in, submit prompts, copy tokens or print account identifiers. `GODS_EYE_DESKTOP_TEST_EXECUTABLE` selects a packaged executable for the normal/setup tests.

The feed fix is deliberately scoped: individual callers now escape an aborted shared operation even when a transport/body reader never settles; retries no longer join that dead operation. A Stop waiting control exits cold loading without deleting cached stories. Server source selection, article pagination and the restored pre-performance transport remain unchanged and fingerprint-protected.

## Performance and generated files

### Generated-output retention

macOS packaging clears the previous generated `desktop/out` directory and refuses
to overwrite a package that is running. It does not delete installed apps, user
profiles, databases, sign-ins, node_modules or unrelated caches.

For local export, an ignored `desktop/artifact-roots.json` registry selects an
explicit local `artifacts` or `releases` export directory and optional known archive
roots. Keep loose application bundles outside file-provider/synced Documents folders;
those services can add metadata incompatible with strict signature verification.
After **testing** a new package, run
`npm run desktop:publish-local`: it copies the app and installer completely, marks
the finished candidate, prunes older marked app/installer copies, and removes the
duplicate staging output. Framework links and strict signatures are checked before
pruning; only signing-incompatible Finder/resource metadata on the new copy may be
removed, never quarantine/security attributes. The newest complete candidate, running apps, mounted
installers, links, unmarked files and small qualification receipts are preserved.
There is no automatic GitHub release or unsigned updater. Automatic deletion on
Windows/Linux is deferred until process/mount inventory is qualified there.

### Graphics and startup

The later refinement gives sidebar selections a full-width static reflection and
uses centered launch artwork for the native icon. Cold Reader opens show a closeable
preview immediately while the full module/publisher load finishes. Unchanged HTML
is not sanitized on every analysis tick, and stalled reader transports release
their flight state. Floating layouts use their host width, with reachable geometry
and specific Feed/Intel narrow-layout checks. Neural canvases detach before GPU
retirement; the detailed renderer pauses only while the document is hidden.

These
changes do not prove every real-session stutter or total-RAM spike is eliminated.

The October 5 refinement stops idle decorative glass sweeps while preserving the
glass appearance. Neural Overview redraws on demand and wakes for navigation,
camera transitions, data, resizing and recovery. Complete planning/reasoning
modules and file previews load only when requested; no model prompt or graph
content was reduced. All existing production closure limits pass without being
raised. Floating windows use the routed module registry and get fresh lazy owners
on explicit retry; a sticky native browser import failure still cannot be cleared
without a reload, which is never performed automatically.

After building the desktop resources, `npm run desktop:measure-idle` runs a
repeatable empty-profile measurement on port 3481 and writes temporary screenshots
and metrics. It uses synthetic discovery, does not reuse accounts or operator data,
and closes only its owned process/profile. It supports
`GODS_EYE_DESKTOP_TEST_EXECUTABLE` for packaged candidates. CPU/heap samples are not
total RAM, a live-authenticated session benchmark or evidence that all memory growth
is fixed.

The retirement removes the obsolete provider integration from the current source tree. Unsupported saved selections require an explicit supported provider choice; they are not redirected to another provider's credentials. Historical Git commits and operator-owned ignored configuration are not rewritten.

Design references: [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [utility processes](https://www.electronjs.org/docs/latest/api/utility-process), [distribution](https://www.electronjs.org/docs/latest/tutorial/application-distribution), and [SQLite runtime compatibility](https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.0.0).
