import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: a plain build script.
import { thirdPartyNotices } from '../desktop/thirdPartyNotices.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-notices-'));
try {
  await fs.writeFile(path.join(root, 'package-lock.json'), JSON.stringify({ packages: {
    '': {}, 'node_modules/kept': {}, 'node_modules/bare': {}, 'node_modules/tool': { dev: true },
    'node_modules/other-system': { optional: true }, 'node_modules/absent': {},
  } }));
  for (const name of ['kept', 'bare', 'tool']) {
    await fs.mkdir(path.join(root, 'node_modules', name), { recursive: true });
    await fs.writeFile(path.join(root, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.0.0', license: 'MIT' }));
  }
  await fs.writeFile(path.join(root, 'node_modules/kept/LICENSE.md'), 'Copyright the kept author');
  await fs.writeFile(path.join(root, 'node_modules/tool/LICENSE'), 'Copyright the tool author');
  const { text, count, missing } = await thirdPartyNotices([root]);
  assert.equal(count, 2);
  assert.match(text, /GeoNames[\s\S]*CC BY 4\.0[\s\S]*Natural Earth/);
  assert.match(text, /kept 1\.0\.0\nLicence: MIT\n\nCopyright the kept author/);
  assert.match(text, /bare 1\.0\.0\nLicence: MIT/);
  assert.doesNotMatch(text, /tool author/);
  assert.deepEqual(missing, ['node_modules/absent']);
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log('third-party notices: ok');
