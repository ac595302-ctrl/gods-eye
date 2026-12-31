import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { footprintSummary, processRole } from './desktopFootprintMetrics.mjs';

// Passive diagnostic only. No debugger, forced GC, account/DB reads, UI actions,
// heap snapshots, transport changes or app-owned metrics endpoint.
if (process.platform !== 'darwin') throw Error('Physical-footprint collection currently requires macOS.');
const option = (name, fallback) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const pid = Number(option('pid', '0')), count = Number(option('samples', '20')), interval = Number(option('interval', '20'));
if (!Number.isSafeInteger(pid) || pid < 1 || !Number.isSafeInteger(count) || count < 1 || count > 180
  || !Number.isSafeInteger(interval) || interval < 10 || interval > 60) throw Error('Specify --pid=N; samples 1–180, interval 10–60 seconds.');
const run = promisify(execFile);
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-footprint-'));
const started = Date.now();
const inventory = async () => {
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,lstart=,args='], { maxBuffer: 8 * 1024 * 1024 });
  return stdout.split('\n').flatMap(line => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.{24})\s+(.*)$/);
    return match ? [{ pid: Number(match[1]), parent: Number(match[2]), born: match[3], args: match[4] }] : [];
  });
};
const initial = (await inventory()).find(row => row.pid === pid);
if (!initial || !/\/God's Eye Preview(?:\.app\/Contents\/MacOS\/God's Eye Preview)?$/.test(initial.args)) {
  throw Error('Root PID must identify the installed God’s Eye main executable, without command-line arguments.');
}
let stopped = false;
const stop = () => { stopped = true; };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
try {
  for (let sample = 0; sample < count && !stopped; sample++) {
    const at = Date.now(), rows = await inventory();
    const root = rows.find(row => row.pid === pid);
    if (!root || root.born !== initial.born || root.args !== initial.args) break; // PID reuse / restart.
    const family = rows.filter(row => row.pid === pid || row.parent === pid);
    const processes = [];
    for (const row of family) {
      if (stopped) break;
      const current = (await inventory()).find(candidate => candidate.pid === row.pid);
      if (!current || current.born !== row.born || current.args !== row.args) continue;
      try {
        const result = await run('/usr/bin/vmmap', ['-summary', String(row.pid)], { timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
        processes.push({ pid: row.pid, role: row.pid === pid ? 'main' : processRole(row.args),
          ...footprintSummary(result.stdout + '\n' + result.stderr) });
      } catch { processes.push({ pid: row.pid, role: processRole(row.args), unavailable: true }); }
    }
    const result = { sample, elapsedSeconds: (Date.now() - started) / 1000,
      capturedAt: new Date().toISOString(), collectionMs: Date.now() - at, processes };
    await fs.appendFile(path.join(output, 'samples.ndjson'), JSON.stringify(result) + '\n', { mode: 0o600 });
    console.log(JSON.stringify(result));
    // Small waits allow interruption; do not hold up user-facing progress.
    while (!stopped && Date.now() - at < interval * 1000 && sample + 1 < count) {
      await new Promise(resolve => setTimeout(resolve, Math.min(1000, interval * 1000 - (Date.now() - at))));
    }
  }
} finally {
  process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
  await fs.writeFile(path.join(output, 'methodology.json'), JSON.stringify({
    rootPid: pid, startedAt: new Date(started).toISOString(), intervalSeconds: interval,
    note: 'Passive vmmap kernel footprint and peak. Allocation attribution can be incomplete in Electron. Not unique summed RAM, heap retention attribution, forced-GC behavior, or overnight qualification. No raw process arguments or allocations retained.',
  }, null, 2), { mode: 0o600 });
  console.log('Physical-footprint diagnostic: ' + output);
}
