import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shareCopy } from './shareCopy.mjs';
import { OWNER_FILE, sweepEndedRoots } from './testTempSweep.mjs';

const configuredRoot = process.env.PLAYWRIGHT_DATA_DIR?.trim();
const ownsRoot = !configuredRoot;
const dataRoot = configuredRoot
  ? path.resolve(configuredRoot)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-playwright-'));

fs.mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
// F-368: record this run's owner, and remove fixture roots that runs stopped hard left behind.
if (ownsRoot) {
  fs.writeFileSync(path.join(dataRoot, OWNER_FILE), String(process.pid));
  sweepEndedRoots('gods-eye-playwright-', { keep: dataRoot });
}
process.env.GODS_EYE_DATA_DIR = dataRoot;
// The same picture comparison on every computer, whatever was built in this folder before.
process.env.GODS_EYE_VISION_HELPER ??= 'none';
// Predictions answers come from the fixed test model; the server honours this only for a temporary data folder.
process.env.GODS_EYE_PREDICTIONS_FIXTURE_MODEL = '1';
// No fixture asks the live news index.
process.env.GODS_EYE_NEWS_INDEX = 'off';
// No fixture reads real publishers in the background: their stories and photos came into a test after 45 seconds.
process.env.GODS_EYE_NEWS_COLLECTOR = 'off';
// Browser tests never fetch real article photos (newsPhotoKeeper.ts); its unit test covers the keeper.
process.env.GODS_EYE_NEWS_PHOTOS = 'off';
// SEC company facts come from synthetic fixtures (F-407 B3); honoured only for a temporary data folder.
process.env.GODS_EYE_SEC_FIXTURE_DIR = path.resolve('tests/fixtures/sec');
// Worktrees may share node_modules; never overwrite the live dev optimizer.
const viteCache = path.join(dataRoot, 'vite-cache');
process.env.PLAYWRIGHT_VITE_CACHE_DIR = viteCache;
// Preparing the packages for the page takes half a gigabyte of memory and most of the start. With a seed folder (one per
// checkout, named by the caller) a run starts from a copy-on-write copy of the last run's result; Vite itself checks that
// it still fits the lockfile and the settings. The run never writes to the seed while it works, only once at its end.
const viteSeed = process.env.PLAYWRIGHT_VITE_SEED?.trim();
const preparedPackages = (folder) => { try { return Object.keys(JSON.parse(fs.readFileSync(path.join(folder, 'deps', '_metadata.json'), 'utf8')).optimized).length; } catch { return 0; } };
const clonePackages = (from, to) => shareCopy(path.join(from, 'deps'), path.join(to, 'deps'));
if (viteSeed && preparedPackages(viteSeed)) clonePackages(viteSeed, viteCache);
function keepViteSeed() {
  if (!viteSeed || preparedPackages(viteCache) <= preparedPackages(viteSeed)) return;
  const next = `${viteSeed}.${process.pid}`;
  try { clonePackages(viteCache, next); fs.rmSync(viteSeed, { recursive: true, force: true }); fs.renameSync(next, viteSeed); }
  catch { fs.rmSync(next, { recursive: true, force: true }); }
}

function removeOwnedRoot() {
  if (!ownsRoot) return;
  const expectedPrefix = path.join(os.tmpdir(), 'gods-eye-playwright-');
  if (!dataRoot.startsWith(expectedPrefix)) return;
  fs.rmSync(dataRoot, { recursive: true, force: true });
}

// The real server and this owner share one process. Its existing SIGINT/
// SIGTERM handler closes runtime resources and exits; this hook then removes
// only the private root created above. No child can outlive Playwright.
process.once('exit', () => { keepViteSeed(); removeOwnedRoot(); });

await import(new URL('../server.ts', import.meta.url).href);
