import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(tmpdir(), 'gods-eye-runner-contract-'));
try {
  writeFileSync(path.join(root, 'isolation.test.mts'), `
    import assert from 'node:assert/strict';
    import path from 'node:path';
    import { writeFileSync } from 'node:fs';
    const root = process.env.GODS_EYE_DATA_DIR;
    assert.ok(root && root !== process.env.ISOLATION_PARENT);
    for (const [key, leaf] of [['GODS_EYE_WORKSPACE_DB','workspace.sqlite'],['GODS_EYE_CONNECTOR_DB','connectors.sqlite'],['GODS_EYE_WORLD_MEMORY_DIR','world-memory']]) {
      assert.equal(process.env[key], path.join(root, leaf));
    }
    writeFileSync(path.join(root, 'fixture-only'), 'synthetic');
    console.log('ISOLATED_ROOT=' + root);
  `);
  const result = spawnSync(process.execPath, ['scripts/runTests.mjs'], { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8',
    env: { ...process.env, GODS_EYE_TEST_PART: '', GODS_EYE_TESTS_DIR: root, ISOLATION_PARENT: root, GODS_EYE_DATA_DIR: root, GODS_EYE_WORKSPACE_DB: '/not-the-fixture/workspace.sqlite', GODS_EYE_CONNECTOR_DB: '/not-the-fixture/connectors.sqlite', GODS_EYE_WORLD_MEMORY_DIR: '/not-the-fixture/world-memory' } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const ownedRoot = result.stdout.match(/ISOLATED_ROOT=(.+)/)?.[1];
  assert.ok(ownedRoot);
  assert.equal(existsSync(ownedRoot), false, 'child-owned temporary data is cleaned after completion');
  assert.equal(existsSync(root), true, 'parent directory is never removed by the runner');
  writeFileSync(path.join(root,'a-hang.test.mts'),`console.log('HANG_ROOT='+process.env.GODS_EYE_DATA_DIR);setInterval(()=>{},1000);`);
  writeFileSync(path.join(root,'b-after.test.mts'),`console.log('AFTER_TIMEOUT_RAN');`);
  const bounded=spawnSync(process.execPath,['scripts/runTests.mjs'],{cwd:path.resolve(import.meta.dirname,'..'),encoding:'utf8',timeout:10000,env:{...process.env,GODS_EYE_TEST_PART:'',GODS_EYE_TESTS_DIR:root,ISOLATION_PARENT:root,GODS_EYE_TEST_FILE_TIMEOUT_MS:'1500'}});
  assert.equal(bounded.status,1,bounded.stdout+bounded.stderr);assert.match(bounded.stderr,/Timed out after 1500 ms/);assert.match(bounded.stdout,/AFTER_TIMEOUT_RAN/);
  const hangingRoot=bounded.stdout.match(/HANG_ROOT=(.+)/)?.[1];assert.ok(hangingRoot);assert.equal(existsSync(hangingRoot),false,'A timed-out child also loses only its exact owned data root.');

} finally { rmSync(root, { recursive: true, force: true }); }
console.log('Test runner isolates all child data paths and cleans only its owned fixture directory.');
