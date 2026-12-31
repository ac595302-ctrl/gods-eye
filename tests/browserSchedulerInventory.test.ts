import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('src');
const files: string[] = [];
const walk = (directory: string) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolute);
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(absolute);
  }
};
walk(root);

const browserIntervalOwners = files
  .filter((file) => !file.includes(`${path.sep}server${path.sep}`))
  .flatMap((file) => {
    const source = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    return /\b(?:window\.)?setInterval\s*\(/.test(source) ? [path.relative(process.cwd(), file)] : [];
  });
assert.deepEqual(browserIntervalOwners, [], 'browser recurring work must use the visibility-owned scheduler');

const serverIntervals = files
  .filter((file) => file.includes(`${path.sep}server${path.sep}`))
  .filter((file) => /\bsetInterval\s*\(/.test(fs.readFileSync(file, 'utf8')))
  .map((file) => path.relative(process.cwd(), file))
  .sort();
assert.deepEqual(serverIntervals, [
  'src/features/intel-search/server/runtime/intelRuntimeRoutes.ts',
  'src/features/ask-ai/server/research/streamWriter.ts',
  'src/features/ask-ai/server/research/researchProgress.ts',
  // Reads the quick accounts on X for first reports, only while the person has reading X on; stopped at shutdown.
  'src/features/alerts/server/firstReportWatcher.ts',
  // Sports and Bluesky reuse their own read caches while alert rules are active.
  'src/features/alerts/server/deskAlertSources.ts',
  'src/features/global-feed/server/social/blueskyFeed.ts',
  // Temporary provider metadata must expire even when no video tab is open.
  'src/features/global-feed/server/video/videoRoutes.ts',
  'src/features/analytics/server/intakeService.ts',
  'src/features/external-apps/server/drive/driveBackupService.ts',
  'src/features/investigations/server/evidenceWatchRuntime.ts',
  'src/features/stock-desk/server/market/marketRules.ts',
  // Each owner below stops its interval: the start-up checkpoint and quiet maintenance on server close
  // (serveApplication.ts), the agent-session event stream's heartbeat on request close.
  'src/platform/memory/server/startupCheckpoint.ts',
  'src/platform/memory/server/walCheckpointLane.ts',
  'src/platform/memory/server/quietMaintenance.ts',
  'src/features/ask-ai/server/agentSessions/routes.ts',
  // The heartbeat that Discord asks for while a bot is connected; cleared when the connection closes.
  'src/features/external-apps/server/hub/discordBot.ts',
  // The sign of life of a line to another person's computer while two edit one file; cleared when the line ends.
  'src/platform/studio/together/server/secureLine.ts',
  // Gives memory back while nobody uses the app; stopped when the server closes.
  'src/server/power/idleMemory.ts',
].sort(), 'server-only schedulers remain explicit and independently lifecycle-owned');
const cacheOwner = fs.readFileSync('src/platform/cache/server/boundedRetentionCache.ts', 'utf8');
assert.doesNotMatch(cacheOwner, /setInterval|setTimeout/, 'the facade must not own a duplicate expiry scheduler');
assert.match(cacheOwner, /clear\(\) \{ this\.cache\.clear\(\)/);
const expiryOwner = fs.readFileSync('src/platform/cache/server/boundedJsonTtlCache.ts', 'utf8');
assert.match(expiryOwner, /expiryTimer\.unref/);
assert.match(expiryOwner, /clearTimeout\(this\.expiryTimer\)/);
assert.match(expiryOwner, /if \(!this\.entries\.size\) return/, 'empty caches own no scheduler work');
const streamOwner = fs.readFileSync('src/features/ask-ai/server/research/streamWriter.ts', 'utf8');
assert.match(streamOwner, /clearInterval\(heartbeat\)/);
assert.match(streamOwner, /heartbeat\.unref/);

const driveOwner=fs.readFileSync('src/features/external-apps/server/drive/driveBackupService.ts','utf8');
assert.match(driveOwner,/this\.timer\.unref/);assert.match(driveOwner,/clearInterval\(this\.timer\)/);assert.match(driveOwner,/this\.job\?\.controller\.abort\(\)/);
assert.match(fs.readFileSync('src/server/bootstrap/serveApplication.ts','utf8'),/server\.on\("close", \(\) => \{[\s\S]*?idleMemory\.stop\(\);/,'server close must stop the idle memory scheduler');
assert.match(fs.readFileSync('src/server/bootstrap/serveApplication.ts','utf8'),/server\.on\("close", \(\) => \{[\s\S]*?driveBackup\.stop\(\);/,'server close must stop the Drive backup scheduler');
console.log('Browser scheduler inventory passed with zero raw recurring interval owners.');

const discordOwner=fs.readFileSync('src/features/external-apps/server/hub/discordBot.ts','utf8');
assert.match(discordOwner,/clearInterval\(this\.beat\)/);assert.match(discordOwner,/this\.beat\.unref/);

const progressOwner=fs.readFileSync('src/features/ask-ai/server/research/researchProgress.ts','utf8');
assert.match(progressOwner,/clearInterval\(timer\)/);assert.match(progressOwner,/timer\.unref/);assert.match(progressOwner,/signal\.aborted/);
assert.match(fs.readFileSync('src/features/ask-ai/server/research/researchService.ts','utf8'),/finally \{\s*progress\?\.dispose\(\)/,'each active research turn owns and retires its status timer');

const watchOwner=fs.readFileSync('src/features/investigations/server/evidenceWatchRuntime.ts','utf8');assert.match(watchOwner,/timer\.unref/);assert.match(watchOwner,/clearInterval\(this\.timer\)/);assert.match(watchOwner,/dispose\(\)/);assert.match(watchOwner,/for\(const c of this\.controllers\.values\(\)\)c\.abort/);

// Positive serving-boundary coverage must survive the legacy parity carve-out.
const servingOwner=fs.readFileSync('src/server/bootstrap/serveApplication.ts','utf8');
assert.match(servingOwner,/server\.on\("close", \(\) => \{[\s\S]*?evidenceWatches\.dispose\(\);/,'server close must dispose evidence watches, not only the owner implementation');
assert.match(servingOwner,/server\.on\("close", \(\) => \{[\s\S]*?analyticsIntakeService\.dispose\(\);/,'server close must dispose active intake work');

// Each feed timer must release the server on exit and retire on an explicit close.
const sportsOwner = fs.readFileSync('src/features/alerts/server/deskAlertSources.ts', 'utf8');
const socialOwner = fs.readFileSync('src/features/global-feed/server/social/blueskyFeed.ts', 'utf8');
const videoOwner = fs.readFileSync('src/features/global-feed/server/video/videoRoutes.ts', 'utf8');
assert.match(sportsOwner, /timer\.unref/);
assert.match(sportsOwner, /clearInterval\(timer\)/);
assert.match(fs.readFileSync('src/features/alerts/server/sharedAlerts.ts', 'utf8'), /sportsWatcher\?\.stop\(\)/);
assert.match(socialOwner, /watch\?\.unref/);
assert.match(socialOwner, /clearInterval\(watch\)/);
assert.match(videoOwner, /expiryTimer\.unref/);
assert.match(videoOwner, /clearInterval\(expiryTimer\)/);
const onClose = servingOwner.split('server.on("close", () => {')[1].split('\n  });')[0];
assert.match(onClose, /saveAlertsBeforeExit\(\)/);
assert.match(onClose, /socialFeed\.stop\(\)/);
assert.match(onClose, /stopVideoReads\(app\)/);
