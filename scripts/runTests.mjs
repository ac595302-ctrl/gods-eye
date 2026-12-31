#!/usr/bin/env node
// Resilient test runner.
//
// Discovers every tracked `*.test.ts(x)` file instead of maintaining a brittle
// hand-written list. A missing suite is a configuration failure, not success.
//   - exits 1 when no test files exist (a missing suite is a broken checkout/CI job), and
//   - exits 1 if any present test fails.
// Files run side by side (GODS_EYE_TEST_JOBS, 1 = one at a time); each has its own process and data folder, so they share
// nothing. A file that fails beside others runs once more alone: only that second result fails the suite, and a file
// that needed it is named, because a test that only passes alone is a fault to look at.

import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const testsDir = process.env.GODS_EYE_TESTS_DIR
  ? path.resolve(process.env.GODS_EYE_TESTS_DIR)
  : path.join(repoRoot, 'tests');

function findTestFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...findTestFiles(full));
    } else if (/\.test\.(ts|tsx|mts)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

// Feature-local suites are first-class, not silently omitted by the root
// tests/ convention. An explicit fixture override remains fully isolated.
const found = [...new Set([...findTestFiles(testsDir),
  ...(process.env.GODS_EYE_TESTS_DIR ? [] : findTestFiles(path.join(repoRoot,'src/features'))),
])].sort();
// GODS_EYE_TEST_PART=2/3 runs every third file from the second on, so several computers share one suite.
const [part, parts] = (process.env.GODS_EYE_TEST_PART || '1/1').split('/').map(Number);
if (!Number.isSafeInteger(parts) || parts < 1 || parts > 16 || !Number.isSafeInteger(part) || part < 1 || part > parts) { console.error('[runTests] The part must look like 2/3.'); process.exit(1); }
// Names after the command run only those files: node scripts/runTests.mjs flowServer noCutOffText
const names = process.argv.slice(2), nameOf = file => path.basename(file).replace(/\.test\.(ts|tsx|mts)$/, '');
const unknown = names.filter(name => !found.some(file => nameOf(file) === name));
if (unknown.length) { console.error(`[runTests] No test file has the name: ${unknown.join(', ')}`); process.exit(1); }
const files = names.length ? found.filter(file => names.includes(nameOf(file))) : found.filter((_, index) => index % parts === part - 1);

if (files.length === 0) {
  console.error('[runTests] No test files found under tests/. Refusing to report a false-green test run.');
  process.exit(1);
}

const fileTimeoutMs=Number(process.env.GODS_EYE_TEST_FILE_TIMEOUT_MS||180000);
if(!Number.isSafeInteger(fileTimeoutMs)||fileTimeoutMs<100||fileTimeoutMs>900000){console.error('[runTests] File timeout must be 100–900000 milliseconds.');process.exit(1);}
const jobs=Number(process.env.GODS_EYE_TEST_JOBS||Math.max(1,Math.min(6,availableParallelism()-4)));
if(!Number.isSafeInteger(jobs)||jobs<1||jobs>16){console.error('[runTests] Jobs must be 1–16.');process.exit(1);}
console.log(`[runTests] Running ${files.length} test file(s) with tsx, ${jobs} at a time...\n`);

const running=new Set();
function run(file){
  // A missing fixture override must never fall back to the operator's .data.
  // Each file also gets its own canonical fallback index and connector lock.
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'gods-eye-unit-'));
  return new Promise(resolve=>{
    const child=spawn(process.execPath,['--import','tsx',file],{cwd:repoRoot,stdio:['ignore','pipe','pipe'],
      env:{...process.env,GODS_EYE_DATA_DIR:dataRoot,GODS_EYE_WORKSPACE_DB:path.join(dataRoot,'workspace.sqlite'),GODS_EYE_CONNECTOR_DB:path.join(dataRoot,'connectors.sqlite'),GODS_EYE_WORLD_MEMORY_DIR:path.join(dataRoot,'world-memory')}});
    running.add(child);
    const out=[],err=[];let timedOut=false;
    child.stdout.on('data',chunk=>out.push(chunk));child.stderr.on('data',chunk=>err.push(chunk));
    const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},fileTimeoutMs);
    let settled=false;
    const done=code=>{if(settled)return;settled=true;clearTimeout(timer);running.delete(child);
      // Only the exact temporary directory created for this child is removed.
      rmSync(dataRoot,{recursive:true,force:true});
      resolve({code:timedOut?null:code,timedOut,out:Buffer.concat(out),err:Buffer.concat(err)});};
    child.on('error',error=>{err.push(Buffer.from(String(error)+'\n'));done(1);});child.on('close',done);
  });
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{for(const child of running)child.kill('SIGKILL');process.exit(1);});
const report=(rel,result)=>{
  process.stdout.write(`\n=== ${rel} ===\n`);process.stdout.write(result.out);process.stderr.write(result.err);
  if(result.timedOut)console.error(`[runTests] Timed out after ${fileTimeoutMs} ms: ${rel}`);
};
const failedOnce=[];let next=0;
await Promise.all(Array.from({length:Math.min(jobs,files.length)},async()=>{
  while(next<files.length){
    const file=files[next++],rel=path.relative(repoRoot,file),result=await run(file);
    report(rel,result);
    if(result.code!==0)failedOnce.push({file,rel});
  }
}));
let failed=0;const alone=[];
for(const {file,rel} of failedOnce){
  if(jobs>1){
    console.log(`\n[runTests] Again, alone: ${rel}`);
    const result=await run(file);report(rel,result);
    if(result.code===0){alone.push(rel);continue;}
  }
  failed+=1;console.error(`[runTests] FAILED: ${rel}`);
}
if(alone.length)console.log(`\n[runTests] Passed only alone (failed beside other files): ${alone.join(', ')}`);
if (failed > 0) {
  console.error(`\n[runTests] ${failed} test file(s) failed.`);
  process.exit(1);
}

console.log(`\n[runTests] All ${files.length} test file(s) passed.`);
