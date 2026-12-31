import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function bundleExecutable(bundle) {
  const name = execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')], { encoding: 'utf8', timeout: 10_000 }).trim();
  assert.ok(name && path.basename(name) === name && name !== '.' && name !== '..', 'Invalid bundle executable name');
  const root = fs.realpathSync(path.join(bundle, 'Contents', 'MacOS'));
  const file = fs.realpathSync(path.join(root, name));
  assert.equal(path.dirname(file), root, 'Bundle executable must remain inside Contents/MacOS');
  assert.ok(fs.statSync(file).isFile());
  return file;
}

// The installer runner supplies an explicit path. Standalone unpacked smoke
// tests may discover exactly one candidate from a clean build output.
export function packagedExecutable({ explicit = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE, root = path.resolve('desktop/out'), platform = process.platform } = {}) {
  const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };
  if (explicit) {
    const file = path.resolve(explicit);
    if (!isFile(file)) throw Error(`Packaged executable does not exist: ${file}`);
    return file;
  }
  const names = platform === 'win32' ? ["God's Eye Preview.exe"] : ['gods-eye-preview', 'gods-eye-desktop-preview'];
  const folders = fs.readdirSync(root, { withFileTypes: true }).filter(item => item.isDirectory()).map(item => path.join(root, item.name));
  const candidates = folders.flatMap(folder => platform === 'darwin'
    ? fs.readdirSync(folder).filter(name => name.endsWith('.app')).map(name => bundleExecutable(path.join(folder, name)))
    : names.map(name => path.join(folder, name))).filter(isFile);
  if (candidates.length !== 1) throw Error(`Expected exactly one ${platform} packaged executable; found ${candidates.length}. Set GODS_EYE_DESKTOP_TEST_EXECUTABLE to select explicitly.`);
  return path.resolve(candidates[0]);
}

export function qualificationEnvironment(profile, port) {
  // Suppress release-check traffic for tagged installers on disposable profiles.
  const config = path.join(profile, 'config');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'update-check.json'), JSON.stringify({ automatic: false }), { mode: 0o600 });
  const keep = ['PATH', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'ProgramFiles', 'ProgramFiles(x86)', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];
  return { ...Object.fromEntries(keep.filter(key => process.env[key]).map(key => [key, process.env[key]])),
    GODS_EYE_DESKTOP_PROFILE: profile, GODS_EYE_DESKTOP_PORT: String(port), GODS_EYE_DESKTOP_SKIP_SETUP: '1',
    GODS_EYE_CODEX_PATH: path.join(profile, 'native-research-disabled'), GODS_EYE_NEWS_COLLECTOR: 'off', GODS_EYE_NEWS_PHOTOS: 'off', GODS_EYE_WORLD_DATASETS: 'off', GODS_EYE_STORAGE_MAINTENANCE: 'off' };
}
export const qualificationArgs = () => process.platform === 'linux' ? ['--no-sandbox'] : [];
export async function verifyDesktop(desktop, page, profile, origin) {
  const identity = await desktop.evaluate(({ app }) => ({ executable: process.execPath, profile: app.getPath('userData'), packaged: app.isPackaged }));
  assert.equal(path.resolve(identity.profile), path.resolve(profile));
  assert.equal(identity.packaged, true);
  assert.equal(new URL(page.url()).origin, origin);
  const result = await page.evaluate(async () => {
    const response = await fetch('/api/health');
    return { status: response.status, body: await response.json() };
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'ok');
  assert.equal(result.body.environment, 'production');
  return identity;
}

export async function closeDesktop(desktop, origin) {
  if (!desktop) return;
  const child = desktop.process();
  const stopped = new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once('exit', resolve);
  });
  let timeout;
  try {
    await Promise.race([desktop.close().then(() => stopped), new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Packaged process did not exit cleanly')), 15_000); })]);
    assert.equal(child.signalCode, null, 'Packaged process exited by signal');
    assert.equal(child.exitCode, 0, 'Packaged process did not exit successfully');
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    try { await fetch(origin + '/api/health', { signal: AbortSignal.timeout(500) }); }
    catch { return; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('Packaged backend still accepts requests after process exit');
}
