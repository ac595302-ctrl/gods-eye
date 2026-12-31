/** The server must never leave a child running (26 Nov 2026: ten orphaned `opencode serve` processes filled memory
 * and disk). This starts the real server with stand-in `opencode` and `codex` programs, lets it start both, ends it
 * four ways and checks that every process they made is gone and every temporary folder is removed. The stand-ins are
 * deliberately stubborn: each has a helper that ignores SIGTERM, and the Codex stand-in ignores the end of its input.
 * No real OpenCode, Codex, account or model is used. */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Alive and not a zombie. A zombie has exited and holds no memory or files; it waits only for its parent (on Linux an
 * orphan's new parent, which may collect it late) to read its status, and kill(pid, 0) still succeeds for it. */
const running = (pid: number) => {
  try { process.kill(pid, 0); } catch { return false; }
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return state !== '' && !state.startsWith('Z');
};
/** pid, parent, state and command of each process, for a failure message. */
const processTable = (pids: number[]) => pids.length ? spawnSync('ps', ['-o', 'pid=,ppid=,stat=,command=', '-p', pids.join(',')], { encoding: 'utf8' }).stdout.trim() : '';

interface Started { name: 'opencode' | 'codex'; pid: number; helper: number; folder: string }

function standIns(root: string, record: string) {
  const bin = path.join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const common = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const helper = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: 'ignore' });
const record = (name, folder) => fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ name, pid: process.pid, helper: helper.pid, folder }) + '\\n');
`;
  writeFileSync(path.join(bin, 'opencode'), `${common}
record('opencode', path.dirname(process.cwd()));
const server = require('node:http').createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(req.url.startsWith('/global/health') ? { healthy: true } : {}));
});
server.listen(0, '127.0.0.1', () => console.log('opencode server listening on http://127.0.0.1:' + server.address().port));
`);
  writeFileSync(path.join(bin, 'codex'), `${common}
record('codex', path.dirname(process.env.CODEX_HOME));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.id !== undefined && message.method) process.stdout.write(JSON.stringify({ id: message.id, result: {} }) + '\\n');
});
setInterval(() => {}, 1000);
`);
  chmodSync(path.join(bin, 'opencode'), 0o755);
  chmodSync(path.join(bin, 'codex'), 0o755);
  return bin;
}

async function freePort() {
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function until(what: string, check: () => boolean | Promise<boolean>, limitMs: number) {
  const deadline = Date.now() + limitMs;
  while (!(await check())) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${what}.`);
    await pause(100);
  }
}

for (const ending of ['SIGKILL to the server process group', 'SIGKILL to the server alone', 'SIGTERM', 'SIGINT'] as const) {
  test(`no child survives ${ending}`, { timeout: 120_000, skip: process.platform === 'win32' && 'POSIX signals and process groups' }, async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'gods-eye-hard-kill-'));
    const record = path.join(root, 'started.jsonl');
    const bin = standIns(root, record);
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const data = path.join(root, 'data');
    let server: ChildProcess | undefined;
    let started: Started[] = [];
    let output = '';
    try {
      server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
        cwd: repository,
        // Its own group, as Playwright starts a web server, so the whole group can be killed.
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: `${bin}:/usr/bin:/bin`, HOME: path.join(root, 'home'), TMPDIR: tmpdir(), LANG: 'en_US.UTF-8',
          NODE_ENV: 'production', PORT: String(port), GODS_EYE_RESOURCE_DIR: repository,
          GODS_EYE_DATA_DIR: data, GODS_EYE_WORKSPACE_DB: path.join(data, 'workspace.sqlite'),
          GODS_EYE_CONNECTOR_DB: path.join(data, 'connectors.sqlite'), GODS_EYE_WORLD_MEMORY_DIR: path.join(data, 'world-memory'),
          GODS_EYE_CODEX_PATH: path.join(bin, 'codex'), CODEX_HOME: path.join(root, 'codex-native'), XDG_DATA_HOME: path.join(root, 'xdg-data'),
        },
      });
      const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-4000); };
      server.stdout!.on('data', keep);
      server.stderr!.on('data', keep);
      const exited = new Promise<void>(resolve => server!.once('exit', () => resolve()));

      await until('the server', async () => {
        assert.equal(server!.exitCode, null, `The server stopped while starting.\n${output}`);
        try { return (await fetch(`${origin}/api/health`)).ok; } catch { return false; }
      }, 60_000);
      const status = await fetch(`${origin}/api/connectors/research/engines?engine=opencode`);
      assert.equal(status.status, 200, `Engine discovery answered ${status.status}: ${await status.text()}`);
      const read = () => existsSync(record) ? readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line) as Started) : [];
      await until('both stand-ins to start', () => ['opencode', 'codex'].every(name => read().some(entry => entry.name === name)), 30_000);
      started = read();
      const live = started.filter(entry => running(entry.pid));
      assert.ok(live.some(entry => entry.name === 'opencode'), 'OpenCode was not running before the server ended.');
      for (const entry of live) assert.ok(existsSync(entry.folder), `${entry.name} had no temporary folder.`);

      // The group kill is Playwright's force stop; killing the server alone is a crash or `kill -9`, where nothing else
      // reaches the children and only the watchdog can stop them.
      if (ending === 'SIGKILL to the server process group') process.kill(-server.pid!, 'SIGKILL');
      else server.kill(ending === 'SIGKILL to the server alone' ? 'SIGKILL' : ending);
      await exited;

      const pids = () => started.flatMap(entry => [entry.pid, entry.helper]).filter(running);
      const folders = () => started.map(entry => entry.folder).filter(folder => existsSync(folder));
      await until('every child process to stop', () => pids().length === 0, 8_000).catch(() => assert.fail(`Still running after ${ending}: ${pids().join(', ')}\n${processTable(pids())}\n${output}`));
      await until('temporary folders to be removed', () => folders().length === 0, 8_000).catch(() => assert.fail(`Left behind after ${ending}: ${folders().join(', ')}`));
    } finally {
      if (server && server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
      // A failing run must not itself leave anything behind.
      for (const entry of started) {
        for (const pid of [entry.pid, entry.helper]) if (running(pid)) process.kill(pid, 'SIGKILL');
        if (path.basename(entry.folder).startsWith('gods')) rmSync(entry.folder, { recursive: true, force: true });
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
}
