#!/usr/bin/env node
// Browser specs, faster (owner, 30 Nov 2026: "builds and tests are taking way too long").
//   node scripts/runSpecs.mjs --since <ref>     the specs of the features changed since <ref>
//   node scripts/runSpecs.mjs a.spec.ts b       these specs (path, name or part of a name)
//   node scripts/runSpecs.mjs --all             every spec of playwright.config.ts
// Options: --shards N (default 2: three servers on this Mac starved each other's first page load), --list (print the choice and stop), --port N (first port, default 3141).
// Each shard is one Playwright process with its own server, port and data folder, so shards share nothing. Specs are
// spread by how long each took last time. A test that fails beside others runs once more alone at the end, and its spec is named:
// only that second result fails the run. The suite's own guards (fixtures, skips, budgets) are unchanged.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), dir = path.join(root, 'tests/e2e');
const args = process.argv.slice(2), option = name => { const at = args.indexOf('--' + name); return at < 0 ? undefined : args.splice(at, 2)[1]; };
const flag = name => { const at = args.indexOf('--' + name); if (at >= 0) args.splice(at, 1); return at >= 0; };
const since = option('since'), shards = Math.max(1, Math.min(6, Number(option('shards') || 2))), firstPort = Number(option('port') || 3141), list = flag('list'), all = flag('all');
const specs = readdirSync(dir).filter(name => name.endsWith('.spec.ts'));
// Which specs read a feature, by name. A changed shared file (shell, styles, sessions, server) asks for the shell's own.
const SHELL = /^(launch|sidebar-|window-(dock|visible)|feature-header-fit|text-field-focus|notifications-menu|route-|command-center|ux-hardening|modal-host|interaction-audit)/;
const READS = {
  'world-map': /^(world-|map-|ask-map|native-map|captured-map|authored-map|detail-popup|ui-refinement-desks-map|interaction-visual|geographic)/,
  'global-feed': /^(feed-|global-feed|discovery-|news-|stock-|sports-|alco|market-|native-market|company-valuation|catalyst|desk-refinement|quote|memory-review|expanded-ai-repair|embedded-market|feature-bottlenecks|reader-opening)/,
  'neural-map': /^(neural|node-|entity-|whole-memory|add-entity|event-chain|geometry-surfaces|scene-first|reconstructed|record-)/,
  'ask-ai': /^(research-|answer-|expanded-|chat-library|shared-model|agent-views|dictation|intel-|feed-research|map-interactive)/,
  'intel-search': /^(intel-|research-|meaning-search)/,
  notepad: /^(notepad|note-)/, 'report-studio': /^(report-studio|universal-handoff)/, 'article-reader': /reader/, analytics: /^analytics/, predictions: /^outlook/, alerts: /^alerts/,
  'unified-memory': /^(unified-|memory-|record-|identity-|data-health|meaning-search|whole-memory|handoff)/, 'unified-files': /^(unified-|saved-content|drive-backup|scoped-file|app-store)/,
  'external-apps': /^external-apps|oauth/, lens: /^lens/, 'command-center': /^command-center/, settings: /^(launcher|shared-model|external-apps)/,
};
function affected(ref) {
  const git = command => spawnSync('git', command, { cwd: root, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  const files = [...new Set([...git(['diff', '--name-only', ref]), ...git(['ls-files', '--others', '--exclude-standard'])])];
  const chosen = new Set();
  // A fixture is read by the specs that name it.
  const fixtures = files.flatMap(file => file.match(/tests\/e2e\/fixtures\/([\w-]+)\./)?.[1] ?? []);
  for (const file of files) {
    const spec = file.match(/^tests\/e2e\/([\w-]+\.spec\.ts)$/)?.[1];
    if (spec && specs.includes(spec)) chosen.add(spec);
    const feature = file.match(/^src\/features\/([\w-]+)\//)?.[1];
    if (feature) { const reads = READS[feature] || new RegExp('^' + feature); specs.filter(name => reads.test(name)).forEach(name => chosen.add(name)); }
    else if (/^(src|server\.ts|index\.html)/.test(file)) specs.filter(name => SHELL.test(name)).forEach(name => chosen.add(name));
  }
  if (fixtures.length) for (const name of specs) { const text = readFileSync(path.join(dir, name), 'utf8'); if (fixtures.some(fixture => text.includes(`fixtures/${fixture}.`))) chosen.add(name); }
  return [...chosen];
}
const wanted = all ? specs : since ? affected(since) : args.flatMap(arg => { const name = path.basename(arg); return specs.filter(spec => spec === name || spec === name + '.spec.ts' || (!name.endsWith('.ts') && spec.includes(name))); });
// Specs that another configuration owns are not this server's to run.
const config = readFileSync(path.join(root, 'playwright.config.ts'), 'utf8');
const ignored = new Set([...config.matchAll(/'\*\*\/([\w-]+)\.spec\.ts'/g)].map(match => match[1] + '.spec.ts').concat((config.match(/\[('derived-output'[^\]]*)\]/)?.[1] || '').split(',').map(name => name.replaceAll("'", '') + '.spec.ts')));
// A spec with its own configuration has its own server (a stand-in map SDK, for one): it runs there, after the shards.
const ownConfigs = [...new Set(wanted)].filter(name => existsSync(path.join(dir, name.replace('.spec.ts', '.config.ts')))).sort();
// A configuration without a webServer is an opt-in measurement against a server started by hand (node-surface-orbit):
// it is named, not run, so its refused connection is not reported as a failure.
const byHand = ownConfigs.filter(name => !/\bwebServer\s*:/.test(readFileSync(path.join(dir, name.replace('.spec.ts', '.config.ts')), 'utf8')));
const own = ownConfigs.filter(name => !byHand.includes(name));
const run = [...new Set(wanted)].filter(name => !ignored.has(name) && !own.includes(name)).sort();
if (!run.length && !own.length) { console.log('No browser spec reads what changed.'); process.exit(0); }
const cacheFile = path.join(root, 'node_modules/.cache/gods-eye-spec-times.json');
let times = {}; try { times = JSON.parse(readFileSync(cacheFile, 'utf8')); } catch { /* first run */ }
const cost = name => times[name] ?? (readFileSync(path.join(dir, name), 'utf8').match(/\btest\(/g)?.length || 1) * 6;
const groups = Array.from({ length: Math.min(shards, run.length) }, () => ({ seconds: 0, specs: [] }));
for (const name of [...run].sort((a, b) => cost(b) - cost(a))) { const least = groups.reduce((a, b) => a.seconds <= b.seconds ? a : b); least.specs.push(name); least.seconds += cost(name); }
console.log(`${run.length} specs in ${groups.length} shards, about ${Math.round(Math.max(...groups.map(group => group.seconds)) / 60) || 1} min`);
if (list) { console.log([...run, ...own.map(name => name + ' (own server)'), ...byHand.map(name => name + ' (not run: start its server by hand)')].join('\n')); process.exit(0); }

const running = new Set();
// Each shard runs in its own process group, so a stop reaches its fixture server as well.
const stopGroup = (child, signal) => { try { process.kill(-child.pid, signal); } catch { child.kill(signal); } };
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { for (const child of running) stopGroup(child, 'SIGTERM'); process.exit(1); });
function shard(names, port, configFile) {
  const results = mkdtempSync(path.join(tmpdir(), 'gods-eye-specs-')), json = path.join(results, 'result.json');
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', ...(configFile ? ['--config', configFile] : names.map(name => 'tests/e2e/' + name)), '--reporter=list,json'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
      env: { ...process.env, PLAYWRIGHT_PORT: String(port), APP_BROWSER_RESULTS_DIR: path.join(results, 'out'), PLAYWRIGHT_JSON_OUTPUT_NAME: json, FORCE_COLOR: '0', E2E_WARM: '1' } });
    running.add(child);
    // F-365 (7 Dec 2026): twice on 5 Dec every test passed, the JSON report was written, and the shard then idled for
    // 7-20 min with a new worker that never exited. The report is written when every test has ended, so a shard that
    // has not exited 15 s after it (the fixture server gets 10 s to close) is stopped: SIGTERM to its group (the fixture server cleans up), then SIGKILL.
    let stopTimer;
    const finished = setInterval(() => {
      if (!existsSync(json)) return;
      clearInterval(finished);
      stopTimer = setTimeout(() => {
        console.log(`[${port}] every test has ended, but the run did not exit; stopping it`);
        stopGroup(child, 'SIGTERM');
        stopTimer = setTimeout(() => stopGroup(child, 'SIGKILL'), 15_000);
      }, 15_000);
    }, 2_000);
    // A shard can also stall before any test reports (7 Dec: the server answered, no browser ran, no output for 10 min).
    // Warm-up opens eight pages at up to 45 s each, and a test times out sooner, so eight silent minutes is a stall.
    let heard = Date.now();
    const silence = setInterval(() => {
      if (Date.now() - heard < 8 * 60_000 || existsSync(json)) return;
      clearInterval(silence);
      console.log(`[${port}] no test output for 8 min; stopping the shard`);
      stopGroup(child, 'SIGTERM');
      stopTimer = setTimeout(() => stopGroup(child, 'SIGKILL'), 15_000);
    }, 15_000);
    child.stdout.on('data', () => { heard = Date.now(); });
    child.once('close', () => { clearInterval(finished); clearInterval(silence); clearTimeout(stopTimer); });
    const lines = chunk => { for (const line of String(chunk).split('\n')) if (/^\s+[✓✘x-]\s/.test(line) || /^Error/.test(line)) console.log(`[${port}] ${line.trim().replace('[chromium] › tests/e2e/', '')}`); };
    child.stdout.on('data', lines); child.stderr.on('data', () => undefined);
    child.on('close', code => {
      running.delete(child);
      const failed = new Map(); let passed = 0, read = false;
      try {
        const report = JSON.parse(readFileSync(json, 'utf8')); read = true;
        const walk = (suite, file) => { for (const spec of suite.specs || []) { for (const test of spec.tests) { const last = test.results.at(-1); times[file] = (seen.has(file) ? times[file] : 0) + test.results.reduce((sum, item) => sum + item.duration, 0) / 1000; seen.add(file);
          if (test.status === 'unexpected') { const error = String(last?.error?.message || last?.status || '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter(Boolean).slice(0, 4).join(' | '); failed.set(file, [...(failed.get(file) || []), { line: spec.line, text: `${spec.title}: ${error.slice(0, 420)}` }]); } else passed += 1; } }
          for (const child of suite.suites || []) walk(child, file); };
        const seen = new Set();
        for (const suite of report.suites || []) walk(suite, path.basename(suite.file));
      } catch { /* the process ended before it could report */ }
      // The reasons at once, not only after every file has run again alone.
      for (const [name, titles] of failed) titles.forEach(title => console.log(`[${port}] failed: ${name} ${title.text}`));
      if (!failed.size || !process.env.KEEP_SPEC_RESULTS) rmSync(results, { recursive: true, force: true });
      resolve({ code, failed, passed, read, names });
    });
  });
}
const started = Date.now();
const results = await Promise.all(groups.map((group, index) => shard(group.specs, firstPort + index)));
let passed = results.reduce((sum, result) => sum + result.passed, 0), broken = results.filter(result => !result.read);
const first = new Map(results.flatMap(result => [...result.failed]));
let again = new Map(), alone = [];
if (first.size && groups.length > 1) {
  // Each failed file runs again in its own shard: one server and data folder per file, so records that another failed
  // spec left behind cannot decide the result (7 Dec: news-actor-review failed beside feed-pane-resize, passed alone).
  console.log(`\nAgain, each alone: ${[...first.keys()].join(', ')}`);
  for (const [name, tests] of first) {
    const second = await shard([...new Set(tests.map(test => `${name}:${test.line}`))], firstPort);
    if (!second.read) broken.push(second);
    for (const [file, failed] of second.failed) again.set(file, failed);
  }
  alone = [...first.keys()].filter(name => !again.has(name));
} else again = first;
for (const name of own) {
  const result = await shard([name], firstPort, 'tests/e2e/' + name.replace('.spec.ts', '.config.ts'));
  passed += result.passed; if (!result.read) broken.push(result);
  for (const [file, tests] of result.failed) again.set(file, tests);
}
mkdirSync(path.dirname(cacheFile), { recursive: true });
try { writeFileSync(cacheFile, JSON.stringify(times)); } catch { /* timing is only for spreading the next run */ }
console.log(`\n${passed} passed beside others, ${again.size} specs failed, ${((Date.now() - started) / 60_000).toFixed(1)} min`);
if (alone.length) console.log(`Passed only alone: ${alone.join(', ')}`);
if (byHand.length) console.log(`Not run (opt-in, needs a server started by hand): ${byHand.join(', ')}`);
for (const [name, titles] of again) { console.log(`\nFAILED ${name}`); titles.forEach(title => console.log('  ' + title.text)); }
for (const result of broken) console.log(`\nNo report from a shard (exit ${result.code}): ${result.names.join(', ')}`);
process.exit(again.size || broken.length ? 1 : 0);
