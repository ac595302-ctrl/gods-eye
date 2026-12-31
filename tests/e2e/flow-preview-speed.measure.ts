import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('the live result of a step comes in under 300 ms, 95 times of 100, on a store of real size', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-flow-speed-'));
  const script = (file: string, ...args: string[]) => {
    const done = spawnSync(process.execPath, ['--import', 'tsx', `scripts/memory/${file}`, ...args], { env: { ...process.env, GODS_EYE_DATA_DIR: folder, GODS_EYE_WORLD_MEMORY_DIR: path.join(folder, 'memory') }, encoding: 'utf8', maxBuffer: 50_000_000 });
    console.log(done.stdout.trim().split('\n').slice(-4).join('\n'));
    expect(done.status, done.stderr.slice(-2_000)).toBe(0);
    return done.stdout;
  };
  try {
    script('buildSyntheticStore.mts', '3000');
    const found = JSON.parse(script('measureFlowPreview.mts').split('FLOW-PREVIEW ')[1]);
    // Each kind of question for itself: together, the quick ones hide a slow one.
    const slow = Object.entries(found as Record<string, { p95?: number }>).filter(([, times]) => (times?.p95 ?? 0) >= 300).map(([name, times]) => `${name}: ${times.p95} ms`);
    expect(slow).toEqual([]);
    expect(Object.keys(found)).toContain('typing, last letter to answer');
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
