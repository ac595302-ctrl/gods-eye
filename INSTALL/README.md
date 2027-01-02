[![Install (current)](../docs/public/tabs/install-active.svg)](README.md) [![Install with an agent](../docs/public/tabs/agent.svg)](AGENTS.md) [![Docs](../docs/public/tabs/docs.svg)](../docs/public/README.md) [![Gallery](../docs/public/tabs/gallery.svg)](../docs/public/GALLERY.md) [![History](../docs/public/tabs/history.svg)](../docs/public/HISTORY.md) [![Vision](../docs/public/tabs/vision.svg)](../docs/public/VISION.md) [![About me](../docs/public/tabs/about.svg)](../docs/public/ABOUT.md) [![Donations](../docs/public/tabs/donations.svg)](../docs/public/DONATIONS.md)

# Install God’s Eye Preview

<div align="center">

Choose your computer to download the full desktop app. You can launch it without API keys.

[<picture><source media="(max-width: 359px)" width="122" srcset="../docs/public/downloads/mac.svg"><source media="(min-width: 496px) and (max-width: 660px)" width="198" srcset="../docs/public/downloads/mac.svg"><img alt="Download for Apple silicon Mac" src="../docs/public/downloads/mac.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-mac-arm64.dmg) [<picture><source media="(max-width: 359px)" width="122" srcset="../docs/public/downloads/windows.svg"><source media="(min-width: 496px) and (max-width: 660px)" width="198" srcset="../docs/public/downloads/windows.svg"><img alt="Download for Windows x64" src="../docs/public/downloads/windows.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-win-x64.exe) [<picture><source media="(max-width: 359px)" width="122" srcset="../docs/public/downloads/debian.svg"><source media="(min-width: 496px) and (max-width: 660px)" width="198" srcset="../docs/public/downloads/debian.svg"><img alt="Download for Ubuntu or Debian x64" src="../docs/public/downloads/debian.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-linux-amd64.deb) [<picture><source media="(max-width: 359px)" width="122" srcset="../docs/public/downloads/linux.svg"><source media="(min-width: 496px) and (max-width: 660px)" width="198" srcset="../docs/public/downloads/linux.svg"><img alt="Download for Linux x64 AppImage" src="../docs/public/downloads/linux.svg"></picture>](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/GodsEye-Preview-0.1.0-preview.9-linux-x86_64.AppImage)

[Release notes](https://github.com/ac595302-ctrl/gods-eye/releases/tag/v0.1.0-preview.9) · [SHA256 checksums](https://github.com/ac595302-ctrl/gods-eye/releases/download/v0.1.0-preview.9/SHA256SUMS.txt)

</div>

**Updating from Preview 2?** Quit God’s Eye, [download Preview 9](https://github.com/ac595302-ctrl/gods-eye/releases/tag/v0.1.0-preview.9) and install it over the previous version. Keep your existing profile. Preview 2 skips prereleases. Starting with Preview 4, the launcher checks GitHub and offers **Update & restart**. On Debian or Ubuntu, select **Open installer** and confirm in the package manager. You can review the 4 GB automatic saving limit in **Settings → Memory**.

| Your computer | After downloading |
| --- | --- |
| Mac with Apple silicon | Open the DMG, drag the app to Applications and open it there. |
| Windows x64 | Run the EXE installer. |
| Debian or Ubuntu x64 | Open the DEB with your software installer. |
| Other Linux desktops on x64 | Allow the AppImage to run as a program and open it. |

The Mac app has an ad hoc signature and has not been notarized. The Windows installer is unsigned. You may see a warning or your system may block the app. Review the release notes and verify your download before opening it.

macOS has had the most hands-on testing. If you’re trying Windows or Linux, [tell me how the install went](../docs/public/REQUESTS.md#quick-tests).

For optional AI research, [set up OpenAI Codex CLI or OpenCode CLI 1.x](AGENTS.md#choose-an-ai-engine). One is enough. OpenCode Go requires a paid subscription. You can also use a compatible provider you already have or a free model while available.

Once the Launcher opens, choose **Launch God’s Eye**. [Try the first minute without API keys](../docs/public/INSTALLATION.md#your-first-minute).

## Build from source

These launchers prepare the source checkout on your computer and open the Electron desktop app. Keep this folder inside the complete God's Eye repository, including both package lockfiles. No API key is required to reach the first launch screen. This is a source installation, not a signed or notarized application installer.

### Source launchers

| System | Open this file |
| --- | --- |
| Windows 10/11 | Double-click [Install-Windows.cmd](Install-Windows.cmd) in File Explorer. |
| macOS (Apple silicon or Intel) | Double-click [Install-macOS.command](Install-macOS.command) in Finder. |
| Linux (x64 or ARM64) | Run [Install-Linux.sh](Install-Linux.sh) from a graphical desktop. Use its Run option if your file manager supports executable scripts, or open a terminal in `INSTALL` and run `./Install-Linux.sh`. |

If your copy of a Unix script lost its executable permission, run `chmod +x INSTALL/Install-macOS.command INSTALL/Install-Linux.sh INSTALL/launch-unix.sh` from the repository root.

The first run can take a while, since it installs both locked dependency trees, downloads Electron and compiles the app. Later runs reuse the completed install and compiled desktop resources unless the relevant dependency locks, Node runtime or build inputs changed. Quit God's Eye before updating the source. A running installer or occupied local desktop port is reported instead of terminating the existing application.

The installer uses an existing Node.js 24 installation with npm where available. Otherwise it downloads Node.js **24.22.1** and npm together from the official `nodejs.org` release archive for the current architecture. The same pinned SHA-256 values are used by the project's desktop embedding runtime. The archive is verified before extraction or execution. The fallback tools and installation receipt are kept under the checkout's ignored `.cache/gods-eye-install/` folder. No system-wide Node installation, administrator access or change to PowerShell execution policy is needed.

## Platform prerequisites

- **macOS:** Apple Command Line Tools supply `clang` and `swiftc` for the native desktop helpers. If the installer reports missing tools, run `xcode-select --install`, complete Apple's prompt, and reopen the launcher.
- **Windows:** A local PowerShell execution policy must permit the downloaded source script. The `.cmd` uses the normal PowerShell invocation. If your organization blocks script execution, follow its normal approved policy or use the manual commands below. Native dependency compilation may require the Visual Studio C++ build tools and Python if a compatible prebuilt binary is unavailable.
- **Linux:** Use a graphical desktop with Electron/Chromium runtime libraries installed. On Debian/Ubuntu, common requirements include GTK 3, NSS, ALSA, GBM, X11 and accessibility libraries. If a native npm dependency has no prebuilt binary for your platform, install your distribution's supported Python and C/C++ build toolchain. Run as your regular user, with the Chromium sandbox enabled.

Online access is needed for the first dependency and runtime downloads; disk and memory requirements depend on the architecture and build. Supported Node archives are pinned for x64 and ARM64 on all three systems. Native dependency and OS runtime compatibility still varies by machine.

## Options

Run the appropriate launcher in a terminal, appending any of these options as separate arguments.

| Option | Effect |
| --- | --- |
| `--dry-run` | Prints what would happen without downloading, installing, building or opening a profile. |
| `--no-launch` | Prepares the source app and exits. |
| `--rebuild` | Recompiles the desktop resources, reusing valid dependencies. |
| `--reinstall` | Runs both locked installs again and rebuilds. |
| `--fresh-profile` | Launches against a new temporary QA profile on a separate available loopback port. Background collection is disabled for this launch and the native research executable is deliberately unavailable. A path is printed and the profile is retained for inspection. |

Example on macOS, from the repository root:

```sh
./INSTALL/Install-macOS.command --fresh-profile
```

On Windows use `INSTALL\Install-Windows.cmd --fresh-profile` from Command Prompt. The ordinary launcher uses the app's normal desktop profile (`GodsEyeDesktopPreview` under the OS application-data directory) and port `3467`, honoring explicit existing desktop environment overrides. It does not overwrite browser-workspace data, create an account, run a model or modify an existing profile on disk during the install steps. The Electron app creates and manages its own profile on launch. A fresh profile does not import the normal profile. Remove a disposable QA profile only after quitting its instance and preserving any evidence you need.

## Troubleshooting and manual fallback

If the launcher's terminal reports a failure, fix that error and rerun the same launcher. Successful installs are recorded separately from successful compilation, so a failed build does not mark resources current. Use `--reinstall` if dependencies were manually altered, or `--rebuild` if you intentionally changed build-time environment settings. Do not run two source installers or build two applications against the same active profile. If a crashed installer left an invalid lock, verify no source-installer or desktop process is still active before removing only that checkout's `.cache/gods-eye-install/install.lock` (and `install.lock.recover` if present).

If you already have Node.js 24 and npm, these are the underlying commands, run from the repository root:

```sh
npm ci
npm run desktop:install
npm run desktop:build
npm run desktop:start
```

`npm run desktop:start` opens Electron rather than starting a browser-only web server. See [desktop preview documentation](../docs/public/DESKTOP_PREVIEW.md) for the desktop runtime and existing packaging workflows. Browser release mode is a separate workflow described there.

## Verification for maintainers

The helper logic can be exercised without building the app or downloading dependencies by running `node INSTALL/test-install.mjs` on macOS or Linux with Node 24. It uses a disposable checkout with local command stubs and checks the pinned release manifest against the desktop runtime's pins, install/relaunch/rebuild decisions, failure recovery, dry-run and the fresh-profile environment. The Windows launcher requires native Windows qualification under the intended PowerShell policy.

[Project home](../README.md)
