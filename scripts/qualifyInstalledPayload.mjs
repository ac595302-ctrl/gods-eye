import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bundleExecutable } from './packagedQualification.mjs';

// CI runner ONLY. Refuse to install or uninstall into machine/app defaults.
assert.ok(process.env.CI && process.env.RUNNER_TEMP, 'Requires a disposable CI runner');
const platform = process.platform;
const extension = { darwin: '.dmg', win32: '.exe', linux: '.AppImage' }[platform];
assert.ok(extension, 'Unsupported platform');
const output = path.resolve(process.argv[2] || 'platform-report');
const work = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'godseye-installed-'));
await fs.mkdir(output, { recursive: true });
const report = { platform, arch: process.arch, sourceCommit: process.env.GITHUB_SHA || null, steps: [] };
const command = (file, args, options = {}) => {
  const result = spawnSync(file, args, { stdio: 'inherit', timeout: 15 * 60_000, ...options });
  if (result.error || result.status !== 0) throw Error(`${file} failed: ${result.error || result.status}`);
};
async function hash(file) {
  const digest = createHash('sha256'); for await (const bytes of createReadStream(file)) digest.update(bytes); return digest.digest('hex');
}
async function artifact(folder) {
  const names = (await fs.readdir(folder)).filter(name => name.endsWith(extension));
  assert.equal(names.length, 1, `Expected one ${extension} installer in ${folder}`);
  const file = path.resolve(folder, names[0]);
  assert.ok((await fs.stat(file)).size > 0);
  return { file, sha256: await hash(file) };
}
async function uninstall(folder) {
  const files = await fs.readdir(folder);
  const names = files.filter(name => /^Uninstall.*\.exe$/i.test(name));
  assert.equal(names.length, 1, 'Expected NSIS uninstaller in isolated install directory');
  console.log('Removing the Windows test installation');
  command(path.join(folder, names[0]), ['/S', `_?=${folder}`]);
  // NSIS may leave its own executable in the directory when using _?=.
  for (let attempt = 0; attempt < 30; attempt++) {
    try { await fs.access(path.join(folder, "God's Eye Preview.exe")); }
    catch { return; }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw Error('NSIS uninstall did not remove the installed application');
}
async function install(candidate, label) {
  const target = path.join(work, label);
  const entry = { label, artifact: path.basename(candidate.file), artifactSha256: candidate.sha256 };
  report.steps.push(entry);
  let executable;
  if (platform === 'win32') {
    // /D must be the last argument and NSIS expects it unquoted.
    console.log('Installing the Windows package in the disposable profile');
    command(candidate.file, ['/S', `/D=${target}`], { windowsVerbatimArguments: true });
    executable = path.join(target, "God's Eye Preview.exe");
    entry.mode = 'NSIS silent installed payload';
  } else if (platform === 'darwin') {
    const mount = path.join(work, label + '-mount');
    await fs.mkdir(mount);
    command('hdiutil', ['attach', candidate.file, '-readonly', '-nobrowse', '-mountpoint', mount]);
    try {
      const bundles = (await fs.readdir(mount)).filter(name => name.endsWith('.app'));
      assert.equal(bundles.length, 1, 'Expected one application on mounted DMG');
      await fs.mkdir(target);
      const bundle = path.join(target, bundles[0]);
      command('ditto', [path.join(mount, bundles[0]), bundle]);
      executable = bundleExecutable(bundle);
      // Check the installed copy. A working Electron binary can still have a generic Dock icon.
      if (label === 'candidate') {
        const icon = execFileSync('plutil', ['-extract', 'CFBundleIconFile', 'raw', '-o', '-',
          path.join(bundle, 'Contents', 'Info.plist')], {encoding: 'utf8', timeout: 10000}).trim();
        assert.equal(icon, 'icon.icns');
        const installedIcon = await hash(path.join(bundle, 'Contents', 'Resources', icon));
        assert.equal(installedIcon, await hash(path.resolve('desktop/assets/icon.icns')));
        entry.dockIconSha256 = installedIcon;
      }
    } finally { command('hdiutil', ['detach', mount]); }
    entry.mode = 'mounted DMG and copied application';
  } else {
    executable = candidate.file;
    await fs.chmod(executable, 0o755);
    entry.mode = 'direct AppImage execution (FUSE; no extraction fallback)';
  }
  assert.ok((await fs.stat(executable)).isFile());
  entry.executable = path.basename(executable); entry.executableSha256 = await hash(executable); entry.installed = true;
  return { target, executable, entry };
}
let installed;
try {
  const candidate = await artifact('desktop/out');
  const baselineFolder = process.env.GODS_EYE_UPGRADE_ARTIFACT_DIRECTORY;
  let baseline;
  if (baselineFolder) {
    baseline = await install(await artifact(baselineFolder), 'baseline');
    if (platform === 'win32') {
      const retained = path.join(work, 'baseline-payload');
      await fs.cp(baseline.target, retained, { recursive: true });
      await uninstall(baseline.target);
      baseline.entry.uninstalled = true;
      baseline.executable = path.join(retained, path.basename(baseline.executable));
      assert.equal(await hash(baseline.executable), baseline.entry.executableSha256);
      baseline.entry.upgradeMode = 'verified installed payload copied before NSIS replacement';
    }
  }
  installed = await install(candidate, 'candidate');
  const env = { ...process.env, GODS_EYE_DESKTOP_TEST_EXECUTABLE: installed.executable };
  console.log('Starting installed application checks');
  command(process.execPath, ['scripts/testPackagedCandidate.mjs'], { env });
  installed.entry.smokePassed = true;
  if (process.env.GODS_EYE_INSTALLED_SMOKE_ONLY !== '1') {
    command(process.execPath, ['scripts/qualifyPackagedPlatform.mjs', output], { env });
    installed.entry.platformPassed = true;
    if (baseline) {
      command(process.execPath, ['scripts/testDesktopProfileUpgrade.mjs'], { env: { ...env, GODS_EYE_DESKTOP_UPGRADE_BASELINE: baseline.executable } });
      installed.entry.upgradePassed = true;
    } else {
      installed.entry.upgrade = 'not qualified: previous installer not supplied';
    }
  }
  if (platform === 'win32') { await uninstall(installed.target); installed.entry.uninstalled = true; installed = undefined; }
  else if (platform === 'darwin') { await fs.rm(installed.target, { recursive: true }); installed.entry.uninstalled = true; }
  else installed.entry.uninstalled = 'not applicable: AppImage is portable';
} catch (error) {
  report.failed = String(error.message); process.exitCode = 1;
} finally {
  if (platform === 'win32' && installed) {
    try { await uninstall(installed.target); installed.entry.uninstalled = true; }
    catch (error) { report.cleanupFailed = String(error.message); process.exitCode = 1; }
  }
  await fs.writeFile(path.join(output, 'installer-receipt.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await fs.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
