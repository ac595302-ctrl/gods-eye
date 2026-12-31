import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const install = path.dirname(fileURLToPath(import.meta.url));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-installer-test-'));
let qaProfile;
const root = path.join(temporary, 'source checkout');
const bin = path.join(temporary, 'bin');
const log = path.join(temporary, 'commands.jsonl');
const mockProfile = path.join(temporary, 'operator-placeholder');
const write = (file, text = 'fixture', mode = 0o600) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const records = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const commands = () => records().map(record => record.command);
const tool = (name, text) => write(path.join(bin, name), '#!/bin/bash\nset -eu\n' + text, 0o700);

try {
  assert.equal(process.versions.node.split('.')[0], '24');
  const pins = Object.fromEntries(fs.readFileSync(path.join(install, 'node-release.txt'), 'utf8').split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split('=')));
  const embedding = fs.readFileSync(path.join(install, '..', 'desktop', 'prepareEmbeddingNode.mjs'), 'utf8');
  assert.ok(embedding.includes(`NODE_VERSION='${pins.version}'`));
  for (const [platform, hash] of Object.entries(pins).filter(([name]) => name !== 'version')) {
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.ok(embedding.includes(`'${platform}':'${hash}'`), `Pins differ for ${platform}`);
  }
  for (const script of ['launch-unix.sh', 'Install-Linux.sh', 'Install-macOS.command']) {
    assert.equal(spawnSync('bash', ['-n', path.join(install, script)]).status, 0);
    assert.ok(fs.statSync(path.join(install, script)).mode & 0o100, `${script} is not executable`);
  }
  const cmd = fs.readFileSync(path.join(install, 'Install-Windows.cmd'), 'utf8');
  assert.match(cmd, /powershell\.exe -NoLogo -NoProfile -File/);
  assert.doesNotMatch(cmd, /ExecutionPolicy/i);
  assert.doesNotMatch(fs.readFileSync(path.join(install, 'install-windows.ps1'), 'utf8'), /Set-ExecutionPolicy|-ExecutionPolicy/i);

  fs.mkdirSync(root, { recursive: true });
  fs.cpSync(install, path.join(root, 'INSTALL'), { recursive: true });
  for (const file of ['package.json', 'package-lock.json', 'desktop/package.json', 'desktop/package-lock.json', 'desktop/build.mjs', 'src/change.ts']) write(path.join(root, file));
  write(path.join(mockProfile, 'preserve.txt'), 'original');
  const stub = path.join(temporary, 'npm-stub.mjs');
  write(stub, `import fs from 'node:fs'; import path from 'node:path';
const command=process.argv.slice(2).join(' '), log=process.env.STUB_LOG;
if(command==='--version'){console.log('11.0.0');process.exit(0);}
fs.appendFileSync(log,JSON.stringify({command,profile:process.env.GODS_EYE_DESKTOP_PROFILE,port:process.env.GODS_EYE_DESKTOP_PORT,collector:process.env.GODS_EYE_NEWS_COLLECTOR})+'\\n');
if(command===process.env.STUB_FAIL)process.exit(7);
const make=file=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture');};
if(command==='ci')for(const file of ['node_modules/.package-lock.json','node_modules/vite/bin/vite.js'])make(file);
if(command==='run desktop:install'){for(const file of ['desktop/node_modules/.package-lock.json','desktop/node_modules/electron/path.txt','desktop/node_modules/electron/dist/'+(process.platform==='darwin'?'Electron.app/Contents/MacOS/Electron':'electron')])make(file);}
if(command==='run desktop:build'){for(const file of ['server.cjs','boot.cjs','workerBoot.cjs','dist/index.html','native-runtime/manifest.json','native-runtime/node','godseyeAgentBridge.cjs','speech-helper','vision-helper','giveback.node','touch.node',...['worldMemoryRead','readerParse','analyticsIntake','originalStore','memoryArchive','embeddingModel','speechModel','datasetIngest','sheetFile'].map(x=>x+'.worker.cjs')])make('desktop/backend/'+file);}
`);
  tool('npm', 'exec "$STUB_NODE" "$STUB_NPM" "$@"');
  tool('xcrun', 'exit 0');
  const port = await new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_NODE: process.execPath, STUB_NPM: stub, STUB_LOG: log,
    GODS_EYE_DESKTOP_PROFILE: mockProfile, GODS_EYE_DESKTOP_PORT: String(port), DISPLAY: ':fixture' };
  const run = (args, extra = {}, expected = 0) => {
    const result = spawnSync(process.execPath, [path.join(root, 'INSTALL/install.mjs'), ...args], { cwd: temporary, env: { ...env, ...extra }, encoding: 'utf8' });
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout + result.stderr;
  };
  assert.match(run(['--dry-run']), /Would run npm ci/);
  assert.deepEqual(commands(), []);
  assert.equal(fs.existsSync(path.join(root, '.cache')), false);
  run(['--no-launch']);
  assert.deepEqual(commands(), ['ci', 'run desktop:install', 'run desktop:build']);
  run([]);
  assert.deepEqual(commands().slice(3), ['run desktop:start']);
  assert.equal(records().at(-1).profile, mockProfile);
  assert.equal(fs.readFileSync(path.join(mockProfile, 'preserve.txt'), 'utf8'), 'original');
  write(path.join(root, 'src/change.ts'), 'changed');
  run(['--no-launch']);
  assert.deepEqual(commands().slice(4), ['run desktop:build']);
  write(path.join(root, 'package-lock.json'), 'changed lock');
  run(['--no-launch']);
  assert.deepEqual(commands().slice(5), ['ci', 'run desktop:build']);
  run(['--rebuild', '--no-launch'], { STUB_FAIL: 'run desktop:build' }, 1);
  run(['--no-launch']);
  assert.deepEqual(commands().slice(7), ['run desktop:build', 'run desktop:build']);
  run(['--fresh-profile']);
  const qa = records().at(-1);
  qaProfile = qa.profile;
  assert.equal(qa.command, 'run desktop:start');
  assert.notEqual(qa.profile, mockProfile);
  assert.notEqual(qa.port, String(port));
  assert.equal(qa.collector, 'off');
  assert.ok(fs.existsSync(qa.profile));
  assert.equal(fs.readFileSync(path.join(mockProfile, 'preserve.txt'), 'utf8'), 'original');

  // Missing Node dry run and a refused altered archive. No network or tar execution.
  tool('node', 'exit 1');
  tool('curl', 'while [ "$#" -gt 0 ]; do if [ "$1" = --output ]; then shift; printf altered > "$1"; exit 0; fi; shift; done; exit 1');
  tool('tar', 'printf unsafe > "$STUB_LOG.tar"; exit 1');
  const unix = args => spawnSync('bash', [path.join(root, 'INSTALL/launch-unix.sh'), ...args], { env, encoding: 'utf8' });
  const missing = unix(['--dry-run']);
  assert.equal(missing.status, 0, missing.stderr);
  assert.match(missing.stdout, /Would download|would download/);
  const refused = unix([]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /SHA-256 mismatch/);
  assert.equal(fs.existsSync(log + '.tar'), false);
  console.log('Pinned runtime manifest, launcher syntax, dry-run, dependency and build decisions, retry, QA isolation and checksum refusal passed.');
} finally {
  if (qaProfile?.startsWith(path.join(os.tmpdir(), 'gods-eye-qa-profile-'))) fs.rmSync(qaProfile, { recursive: true, force: true });
  fs.rmSync(temporary, { recursive: true, force: true });
}
