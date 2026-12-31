import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { candidateFile, currentRelease, git, needRoom, places, run, say, stagedApp } from './workspace.mjs';

/** Builds the current commit into a package, and qualifies the package against the installed release. Nothing installed is
 * touched; the package waits in the staging folder, named by its commit. */
export function packageBuild() {
  if (git('status', '--porcelain')) throw Error('Commit first: a package names its source.');
  needRoom(3);
  fs.rmSync(candidateFile, { force: true });
  const commit = git('rev-parse', 'HEAD'), baseline = currentRelease();

  // The bundler drops types without reading them: an effect that returned a timer object instead of its stop function was
  // packaged, and leaving the Feed crashed (19 Dec 2026).
  run('types', 'npm', ['run', 'lint']);
  run('build', 'npm', ['run', 'desktop:build']);
  run('icon', 'npm', ['run', 'desktop:assets']);
  run('budgets', 'npm', ['run', 'perf:budget']);
  run('closures', 'npm', ['run', 'perf:closure']);

  const staged = path.join(places.staging, 'desktop');
  fs.rmSync(staged, { recursive: true, force: true });
  execFileSync('cp', ['-c', '-R', path.join(places.root, 'desktop'), staged]);
  execFileSync('xattr', ['-cr', staged]);
  run('pack', 'npm', ['--prefix', staged, 'run', 'pack']);

  const tested = { GODS_EYE_DESKTOP_TEST_EXECUTABLE: places.programOf(stagedApp) };
  run('upgrade test', 'npm', ['run', 'desktop:test-upgrade'], { ...tested, GODS_EYE_DESKTOP_UPGRADE_BASELINE: places.programOf(places.appOf(baseline)) });
  run('node review', 'node', ['scripts/testDesktopNodeReview.mjs'], { ...tested, GE_NODE_REVIEW_OUTPUT: path.join(places.staging, 'node-review') });
  run('desktop test', 'npm', ['run', 'desktop:test'], tested);

  const checks = ['types', 'budgets', 'closures', 'upgrade test', 'node review', 'desktop test'];
  fs.writeFileSync(candidateFile, JSON.stringify({ commit, baseline, qualifiedAt: new Date().toISOString(), checks }));
  say(`qualified ${commit.slice(0, 8)}`);
}
