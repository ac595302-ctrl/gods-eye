// Exercise the .deb itself, including the desktop launcher and its payload.
// Local checks extract to a disposable root. Only a hosted CI VM may use apt.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageName = 'gods-eye-desktop-preview';
const binary = 'gods-eye-preview';

export function desktopTarget(entry) {
  const line = entry.split(/\r?\n/).find(row => row.startsWith('Exec='));
  const match = /^Exec=(?:"(\/opt\/[^"]+)"|(\/opt\/\S+))(?:\s+%[uUfF])?\s*$/.exec(line ?? '');
  assert.ok(match, 'Missing desktop executable or unexpected arguments');
  const target = match[1] || match[2];
  assert.equal(path.posix.basename(target), binary);
  assert.equal(path.posix.resolve(target), target);
  return target;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 900_000, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(command + ' failed (' + result.status + ') ' + (result.stderr || '').slice(-1200));
  return result.stdout?.trim();
}

async function hash(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

async function verify(root, report) {
  const menu = path.join(root, 'usr/share/applications');
  const entries = (await fs.readdir(menu)).filter(name => name.endsWith('.desktop'));
  assert.equal(entries.length, 1, 'Expected one desktop entry');
  const launcher = path.join(menu, entries[0]);
  const target = desktopTarget(await fs.readFile(launcher, 'utf8'));
  const executable = path.join(root, target);
  assert.equal(await fs.realpath(executable), executable);
  const stats = await fs.stat(executable);
  assert.ok(stats.isFile() && (stats.mode & 0o111), 'Missing executable bit');
  const asar = path.join(path.dirname(executable), 'resources/app.asar');
  report.launcher = entries[0];
  report.target = target;
  report.appAsarSha256 = await hash(asar);
  assert.equal(report.appAsarSha256, await hash('desktop/out/linux-unpacked/resources/app.asar'));
  return executable;
}

async function qualify() {
  assert.equal(process.platform, 'linux');
  const install = process.argv.includes('--install');
  if (install) {
    assert.ok(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
      && process.env.RUNNER_TEMP, 'Package-manager test requires a disposable GitHub-hosted runner');
    const prior = spawnSync('dpkg-query', ['-W', packageName]);
    assert.equal(prior.status, 1, 'Refusing to replace an existing package');
  }
  const out = path.resolve(process.argv[2] || 'debian-report');
  await fs.mkdir(out, { recursive: true });
  const report = { mode: install ? 'apt install and remove' : 'unprivileged payload extraction', tests: {} };
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-deb-')));
  let installed = false;
  try {
    const names = (await fs.readdir('desktop/out')).filter(name => name.endsWith('.deb'));
    assert.equal(names.length, 1, 'Expected exactly one .deb');
    const file = path.resolve('desktop/out', names[0]);
    report.artifact = names[0];
    report.sha256 = await hash(file);
    const field = name => run('dpkg-deb', ['--field', file, name]);
    assert.equal(field('Package'), packageName);
    report.version = field('Version');
    report.arch = field('Architecture');
    assert.equal(report.arch, 'amd64');
    assert.doesNotMatch(field('Depends'), /libfuse/);
    run('dpkg-deb', ['--extract', file, root]);
    let executable = await verify(root, report);
    if (install) {
      run('sudo', ['apt-get', 'install', '-y', '--no-remove', file], { stdio: 'inherit' });
      installed = true;
      assert.equal(run('dpkg-query', ['-W', '-f=${Version}', packageName]), report.version);
      const actual = await fs.realpath('/usr/bin/' + binary);
      assert.equal(actual, report.target);
      assert.equal(await hash(actual), await hash(executable));
      assert.equal(await hash(path.join('/usr/share/applications', report.launcher)),
        await hash(path.join(root, 'usr/share/applications', report.launcher)));
      executable = actual;
    }
    const env = { ...process.env, GODS_EYE_DESKTOP_TEST_EXECUTABLE: executable };
    const tests = ['testPackagedCandidate'];
    if (process.env.GODS_EYE_INSTALLED_SMOKE_ONLY !== '1') tests.push('qualifyPackagedPlatform');
    for (const name of tests) {
      const result = spawnSync(process.execPath, ['scripts/' + name + '.mjs', out], { env, timeout: 900_000, stdio: 'inherit' });
      report.tests[name] = { exit: result.status, error: result.error?.message, signal: result.signal };
    }
    assert.ok(Object.values(report.tests).every(item => item.exit === 0), 'Debian application tests failed');
  } catch (error) {
    report.failed = error.message;
    process.exitCode = 1;
  } finally {
    if (installed) {
      try {
        run('sudo', ['dpkg', '--remove', packageName], { stdio: 'inherit' });
        for (const file of [report.target, '/usr/bin/' + binary, path.join('/usr/share/applications', report.launcher)]) {
          await assert.rejects(fs.lstat(file), { code: 'ENOENT' });
        }
        report.removed = true;
      } catch (error) {
        report.removalFailed = error.message;
        process.exitCode = 1;
      }
    }
    await fs.writeFile(path.join(out, 'debian-receipt.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    await fs.rm(root, { recursive: true, force: true });
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await qualify();
