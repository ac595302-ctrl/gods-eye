import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getLaunchLogoMaxBytes,
  LAUNCH_LOGO_REQUEST_HEADROOM_BYTES,
  MAX_LAUNCH_LOGO_BYTES,
  MAX_LAUNCH_LOGO_PIXELS,
  prepareLaunchLogo,
  validateLaunchLogoInput,
} from '../src/pages/launchLogoUpload';

const descriptors = new Map(['Image', 'FileReader'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
let mode: 'success' | 'pending' | 'too-many-pixels' = 'success';
let created = 0;
let readers = 0;
const revoked: string[] = [];
const images: TestImage[] = [];

class TestImage {
  naturalWidth = mode === 'too-many-pixels' ? 8_000 : 512;
  naturalHeight = mode === 'too-many-pixels' ? Math.ceil(MAX_LAUNCH_LOGO_PIXELS / 8_000) + 1 : 256;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  srcValue = '';
  constructor() { images.push(this); }
  set src(value: string) {
    this.srcValue = value;
    if (mode !== 'pending') queueMicrotask(() => this.onload?.());
  }
  removeAttribute() { this.srcValue = ''; }
}

class TestReader {
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  aborted = false;
  constructor() { readers += 1; }
  readAsDataURL(file: File) {
    this.result = `data:${file.type};base64,aGVsbG8=`;
    queueMicrotask(() => this.onload?.());
  }
  abort() { this.aborted = true; this.onabort?.(); }
}

Object.defineProperty(globalThis, 'Image', { configurable: true, value: TestImage });
Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: TestReader });
URL.createObjectURL = () => `blob:logo-${++created}`;
URL.revokeObjectURL = (url) => { revoked.push(url); };

try {
  assert.equal(getLaunchLogoMaxBytes(12 * 1024 * 1024), MAX_LAUNCH_LOGO_BYTES);
  assert.equal(getLaunchLogoMaxBytes(LAUNCH_LOGO_REQUEST_HEADROOM_BYTES + 4_001), 3_000);
  assert.equal(getLaunchLogoMaxBytes(Number.NaN), 0);

  assert.throws(
    () => validateLaunchLogoInput(new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }), MAX_LAUNCH_LOGO_BYTES),
    /PNG, JPEG, or WEBP/,
  );
  assert.equal(created, 0);
  assert.equal(readers, 0);

  const oversized = new File([], 'logo.png', { type: 'image/png' });
  Object.defineProperty(oversized, 'size', { value: MAX_LAUNCH_LOGO_BYTES + 1 });
  await assert.rejects(prepareLaunchLogo(oversized, MAX_LAUNCH_LOGO_BYTES), /upload limit/);
  assert.equal(created, 0, 'oversized input is rejected before decoder allocation');
  assert.equal(readers, 0, 'oversized input is rejected before base64 allocation');

  const logo = new File(['hello'], 'logo.png', { type: 'image/png' });
  assert.equal(await prepareLaunchLogo(logo, MAX_LAUNCH_LOGO_BYTES), 'data:image/png;base64,aGVsbG8=');
  assert.equal(images[0].srcValue, '');
  assert.equal(revoked.length, created);

  mode = 'too-many-pixels';
  await assert.rejects(prepareLaunchLogo(logo, MAX_LAUNCH_LOGO_BYTES), /safe decoded-image dimensions/);
  assert.equal(readers, 1, 'unsafe decoded dimensions are rejected before base64 allocation');

  mode = 'pending';
  const controller = new AbortController();
  const pending = prepareLaunchLogo(logo, MAX_LAUNCH_LOGO_BYTES, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(images.at(-1)?.onload, null);
  assert.equal(revoked.length, created, 'success, dimension rejection, and cancellation revoke decoder URLs');

  const root = path.resolve(import.meta.dirname, '..');
  // The logo changes from Launcher Setup; the main menu's logo is no longer a file picker.
  const menu = fs.readFileSync(path.join(root, 'src/pages/LaunchScreen.tsx'), 'utf8');
  assert.doesNotMatch(menu, /type="file"|upload-logo/);
  const owner = fs.readFileSync(path.join(root, 'src/pages/launchLogoUpload.ts'), 'utf8');
  const setup = fs.readFileSync(path.join(root, 'src/pages/Launcher.tsx'), 'utf8');
  assert.doesNotMatch(owner + setup, /new FileReader|readAsDataURL/);
  assert.match(owner, /fetchUploadLimits\(signal\)/);
  assert.match(owner, /prepareLaunchLogo\(file, maxBytes, signal\)/);
  assert.match(owner, /if \(!response\.ok\)/);
  assert.match(setup, /logoUpload\.current\?\.abort\(\)/);
  assert.match(setup, /uploadLaunchLogo\(file, controller\.signal\)/);
  assert.match(setup, /if \(controller\.signal\.aborted\) return/);
} finally {
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('Launch logo upload safety contracts passed.');
