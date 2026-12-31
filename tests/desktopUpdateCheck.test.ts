import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createUpdateCheck, compareVersions, githubRepository, isLocalBuild, releasePage } = require('../desktop/updateCheck.cjs');

// Version order follows semantic versioning, including pre-release labels.
assert.ok(compareVersions('1.2.0', '1.1.9') > 0);
assert.ok(compareVersions('v1.10.0', '1.9.3') > 0);
assert.equal(compareVersions('1.2.3', 'v1.2.3'), 0);
assert.ok(compareVersions('1.2.3', '1.2.3-beta.2') > 0, 'a release outranks its pre-release');
assert.ok(compareVersions('1.2.3-beta.10', '1.2.3-beta.2') > 0, 'numeric labels compare as numbers');
assert.ok(compareVersions('1.2.3-beta.1', '1.2.3-alpha.9') > 0);
assert.equal(compareVersions('not-a-version', '1.0.0'), 0, 'an unreadable version is never "newer"');

// Only a github.com repository is read, and only that repository's own release page is opened.
assert.equal(githubRepository({ type: 'git', url: 'git+https://github.com/example-org/gods-eye.git' }), 'example-org/gods-eye');
assert.equal(githubRepository('https://github.com/example-org/gods-eye'), 'example-org/gods-eye');
assert.equal(githubRepository('https://gitlab.com/example-org/gods-eye'), null);
assert.equal(githubRepository('https://github.com/example-org/gods-eye/../../evil'), null);
assert.equal(releasePage({ html_url: 'https://github.com/example-org/gods-eye/releases/tag/v1.2.0' }, 'example-org/gods-eye'), 'https://github.com/example-org/gods-eye/releases/tag/v1.2.0');
assert.equal(releasePage({ html_url: 'https://evil.example/releases/v9' }, 'example-org/gods-eye'), null);
assert.equal(releasePage({ html_url: 'https://github.com/someone-else/gods-eye/releases/tag/v9.0.0' }, 'example-org/gods-eye'), null);
assert.ok(isLocalBuild('0.0.0') && isLocalBuild('0.0.0-dev') && isLocalBuild('') && !isLocalBuild('0.9.0'));

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-update-check-'));
const preferencesFile = path.join(directory, 'update-check.json');
const release = (tag: string, extra: Record<string, unknown> = {}) => ({ tag_name: tag, html_url: `https://github.com/example-org/gods-eye/releases/tag/${tag}`, draft: false, prerelease: false, ...extra });
function fakeFetch(answer: { status: number; body?: unknown }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, text: async () => JSON.stringify(answer.body ?? {}) };
  };
  return { calls, fetchImpl };
}

try {
  // A local build never asks GitHub.
  {
    const network = fakeFetch({ status: 200, body: release('v9.0.0') });
    const updates = createUpdateCheck({ currentVersion: '0.0.0', repository: 'example-org/gods-eye', preferencesFile, fetchImpl: network.fetchImpl });
    assert.deepEqual(await updates.check({ manual: true }), { state: 'local-build' });
    assert.equal(network.calls.length, 0);
    assert.equal(updates.available(), false);
  }
  // A newer release is announced once to an automatic check, and always to a manual one.
  {
    const network = fakeFetch({ status: 200, body: release('v1.3.0') });
    const told: unknown[] = [];
    const updates = createUpdateCheck({ currentVersion: '1.2.0', repository: 'example-org/gods-eye', preferencesFile, fetchImpl: network.fetchImpl, notify: (result: unknown) => told.push(result) });
    const first = await updates.check();
    assert.deepEqual(first, { state: 'newer', version: '1.3.0', page: 'https://github.com/example-org/gods-eye/releases/tag/v1.3.0' });
    assert.equal(network.calls[0].url, 'https://api.github.com/repos/example-org/gods-eye/releases/latest');
    assert.equal((network.calls[0].init.headers as Record<string, string>)['User-Agent'], 'GodsEye-Desktop-Update-Check', 'a plain client name; nothing about the person');
    assert.equal(network.calls[0].init.redirect, 'error');
    await updates.check();
    assert.equal(told.length, 1, 'the same version is not announced twice by automatic checks');
    await updates.check({ manual: true });
    assert.equal(told.length, 2, 'a manual check always answers');
  }
  // The same or an older release, a draft, a pre-release, or no release at all is "current".
  for (const body of [release('v1.2.0'), release('v1.1.0'), release('v2.0.0', { draft: true }), release('v2.0.0-rc.1', { prerelease: true })]) {
    const updates = createUpdateCheck({ currentVersion: '1.2.0', repository: 'example-org/gods-eye', preferencesFile, fetchImpl: fakeFetch({ status: 200, body }).fetchImpl });
    assert.equal((await updates.check({ manual: true })).state, 'current');
  }
  assert.equal((await createUpdateCheck({ currentVersion: '1.2.0', repository: 'example-org/gods-eye', preferencesFile, fetchImpl: fakeFetch({ status: 404 }).fetchImpl }).check({ manual: true })).state, 'current');
  // A failure is reported plainly and changes nothing.
  {
    const updates = createUpdateCheck({ currentVersion: '1.2.0', repository: 'example-org/gods-eye', preferencesFile, fetchImpl: async () => { throw new TypeError('offline'); } });
    assert.deepEqual(await updates.check({ manual: true }), { state: 'failed', reason: 'GitHub could not be reached.' });
  }
  // The automatic switch persists, and no repository means no check.
  {
    const updates = createUpdateCheck({ currentVersion: '1.2.0', repository: 'example-org/gods-eye', preferencesFile, fetchImpl: fakeFetch({ status: 200, body: release('v1.3.0') }).fetchImpl });
    updates.setAutomatic(false);
    assert.equal(updates.automatic(), false);
    assert.equal(JSON.parse(fs.readFileSync(preferencesFile, 'utf8')).automatic, false);
    assert.deepEqual(await createUpdateCheck({ currentVersion: '1.2.0', repository: null, preferencesFile }).check({ manual: true }), { state: 'unconfigured' });
  }
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log('Desktop update check: semantic order, own release page only, local builds never ask, one notice per version.');
