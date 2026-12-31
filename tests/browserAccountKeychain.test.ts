import assert from 'node:assert/strict';
import fs from 'node:fs';
// F-310: the account browser does not use Playwright's mock keychain or plain password store.
const { BROKER_IGNORED_DEFAULT_ARGS } = await import('../src/platform/browser/server/browserAccountBroker');
for (const flag of ['--use-mock-keychain', '--password-store=basic', '--enable-automation']) assert.ok(BROKER_IGNORED_DEFAULT_ARGS.includes(flag), flag + ' is left out');
const source = fs.readFileSync('src/platform/browser/server/browserAccountBroker.ts', 'utf8');
assert.match(source, /ignoreDefaultArgs:\s*\[\.\.\.BROKER_IGNORED_DEFAULT_ARGS\]/, 'the launch uses the shared list');
assert.doesNotMatch(source.replace(/BROKER_IGNORED_DEFAULT_ARGS = Object\.freeze\([^)]*\)/, ''), /'--use-mock-keychain'|'--password-store=basic'/, 'no launch adds the flags back');
// Windows has Chrome and Edge in its own places; a Linux browser window needs the display's variables.
const { windowsBrowserPaths } = await import('../src/platform/browser/server/windowsBrowsers');
const installs = { ProgramFiles: 'P', 'ProgramFiles(x86)': 'X', LOCALAPPDATA: 'L' };
const found = windowsBrowserPaths(installs, 'win32');
assert.equal(found.filter(file => file.endsWith('chrome.exe')).length, 3);
assert.equal(found.filter(file => file.endsWith('msedge.exe')).length, 2);
assert.deepEqual(windowsBrowserPaths(installs, 'linux'), []);
const { browserEnvironment } = await import('../src/platform/browser/server/browserAccountBroker');
const passed = browserEnvironment('/profile', { DISPLAY: ':0', XDG_RUNTIME_DIR: '/run/user/1', OPENAI_API_KEY: 'synthetic' });
assert.equal(passed.DISPLAY, ':0'); assert.equal(passed.XDG_RUNTIME_DIR, '/run/user/1'); assert.equal(passed.HOME, '/profile');
assert.equal(passed.OPENAI_API_KEY, undefined); assert.ok(!('WAYLAND_DISPLAY' in passed));
console.log('browserAccountKeychain: the account browser keeps logins with the system keychain');
