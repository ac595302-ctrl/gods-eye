import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { practiseBeside } from './practiseDrawings.mjs';
import { ProfileVault } from './profileVault.mjs';
import { writeReceipt } from './receipt.mjs';
import { idleSeconds, launch, quitAll } from './runningApp.mjs';
import { candidateFile, currentRelease, gigabytes, git, megabytes, needRoom, places, say, stagedApp } from './workspace.mjs';

function backupBudget() {
  const gb = Number(process.env.GODS_EYE_BACKUP_GB);
  return (Number.isInteger(gb) && gb >= 1 && gb <= 128 ? gb : 4) * 1e9;
}
const IDLE_BEFORE_INSTALL = 120;
/** Snapshots an install leaves: before this build, and before the two that came earlier. */
export const KEPT_SNAPSHOTS = 3;

/** Installs the qualified package beside the earlier releases: closes the app, stores the closed profile in the vault,
 * points the launcher at the new release, opens it and writes the receipt. A failed backup reopens what was running. */
export async function installBuild(name, { now = false } = {}) {
  const candidate = qualifiedCandidate();
  if (!now && idleSeconds() < IDLE_BEFORE_INSTALL) throw Error('The Mac is in use. Pass --now when the owner agreed.');
  needRoom(new ProfileVault(places.vault, { root: places.root }).list().length ? 4 : 6);
  const label = `${name}-${candidate.commit.slice(0, 8)}`, release = `desktop-release-${label}`, folder = path.join(places.releases, release);
  if (fs.existsSync(folder)) throw Error(`${release} is installed already.`);

  say('closing the app');
  await quitAll(places.app);
  // The new build's drawings are practised while the closed profile is stored: a help, never a reason to stop an install.
  const practice = practiseBeside(stagedApp, places.app).then(say);
  const stored = await storeProfile(`before-${label}`, () => practice);
  await practice;

  fs.mkdirSync(folder);
  execFileSync('cp', ['-c', '-R', stagedApp, folder]);
  const app = places.appOf(release);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  writeReceipt(places, { release, app, commit: candidate.commit, baseline: candidate.baseline, snapshot: stored, qualification: candidate.checks });
  await open(release);
  // The package is installed; its 1.8 GB of build output is made again for the next one.
  fs.rmSync(path.join(places.staging, 'desktop'), { recursive: true, force: true });
  fs.rmSync(candidateFile, { force: true });
  const kept = await new ProfileVault(places.vault, { root: places.root }).retain(KEPT_SNAPSHOTS, backupBudget());
  say(`the stored profile reads back; kept ${kept.left.join(', ')}${kept.removed.length ? `, removed ${kept.removed.length} older` : ''}`);
}

/** Opens an earlier release on the current profile. */
export async function rollBack(release) {
  if (!release || !fs.existsSync(places.appOf(release))) throw Error('Name an installed release.');
  await quitAll(places.app);
  await open(release);
}

function qualifiedCandidate() {
  if (!fs.existsSync(candidateFile)) throw Error('Run package first.');
  const candidate = JSON.parse(fs.readFileSync(candidateFile, 'utf8'));
  const changed = git('diff', '--name-only', candidate.commit, 'HEAD').split('\n').filter(file => file && !file.startsWith('docs/'));
  if (changed.length) throw Error(`The source changed after packaging: ${changed.slice(0, 5).join(', ')}`);
  return candidate;
}

/** Stores the closed profile. When that fails, the app that was running opens again. */
export async function storeProfile(id, beforeReopen = async () => undefined) {
  try {
    const stored = await new ProfileVault(places.vault, { root: places.root }).snapshot(id, places.profile);
    say(`profile stored: ${stored.files} files, ${gigabytes(stored.bytes)} read, ${megabytes(stored.packBytes)} added`);
    return stored;
  } catch (error) {
    await beforeReopen();
    await launch(places, currentRelease()).catch(() => undefined);
    throw error;
  }
}

export async function open(release) {
  execFileSync('ln', ['-sfn', places.appOf(release), places.launcher]);
  const started = await launch(places, release);
  say(`running ${release}, backend up in ${started.bootMs} ms`);
}
