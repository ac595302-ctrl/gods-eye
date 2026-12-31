import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, '.cache', 'gods-eye-install');
const receiptPath = path.join(cache, 'installation.json');
const lockPath = path.join(cache, 'install.lock');
const runtime = [process.platform, process.arch, process.versions.node].join('/');
const allowedOptions = new Set(['--dry-run', '--no-launch', '--rebuild', '--reinstall', '--fresh-profile', '--help', '-h']);
const options = new Set(process.argv.slice(2));
const dry = options.has('--dry-run');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function usage() {
  console.log(`Usage: Install [--dry-run] [--no-launch] [--rebuild] [--reinstall] [--fresh-profile]
  No options        Install or update if needed, then open the Electron application.
  --dry-run         Print the plan without installing, building or opening a profile.
  --no-launch       Prepare the source checkout without opening the application.
  --rebuild         Rebuild desktop resources even if source has not changed.
  --reinstall       Reinstall both locked dependency trees and rebuild.
  --fresh-profile   Open with a new temporary QA profile and a separate loopback port.`);
}

const exists = relative => fs.existsSync(path.join(root, relative));
const nonempty = relative => {
  try { return fs.statSync(path.join(root, relative)).isFile() && fs.statSync(path.join(root, relative)).size > 0; }
  catch { return false; }
};

function hashFiles(relatives, skip = () => false) {
  const hash = createHash('sha256');
  let buffer;
  hash.update(runtime);
  const visit = relative => {
    if (skip(relative)) return;
    const full = path.join(root, relative);
    let stat;
    try { stat = fs.lstatSync(full); }
    catch (error) { if (error.code === 'ENOENT') { hash.update(`${relative}\0missing\0`); return; } throw error; }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(full).sort()) visit(path.posix.join(relative, name));
    } else if (stat.isFile()) {
      hash.update(`${relative}\0${stat.size}\0`);
      // Keep the same content-based check for large bundled models without
      // allocating a buffer the size of every asset on subsequent starts.
      if (stat.size < 256 * 1024) hash.update(fs.readFileSync(full));
      else {
        buffer ??= Buffer.allocUnsafe(256 * 1024);
        const file = fs.openSync(full, 'r');
        try {
          let count;
          while ((count = fs.readSync(file, buffer, 0, buffer.length, null)) > 0) {
            hash.update(buffer.subarray(0, count));
          }
        } finally { fs.closeSync(file); }
      }
    } else if (stat.isSymbolicLink()) {
      throw Error(`Build input is a symbolic link: ${relative}. Use a source checkout with ordinary files.`);
    }
  };
  for (const relative of relatives) visit(relative);
  return hash.digest('hex');
}

function buildFingerprint() {
  // Hash actual build inputs, excluding generated desktop output and dependency trees.
  // Root .env files can affect Vite compilation. Only their digest is included in the
  // local receipt; neither variable names nor values are printed or stored separately.
  const envFiles = fs.readdirSync(root).filter(name => /^\.env(?:\.|$)/.test(name)).sort();
  return hashFiles(['package.json', 'package-lock.json', 'server.ts', 'index.html', 'vite.config.ts', 'tsconfig.json',
    'metadata.json', 'LICENSE', 'src', 'public', 'scripts', 'generated', 'desktop', ...envFiles], relative =>
    relative === 'desktop/node_modules' || relative === 'desktop/backend' || relative === 'desktop/out' || relative === 'desktop/assets' ||
    relative === 'desktop/artifact-roots.json' || relative.split('/').some(name => name === '.DS_Store' || name === '.git' || name.endsWith('.log')));
}

function electronInstalled() {
  if (!nonempty('desktop/node_modules/.package-lock.json') || !nonempty('desktop/node_modules/electron/path.txt')) return false;
  const executable = process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : process.platform === 'win32' ? 'electron.exe' : 'electron';
  return nonempty(`desktop/node_modules/electron/dist/${executable}`);
}
function resourcesBuilt() {
  const workerNames = ['worldMemoryRead', 'readerParse', 'analyticsIntake', 'originalStore', 'memoryArchive', 'embeddingModel', 'speechModel', 'datasetIngest', 'sheetFile'];
  const files = ['server.cjs', 'boot.cjs', 'workerBoot.cjs', 'dist/index.html', 'native-runtime/manifest.json',
    `native-runtime/${process.platform === 'win32' ? 'node.exe' : 'node'}`, 'godseyeAgentBridge.cjs', ...workerNames.map(name => `${name}.worker.cjs`)];
  if (process.platform === 'darwin') files.push('speech-helper', 'vision-helper', 'giveback.node', 'touch.node');
  return files.every(file => nonempty(`desktop/backend/${file}`));
}
function readReceipt() {
  try { const value = JSON.parse(fs.readFileSync(receiptPath, 'utf8')); if (value.version === 1) return value; }
  catch { /* A missing or interrupted receipt requires installation again. */ }
  return { version: 1 };
}
function writeReceipt(receipt) {
  const temporary = `${receiptPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(temporary, receiptPath);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function plan() {
  const receipt = readReceipt();
  const rootDeps = hashFiles(['package.json', 'package-lock.json']);
  const desktopDeps = hashFiles(['desktop/package.json', 'desktop/package-lock.json']);
  const installRoot = options.has('--reinstall') || receipt.rootDeps !== rootDeps || !nonempty('node_modules/.package-lock.json') || !nonempty('node_modules/vite/bin/vite.js');
  const installDesktop = options.has('--reinstall') || receipt.desktopDeps !== desktopDeps || !electronInstalled();
  const build = installRoot || installDesktop || options.has('--rebuild') || !resourcesBuilt() || receipt.build !== buildFingerprint();
  return { receipt, rootDeps, desktopDeps, installRoot, installDesktop, build };
}

function livePid(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}
function acquire() {
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
  const claim = () => fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx', mode: 0o600 });
  try { claim(); return; }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const busy = () => Error('This source installer is already active. Return to the running application, or quit it before retrying.');
  const guard = `${lockPath}.recover`;
  try { fs.writeFileSync(guard, String(process.pid), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code === 'EEXIST') throw busy(); throw error; }
  try {
    // Serialize stale-lock recovery. A new process may claim the lock after
    // removal; the exclusive write below then fails without touching its lock.
    const owner = Number(fs.readFileSync(lockPath, 'utf8'));
    if (!Number.isInteger(owner) || owner <= 0 || livePid(owner)) throw busy();
    fs.rmSync(lockPath, { force: true });
    try { claim(); }
    catch (error) { if (error.code === 'EEXIST') throw busy(); throw error; }
  } finally { fs.rmSync(guard, { force: true }); }
}

function release() {
  try { if (Number(fs.readFileSync(lockPath, 'utf8')) === process.pid) fs.rmSync(lockPath); }
  catch { /* The lock is exclusively owned by this process. */ }
}

function portNumber() {
  const port = Number(process.env.GODS_EYE_DESKTOP_PORT || 3467);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('GODS_EYE_DESKTOP_PORT must be between 1024 and 65535.');
  return port;
}
function freePort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', error => reject(Error(`Loopback port ${port || 'allocation'} is unavailable (${error.code}). Quit the existing desktop instance before retrying.`)));
    server.listen(port, '127.0.0.1', () => {
      const selected = server.address().port;
      server.close(error => error ? reject(error) : resolve(selected));
    });
  });
}
function assertOrdinaryDependencies(relative) {
  if (exists(relative) && fs.lstatSync(path.join(root, relative)).isSymbolicLink()) {
    throw Error(`${relative} points outside the checkout. Use an ordinary source copy before running npm ci.`);
  }
}
function preflight(installRoot, installDesktop, build) {
  if (installRoot) assertOrdinaryDependencies('node_modules');
  if (installDesktop) assertOrdinaryDependencies('desktop/node_modules');
  if (build && process.platform === 'darwin') {
    for (const program of ['clang', 'swiftc']) {
      if (spawnSync('xcrun', ['--find', program], { stdio: 'ignore' }).status !== 0) {
        throw Error('Apple Command Line Tools are needed for the desktop build. Run xcode-select --install, finish the Apple prompt, then retry.');
      }
    }
  }
  if (!options.has('--no-launch') && process.platform === 'linux') {
    if (typeof process.getuid === 'function' && process.getuid() === 0) throw Error('Launch the Electron application from a normal user account.');
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) throw Error('An active graphical desktop is required. Use --no-launch to prepare the app on a headless machine.');
  }
}

const childEnv = () => ({ ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=6144' });
function run(args, environment = childEnv()) {
  console.log(`\n> npm ${args.join(' ')}`);
  return new Promise((resolve, reject) => {
    // The arguments here are fixed installer commands, never forwarded user input.
    const child = spawn(npm, args, { cwd: root, env: environment, stdio: 'inherit', shell: process.platform === 'win32' });
    child.once('error', error => reject(Error(`Could not start npm: ${error.message}`)));
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(Error(`npm ${args.join(' ')} failed (${code ?? signal}). Fix the reported error and retry.`)));
  });
}

async function launchEnvironment() {
  const environment = childEnv();
  if (options.has('--fresh-profile')) {
    const port = await freePort(0);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-qa-profile-'));
    Object.assign(environment, {
      GODS_EYE_DESKTOP_PROFILE: profile, GODS_EYE_DESKTOP_PORT: String(port),
      GODS_EYE_CODEX_PATH: path.join(profile, 'native-research-disabled'),
      GODS_EYE_NEWS_COLLECTOR: 'off', GODS_EYE_NEWS_PHOTOS: 'off', GODS_EYE_WORLD_DATASETS: 'off', GODS_EYE_STORAGE_MAINTENANCE: 'off',
    });
    console.log(`QA profile: ${profile}\nLoopback port: ${port}\nBackground collection is disabled for this QA session. The profile is retained for inspection.`);
  }
  return environment;
}

async function main() {
  for (const option of options) if (!allowedOptions.has(option)) throw Error(`Unknown option ${option}. Use --help.`);
  if (options.has('--help') || options.has('-h')) { usage(); return; }
  if (process.versions.node.split('.')[0] !== '24') throw Error('The source installer needs Node 24. Start it through the platform launcher.');
  for (const required of ['package.json', 'package-lock.json', 'desktop/package.json', 'desktop/package-lock.json', 'desktop/build.mjs']) {
    if (!exists(required)) throw Error(`Missing ${required}. Keep INSTALL in the complete source checkout.`);
  }
  if (dry) {
    const current = plan();
    console.log(`Dry run (Node ${process.versions.node}, ${process.platform}/${process.arch}) in ${root}`);
    console.log(current.installRoot ? 'Would run npm ci' : 'Root dependencies are ready');
    console.log(current.installDesktop ? 'Would run npm run desktop:install' : 'Desktop dependencies are ready');
    console.log(current.build ? 'Would run npm run desktop:build' : 'Desktop resources are current');
    console.log(options.has('--no-launch') ? 'Would not launch' : options.has('--fresh-profile') ? 'Would launch Electron with a new QA profile and loopback port' : 'Would run npm run desktop:start');
    return;
  }
  acquire();
  try {
    const { receipt, rootDeps, desktopDeps, installRoot, installDesktop, build } = plan();
    preflight(installRoot, installDesktop, build);
    // Do not replace dependencies or backend resources while the desktop's
    // normal loopback port belongs to another process. No processes are killed.
    if (build || (!options.has('--no-launch') && !options.has('--fresh-profile'))) await freePort(portNumber());
    if (build) { delete receipt.build; writeReceipt(receipt); }
    if (installRoot) {
      delete receipt.rootDeps; writeReceipt(receipt);
      await run(['ci']);
      if (!nonempty('node_modules/.package-lock.json') || !nonempty('node_modules/vite/bin/vite.js')) throw Error('Root dependency installation did not produce its expected files.');
      receipt.rootDeps = rootDeps; writeReceipt(receipt);
    } else console.log('Root dependencies are current.');
    if (installDesktop) {
      delete receipt.desktopDeps; writeReceipt(receipt);
      await run(['run', 'desktop:install']);
      if (!electronInstalled()) throw Error('Electron installation did not produce its executable.');
      receipt.desktopDeps = desktopDeps; writeReceipt(receipt);
    } else console.log('Desktop dependencies are current.');
    if (build) {
      const inputs = buildFingerprint();
      await run(['run', 'desktop:build']);
      if (!resourcesBuilt()) throw Error('Desktop build did not produce the required resources.');
      if (buildFingerprint() !== inputs) throw Error('Build inputs changed during compilation. Retry so the desktop resources match the source.');
      receipt.build = inputs; writeReceipt(receipt);
    } else console.log('Desktop resources are current.');
    if (!options.has('--no-launch')) await run(['run', 'desktop:start'], await launchEnvironment());
    else console.log('Ready. Run the platform launcher again to open Electron.');
  } finally { release(); }
}

main().catch(error => { console.error(`\nGod's Eye source installation stopped. ${error.message}`); process.exitCode = 1; });
