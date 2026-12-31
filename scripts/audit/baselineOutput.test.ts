import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {baselineProvenance, createBaselineOutput} from './baselineOutput';

test('audit evidence refuses existing output and leaves its bytes unchanged', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-audit-output-'));
  try {
    const root = path.join(temporary, 'checkout');
    fs.mkdirSync(root);
    const output = createBaselineOutput(root, path.join(temporary, 'evidence'));
    fs.writeFileSync(path.join(output, 'summary.json'), 'original receipt');
    assert.throws(() => createBaselineOutput(root, output));
    assert.equal(fs.readFileSync(path.join(output, 'summary.json'), 'utf8'), 'original receipt');
    assert.throws(() => createBaselineOutput(root, root));
    assert.throws(() => createBaselineOutput(root, path.join(root, 'new-folder')));
    assert.throws(() => createBaselineOutput(root, 'relative-folder'));
  } finally {
    fs.rmSync(temporary, {recursive: true, force: true});
  }
});

test('a linked parent cannot redirect an audit export into the checkout', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-audit-link-'));
  try {
    const root = path.join(temporary, 'checkout');
    fs.mkdirSync(root);
    fs.symlinkSync(root, path.join(temporary, 'alias'));
    assert.throws(() => createBaselineOutput(root, path.join(temporary, 'alias', 'evidence')));
    assert.equal(fs.existsSync(path.join(root, 'evidence')), false);
  } finally {
    fs.rmSync(temporary, {recursive: true, force: true});
  }
});

test('dependency and historical provenance cannot silently become active-code review', () => {
  assert.match(baselineProvenance('package-lock.json'), /generated dependency/);
  assert.match(baselineProvenance('reference/intel-search-reset/next.tsx'), /inert preserved/);
  assert.match(baselineProvenance('src/features/notepad/ui/index.tsx'), /semantic review required/);
});
