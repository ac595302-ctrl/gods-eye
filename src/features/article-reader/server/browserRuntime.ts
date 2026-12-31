import fs from 'node:fs';
import { BrowserLeasePool } from '../../../platform/browser/server/browserLeasePool';
import { windowsBrowserPaths } from '../../../platform/browser/server/windowsBrowsers';

export function createReaderBrowserPool(readEnv: (...names: string[]) => string) {
  // The preserved list below has no Windows paths, so an installed browser stands in for the configured one there.
  const getEnv = (...names: string[]) => readEnv(...names) || windowsBrowserPaths().find((candidate) => fs.existsSync(candidate)) || "";
  // BEGIN PRESERVED READER BROWSER OWNER
const secureBrowserPool = new BrowserLeasePool(async () => {
    const { chromium } = await import("playwright-core");
    const configured = getEnv("PLAYWRIGHT_CHROMIUM_EXECUTABLE");
    const candidates = [
      configured,
      process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "",
      process.platform === "darwin" ? "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" : "",
      process.platform === "linux" ? "/usr/bin/google-chrome" : "",
      process.platform === "linux" ? "/usr/bin/chromium" : "",
      process.platform === "linux" ? "/usr/bin/chromium-browser" : "",
      chromium.executablePath(),
    ].filter(Boolean);
    const executablePath = candidates.find((candidate) => fs.existsSync(candidate));
    if (!executablePath) throw new Error("No Chromium executable is available");
    return chromium.launch({
      headless: true,
      executablePath,
      chromiumSandbox: true,
      ignoreDefaultArgs: ["--enable-automation"],
      args: [
        "--disable-background-networking",
        "--disable-default-apps",
        "--disable-extensions",
        "--disable-sync",
        "--no-first-run",
      ],
    });
});
  // END PRESERVED READER BROWSER OWNER
  return secureBrowserPool;
}
