# Installation and first run

[Documentation home](../../README.md) · [Overview](OVERVIEW.md) · [Architecture](ARCHITECTURE.md)

## Start here

[Download the desktop app](../../README.md#preview) · [Build from source](../../INSTALL/README.md) · [Set up with a coding agent](../../INSTALL/AGENTS.md)

macOS has had the most hands-on testing. Start with the installer for your system. Use the source helpers if there’s no matching download or you want to work on the code.

You can try the workspace without an account. To use AI, [connect OpenAI Codex CLI or OpenCode CLI 1.x](../../INSTALL/AGENTS.md#choose-an-ai-engine). The guide covers model access and billing.

## Desktop app

**Updating from Preview 2?** Quit God’s Eye, [download Preview 5](https://github.com/ac595302-ctrl/gods-eye/releases/tag/v0.1.0-preview.5) and install it over the previous version. Keep your existing profile. Preview 2 skips prereleases. Starting with Preview 4, the launcher checks GitHub and offers **Update & restart**. On Debian or Ubuntu, select **Open installer** and confirm in the package manager. You can review the 4 GB automatic saving limit in **Settings → Memory**.

1. Look for your platform under [GitHub Releases](https://github.com/ac595302-ctrl/gods-eye/releases).
   Check the published SHA-256 and read the signing notes. The packaged app includes
   its runtime. You do not need Node.js or npm for the desktop version.
2. On an Apple silicon Mac, open the DMG and drag the app to Applications. The
   preview has no Apple Developer ID signature or notarization. Follow your
   device's software policy if macOS shows a warning.
3. On first launch, choose **Launch God's Eye** to continue. **Setup** is optional.
   It shows the integration checklist, API keys, engines and display preferences.
   Maps and AI have separate setup steps. You can launch without either.
4. Choose **INITIATE**, name your session and press Enter. On later launches, use
   **RESUME** or **SESSIONS** to reopen saved work. Every normal app start returns to the Launcher. Your setup choices persist. Desktop and browser profiles are separate.

To keep the blue eye icon on a Mac, open **God’s Eye Preview** from Applications, then Control-click its Dock icon and choose **Options → Keep in Dock**.

### Windows on x86-64

Download the Windows installer from the matching release. In PowerShell run
`Get-FileHash .\filename.exe -Algorithm SHA256` with the actual file name. Compare
with the matching entry in `SHA256SUMS.txt`. If it matches and your device allows
the unsigned preview, open the installer and launch God's Eye from Start.

### Linux on x86-64

For Debian or Ubuntu, download the `.deb`. In its download folder, run `sudo apt install ./filename.deb`, substituting the exact verified file name. Launch **Gods Eye Preview** from the application menu. Install a later version the same way. To remove the app, run `sudo apt remove gods-eye-desktop-preview`. Your workspace stays in your user profile.

For the portable version, make the verified AppImage executable and run it. If your system blocks FUSE mounts, use the package above or the runtime’s one-shot extraction option. Substitute the exact download name.

```sh
chmod +x ./filename.AppImage
./filename.AppImage --appimage-extract-and-run
```

Extraction needs temporary disk space. Close one copy before starting another. You can explore the notice map without a Maps key. The Google globe requires your own key.

## Your first minute

Start a session in the full desktop app. You can skip **Setup** and come back to it later. These steps use public feeds over the internet and don’t need an AI account or an API key.

1. Open **Global Feed**. Pick a headline that has a row of publisher icons. Click the publisher count or **View coverage**.
2. Compare the first two headlines. Do they agree on what happened? Open a report to see who the publisher is quoting.
3. Open **World Map** and select **Open notice map** below the Google Maps prompt. Pick a notice and check its location and dates. The 3D globe needs a Maps key. The notice map works without one.

If the feeds are still loading, [try three sample reports in Analytics](OVERVIEW.md#try-it-without-an-account). You can also [browse the screenshots](TOUR.md) before installing.

The remaining steps describe building Electron from source and the optional development server.

## Requirements

- Node.js 24 (or 22.13 or newer in the 22 line) and npm; CI uses Node 24.
- Platform build tools if prebuilt native dependencies are unavailable.
- Internet access for external data, models, account connections and provider maps.
- Provider-specific credentials/permissions only for the integrations you choose.

## Install

```sh
git clone https://github.com/ac595302-ctrl/gods-eye.git
cd gods-eye
npm ci
npm run desktop:install
npm run desktop:build
npm run desktop:start
```

Use the repository's lockfile. Avoid forced dependency upgrades as a setup workaround.

## Browser development only

```sh
npm run dev
```

Open `http://127.0.0.1:3000`, select **INITIATE**, and try local tools first.
This launches the unified API + Vite development UI, not two separate servers.
It includes file watching and development compilation. Stop it before another process
tries to use the same port; do not kill an unrelated listener just to claim the port.

## Release-mode serving

```sh
npm run build
npm start
```

`npm start` runs `dist/server.cjs` with `NODE_ENV=production` and serves the built files.
`npm run preview` is a Vite preview command, not the full integrated backend.

## Local data and credentials

Default server-owned data lives in ignored `.data/` under the checkout; an explicit
`GODS_EYE_DATA_DIR` selects another directory. Browser storage is separate and tied
to its browser profile/origin. Changing browsers, origins or ports does not migrate it.

Use [External Apps setup](../EXTERNAL_APPS_SETUP.md) for native research engines,
account connections, OAuth callbacks and the evidence vault. Never regenerate existing
vault/Memory keys during an upgrade; encrypted data may depend on them. Do not commit
`.env`, `.env.local`, databases, browser profiles or private source exports.

## Upgrade and migration precautions

Export important browser artifacts and make a consistent server-data backup first.
Stop the writer or use the supported online backup mechanism; copying an active SQLite
database without its transaction state is not a reliable backup. Preserve encryption keys.
Do not automatically copy private data into a new desktop profile or cloud deployment.

The desktop app keeps its own workspace, outside the installed files. It does not import the
data of a browser installation.

### Optional Ontario teacher register

Intel Search skips this provider by default. If the register has issued you an authorized session for API access, set `OCT_PUBLIC_REGISTER_CSID` in the environment of the local server. Keep it out of shared files and logs. You can also [search the register directly](https://apps.oct.ca/FindATeacher/members).
