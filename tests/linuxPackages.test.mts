import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { desktopTarget } from '../scripts/qualifyDebian.mjs';

const require = createRequire(new URL('../desktop/package.json', import.meta.url));

test('desktop menu resolves exactly one absolute application under /opt', () => {
  assert.equal(desktopTarget('[Desktop Entry]\nExec="/opt/Gods Eye Preview/gods-eye-preview" %U\n'), '/opt/Gods Eye Preview/gods-eye-preview');
  assert.equal(desktopTarget('Exec=/opt/godseye/gods-eye-preview %U'), '/opt/godseye/gods-eye-preview');
  for (const item of ['Exec=/tmp/gods-eye-preview','Exec=/opt/../gods-eye-preview','Exec=/opt/ge/gods-eye-preview --no-sandbox','Exec=/opt/ge/another','TryExec=/opt/ge/gods-eye-preview']) {
    assert.throws(() => desktopTarget(item));
  }
});

test('Linux produces a Debian package and a static-runtime AppImage without legacy FUSE dependency', () => {
  const config = require('./builder.cjs');
  assert.deepEqual(config.linux.target, ['AppImage','deb']);
  assert.equal(config.toolsets.appimage, '1.0.3');
  assert.deepEqual(config.appImage.executableArgs, []);
  assert.equal(config.deb.packageName, require('./package.json').name);
  assert.doesNotMatch(config.deb.depends.join(','), /libfuse/);
  assert.match(require('./package.json').scripts['installer:linux'], /--linux AppImage deb --publish never/);
});

test('release and manual platform workflow both exercise Debian installation and retain both Linux packages', () => {
  for (const workflow of ['release', 'desktop-platforms']) {
    const text = readFileSync(new URL('../.github/workflows/' + workflow + '.yml', import.meta.url), 'utf8');
    assert.match(text, /qualifyDebian\.mjs platform-report\/debian --install/);
    assert.match(text, /desktop\/out\/\*\.AppImage\s+desktop\/out\/\*\.deb/);
    assert.doesNotMatch(text, /libfuse2/);
  }
});

test('local Debian verification refuses host installation before touching package manager', () => {
  const run = spawnSync(process.execPath, ['scripts/qualifyDebian.mjs','debian-report','--install'],
    {env:{PATH:process.env.PATH,CI:'true',RUNNER_ENVIRONMENT:'self-hosted'}, encoding:'utf8'});
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /disposable GitHub-hosted runner|darwin|win32/);
});
