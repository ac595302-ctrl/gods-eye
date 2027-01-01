import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
function script(name: string) {
  const section = workflow.split('      - name: ' + name + '\n')[1]?.split('\n      - ')[0];
  assert.ok(section, name);
  return section.split('run: |\n')[1].replace(/^          /gm, '');
}

test('release packages an Apple silicon tag and only updates a draft', { skip: process.platform === 'win32' }, () => {
  assert.match(workflow, /os: macos-26\s+installer: desktop:installer:mac/);
  assert.equal(workflow.match(/ref: refs\/tags\//g)?.length, 2);
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-release-test-'));
  try {
    mkdirSync(join(cwd,'docs/public'), { recursive: true });
    writeFileSync(join(cwd,'docs/public/RELEASE_NOTES_TEMPLATE.md'), readFileSync('docs/public/RELEASE_NOTES_TEMPLATE.md'));
    mkdirSync(join(cwd,'installers'));
    const put = (file: string, body = 'preview') => writeFileSync(join(cwd,'installers',file),body);
    const run = (name: string, state = '', tag = 'v1.2.3') => {
      const stub = `
        gh() {
          [[ "$1" == release ]] || exit 9
          if [[ "$2" == view ]]; then
            [[ "$STATE" != absent ]] || return 1
            echo "$STATE"
          else
            if [[ "$2" == create ]]; then
              for ((i=1; i<=$#; i++)); do
                if [[ "\${!i}" == --notes-file ]]; then ((i+=1)); cat "\${!i}"; fi
              done
            fi
            printf '%s\\n' "$@"
          fi
        }
        sha256sum() { printf '%s\\n' "$@"; }
      `;
      return spawnSync('bash', ['-eo','pipefail','-c',stub + script(name)], {
        cwd, encoding:'utf8', env:{ PATH:process.env.PATH, TMPDIR:cwd, RELEASE_TAG:tag, GITHUB_REPOSITORY:"owner/repository", STATE:state },
      });
    };
    put("God's Eye.dmg");
    put('Windows.exe');
    assert.notEqual(run('Checksums').status, 0);
    put('App.AppImage','');
    assert.notEqual(run('Checksums').status, 0);
    put('App.AppImage');
    assert.notEqual(run('Checksums').status, 0);
    put('Preview.deb', '');
    assert.notEqual(run('Checksums').status, 0);
    put('Preview.deb');
    const files = run('Checksums');
    assert.equal(files.status,0,files.stderr);
    assert.equal(files.stdout,"God's Eye.dmg\nWindows.exe\nApp.AppImage\nPreview.deb\n");
    for (const value of ['false', '', 'unknown']) {
      const published = run('Draft release', value);
      assert.notEqual(published.status,0);
      assert.doesNotMatch(published.stdout,/upload|create/);
    }
    const draft = run('Draft release', 'true');
    assert.equal(draft.status,0,draft.stderr);
    assert.match(draft.stdout,/upload\nv1\.2\.3\ninstallers\/God's Eye.dmg\n/);
    assert.match(draft.stdout, /installers\/Preview\.deb\n/);
    for (const tag of ['v1.2.3','v1.2.3-beta.1']) {
      const created = run('Draft release', 'absent',tag);
      assert.equal(created.status,0,created.stderr);
      assert.match(created.stdout,/create[\s\S]*--verify-tag\n--draft/);
      assert.match(created.stdout, /installers\/Preview\.deb\n/);
      assert.equal(created.stdout.includes('--prerelease'),tag.includes('-'));
      for (const file of ['God%27s%20Eye.dmg','Windows.exe','Preview.deb','App.AppImage','SHA256SUMS.txt']) {
        assert.ok(created.stdout.includes(`(https://github.com/owner/repository/releases/download/${tag}/${file})`), file);
      }
      assert.doesNotMatch(created.stdout, /installer-buttons|releases\/latest/);
    }
    put('Extra.dmg');
    assert.notEqual(run('Checksums').status,0);
  } finally {
    rmSync(cwd, { recursive: true, force:true });
  }
});
