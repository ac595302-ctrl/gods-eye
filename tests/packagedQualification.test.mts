import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { packagedExecutable, qualificationEnvironment, bundleExecutable } from '../scripts/packagedQualification.mjs';
import { featureMarkers, featurePath, sidebarCoverage, waitForFeature } from '../scripts/platformFeatureCoverage.mjs';

test('packaged discovery finds the Linux builder name and rejects ambiguity', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-discovery-fixture-'));
  try {
    const unpacked = path.join(folder, 'linux-unpacked'); fs.mkdirSync(unpacked);
    const executable = path.join(unpacked, 'gods-eye-preview'); fs.writeFileSync(executable, 'synthetic');
    assert.equal(packagedExecutable({ root: folder, platform: 'linux', explicit: '' }), executable);
    fs.writeFileSync(path.join(unpacked, 'gods-eye-desktop-preview'), 'synthetic duplicate');
    assert.throws(() => packagedExecutable({ root: folder, platform: 'linux', explicit: '' }), /found 2/);
    assert.equal(packagedExecutable({ root: folder, explicit: executable }), executable);
    assert.throws(() => packagedExecutable({ root: folder, explicit: path.join(folder, 'missing') }), /does not exist/);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('macOS bundle lookup honors CFBundleExecutable and rejects an escaping symlink', { skip: process.platform !== 'darwin' }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-bundle-fixture-'));
  try {
    const bundle = path.join(folder, 'Gods Eye.app');
    const mac = path.join(bundle, 'Contents', 'MacOS'); fs.mkdirSync(mac, { recursive: true });
    fs.writeFileSync(path.join(bundle, 'Contents', 'Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>actual-executable</string></dict></plist>');
    const file = path.join(mac, 'actual-executable'); fs.writeFileSync(file, 'synthetic');
    assert.equal(bundleExecutable(bundle), fs.realpathSync(file));
    fs.rmSync(file); const outside = path.join(folder, 'outside'); fs.writeFileSync(outside, 'synthetic'); fs.symlinkSync(outside, file);
    assert.throws(() => bundleExecutable(bundle), /inside Contents/);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('qualification environment isolates acquisition and preserves platform essentials', () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-env-fixture-'));
  const env = qualificationEnvironment(profile, 3491);
  for (const name of ['GODS_EYE_NEWS_COLLECTOR', 'GODS_EYE_NEWS_PHOTOS', 'GODS_EYE_WORLD_DATASETS', 'GODS_EYE_STORAGE_MAINTENANCE']) assert.equal(env[name], 'off');
  assert.equal(env.GODS_EYE_DESKTOP_PORT, '3491');
  assert.equal(env.GODS_EYE_DESKTOP_PROFILE, profile);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, 'config', 'update-check.json'), 'utf8')), { automatic: false });
  assert.equal('OPENAI_API_KEY' in env, false);
  fs.rmSync(profile, { recursive: true, force: true });
});

test('route coverage names the complete reviewed sidebar registry and rejects missing or duplicate features', () => {
  const registry = fs.readFileSync(new URL('../src/platform/featurePresentationRegistry.tsx', import.meta.url),'utf8').split('export const SIDEBAR_PRESENTATION_SECTIONS')[1].split('const windowIcons')[0];
  const routes = [...registry.matchAll(/item\('[^']+', '[^']+', '(\/dashboard[^']*)'/g)].map(match => match[1]);
  assert.deepEqual(Object.keys(featureMarkers).map(featurePath).sort(), routes.sort());
  const ids = Object.keys(featureMarkers).map(name => 'sidebar-nav-' + name);
  assert.deepEqual(sidebarCoverage(ids), { missing: [], unexpected: [], duplicates: [] });
  assert.deepEqual(sidebarCoverage([...ids.slice(1), ids[1], 'sidebar-nav-unreviewed']), { missing: [ids[0]], unexpected: ['sidebar-nav-unreviewed'], duplicates: [ids[1]] });
});

test('feature readiness requires a route, active sidebar item and marker, then rejects loading and error boundary', async () => {
  const origin = 'http://127.0.0.1:3491';
  const calls: string[] = [];
  const fixture = (visible: string) => ({
    waitForURL: async (url: string) => { calls.push(url); },
    locator: (selector: string) => ({ first: () => ({ waitFor: async () => {calls.push(selector);} }), waitFor: async () => {calls.push(selector);} }),
    getByText: (text: string) => ({ isVisible: async () => visible === text }),
  });
  await assert.rejects(waitForFeature(fixture('Opening…'), 'intel-search', origin), /loader/);
  await assert.rejects(waitForFeature(fixture('This feature couldn’t load'), 'intel-search', origin), /boundary/);
  assert.equal(await waitForFeature(fixture(''), 'intel-search', origin), 'ready');
  assert.ok(calls.includes(origin + '/dashboard/intel-search'));
  assert.ok(calls.includes('[data-testid="sidebar-nav-intel-search"][aria-current="page"]'));
  assert.ok(calls.includes(featureMarkers['intel-search']));
});
