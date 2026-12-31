import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const workflows = '.github/workflows';
const entrypoints = [
  'scripts/releaseAcceptance.mjs',
  ...readdirSync(path.join(root, workflows)).filter(file => /\.ya?ml$/.test(file)).map(file => workflows + '/' + file),
];

const missing: string[] = [];
for (const entry of entrypoints) {
  const content = readFileSync(path.join(root, entry), 'utf8');
  const suites = content.match(/\btests\/[\w./-]+\.test\.[cm]?[jt]sx?\b/g) ?? [];
  for (const suite of suites) {
    if (!existsSync(path.join(root, suite))) missing.push(entry + ' -> ' + suite);
  }
}
assert.deepEqual(missing, [], 'Update references to retired tests in the release suite and workflows');
