import { chromium, type FullConfig } from '@playwright/test';

/** Opens the app's entry points once before the first test, so the dev server has compiled them: the first test of a
 * shard used to spend its own 5-second waits on that (agent views, the embedded chart and External Apps failed only
 * there). Used by scripts/runSpecs.mjs; it asserts nothing and a page that does not open is left to its own test. */
export default async function warmServer(config: FullConfig) {
  if (process.env.E2E_WARM !== '1') return;
  const base = config.projects[0]?.use.baseURL;
  if (!base) return;
  // The project's own launch options (scripts/e2eChrome.sh on macOS), so this close cannot wait on a crash handler (F-365).
  const browser = await chromium.launch({ channel: 'chrome', ...config.projects[0]?.use.launchOptions });
  const page = await browser.newPage();
  for (const path of ['/', '/dashboard', '/dashboard/global-feed', '/dashboard/flash-wire', '/dashboard/world-map', '/tests/e2e/fixtures/feed-research.html', '/tests/e2e/fixtures/agent-views.html?engine=codex', '/tests/e2e/fixtures/market-chart.html'])
    // The app keeps live streams open, so a page may never be quiet: six seconds after its load are enough to compile it.
    await page.goto(base + path, { waitUntil: 'load', timeout: 45_000 }).then(() => page.waitForLoadState('networkidle', { timeout: 6_000 })).catch(() => undefined);
  await browser.close();
}
