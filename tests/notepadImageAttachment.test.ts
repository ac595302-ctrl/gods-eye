import assert from 'node:assert/strict';
import {
  compressNotepadImage,
  MAX_NOTEPAD_DECODED_PIXELS,
  MAX_NOTEPAD_IMAGE_INPUT_BYTES,
} from '../src/features/notepad/ui/imageAttachment';

const descriptors = new Map(['Image', 'document', 'FileReader'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
const originalTimeout = globalThis.setTimeout;
let mode: 'success' | 'error' | 'pending' | 'invalid' | 'too-many-pixels' = 'success';
const images: TestImage[] = [];
const revoked: string[] = [];
let created = 0;
let draws = 0;
let outputType = '';
let noContext = false;
let output = 'data:image/png;base64,aGVsbG8=';
class TestImage {
  naturalWidth = mode === 'invalid' ? 0 : mode === 'too-many-pixels' ? 10_000 : 2800;
  naturalHeight = mode === 'too-many-pixels' ? Math.ceil(MAX_NOTEPAD_DECODED_PIXELS / 10_000) + 1 : 1400;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  srcValue = '';
  constructor() { images.push(this); }
  set src(value: string) {
    this.srcValue = value;
    if (mode !== 'pending') queueMicrotask(() => mode === 'error' ? this.onerror?.() : this.onload?.());
  }
  removeAttribute() { this.srcValue = ''; }
}
Object.defineProperty(globalThis, 'Image', { configurable: true, value: TestImage });
Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: class { constructor() { throw new Error('original image must not be base64 allocated'); } } });
Object.defineProperty(globalThis, 'document', { configurable: true, value: {
  createElement: () => ({ width: 0, height: 0,
    getContext: () => noContext ? null : ({ drawImage: () => { draws++; } }),
    toDataURL: (type: string, quality: number) => { outputType = type; assert.equal(quality, 0.82); return output; },
  }),
} });
URL.createObjectURL = () => `blob:fixture-${++created}`;
URL.revokeObjectURL = (url) => { revoked.push(url); };
const file = new File(['fixture'], 'image.png', { type: 'image/png' });
try {
  await assert.rejects(compressNotepadImage(new File(['not image'], 'test.txt', { type: 'text/plain' })), /supported raster image/);
  await assert.rejects(compressNotepadImage(new File(['<svg/>'], 'test.svg', { type: 'image/svg+xml' })), /supported raster image/);
  assert.equal(created, 0, 'invalid types rejected before creating a decoder');
  const oversized = new File([], 'oversized.png', { type: 'image/png' });
  Object.defineProperty(oversized, 'size', { value: MAX_NOTEPAD_IMAGE_INPUT_BYTES + 1 });
  await assert.rejects(compressNotepadImage(oversized), /20 MB Notepad image limit/);
  assert.equal(created, 0, 'oversized input rejected before creating a decoder');
  const result = await compressNotepadImage(file);
  assert.equal(result.width, 1400);
  assert.equal(result.height, 700);
  assert.equal(result.dataUrl, output);
  assert.equal(outputType, 'image/png');
  assert.equal(images[0].srcValue, '');
  assert.equal(revoked.length, created);
  mode = 'error';
  await assert.rejects(compressNotepadImage(file), /Could not decode/);
  mode = 'invalid';
  const beforeDraw = draws;
  await assert.rejects(compressNotepadImage(file), /invalid image dimensions/);
  assert.equal(draws, beforeDraw);
  mode = 'too-many-pixels';
  await assert.rejects(compressNotepadImage(file), /safe decoded-image dimensions/);
  assert.equal(draws, beforeDraw);
  mode = 'pending';
  const controller = new AbortController();
  const pending = compressNotepadImage(file, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(images.at(-1)?.onload, null);
  globalThis.setTimeout = ((fn: () => void) => originalTimeout(fn, 1)) as typeof setTimeout;
  await assert.rejects(compressNotepadImage(file), /timed out/);
  globalThis.setTimeout = originalTimeout;
  mode = 'success';
  output = 'x'.repeat(450_001);
  await assert.rejects(compressNotepadImage(file), /storage limit/);
  noContext = true;
  const fallbackOversize = new File([], 'fallback.png', { type: 'image/png' });
  Object.defineProperty(fallbackOversize, 'size', { value: 500_000 });
  await assert.rejects(compressNotepadImage(fallbackOversize), /cannot fit without image compression/);
  assert.equal(revoked.length, created, 'all successful, failed, cancelled, and timed-out decodes release their URL');
} finally {
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
  globalThis.setTimeout = originalTimeout;
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
console.log('Notepad image lifetime and retention contracts passed.');
