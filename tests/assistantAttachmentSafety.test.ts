import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  GMAIL_ATTACHMENT_REQUEST_HEADROOM_BYTES,
  GMAIL_MAX_ATTACHMENT_BYTES,
  GMAIL_MAX_ATTACHMENTS,
  getComposeAttachmentTransportMaxBytes,
  getComposeDraftOwnershipKey,
  getJsonRequestByteLength,
  readComposeAttachment,
} from '../src/components/ai/composeAttachmentSafety';

const originalReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
const readers: FakeReader[] = [];

class FakeReader {
  static mode: 'pending' | 'success' | 'error' = 'pending';
  static result = 'data:text/plain;base64,Zml4dHVyZQ==';
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  aborted = false;

  constructor() { readers.push(this); }

  readAsDataURL() {
    if (FakeReader.mode === 'success') {
      this.result = FakeReader.result;
      queueMicrotask(() => this.onload?.());
    } else if (FakeReader.mode === 'error') {
      this.error = new Error('synthetic reader failure');
      queueMicrotask(() => this.onerror?.());
    }
  }

  abort() {
    this.aborted = true;
    this.onabort?.();
  }
}

Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: FakeReader });

try {
  const serverDefaultJsonBodyLimitBytes = 12 * 1024 * 1024;
  const transportMax = getComposeAttachmentTransportMaxBytes(serverDefaultJsonBodyLimitBytes);
  const encodedLength = (bytes: number) => Math.ceil(bytes / 3) * 4;

  assert.equal(GMAIL_MAX_ATTACHMENTS, 8);
  assert.equal(GMAIL_MAX_ATTACHMENT_BYTES, 20 * 1024 * 1024);
  assert.ok(transportMax > 0 && transportMax < GMAIL_MAX_ATTACHMENT_BYTES, '12 MiB JSON transport must narrow the 20MB raw policy');
  assert.ok(encodedLength(transportMax) + GMAIL_ATTACHMENT_REQUEST_HEADROOM_BYTES < serverDefaultJsonBodyLimitBytes);
  assert.ok(encodedLength(transportMax + 1) + GMAIL_ATTACHMENT_REQUEST_HEADROOM_BYTES >= serverDefaultJsonBodyLimitBytes);
  assert.ok(getComposeAttachmentTransportMaxBytes(64 * 1024) > 0, 'the valid minimum server envelope must still permit a small attachment');
  assert.equal(getComposeAttachmentTransportMaxBytes(Number.NaN), 0);
  assert.equal(getComposeDraftOwnershipKey('compose', ''), 'compose:');
  assert.notEqual(getComposeDraftOwnershipKey('compose', ''), getComposeDraftOwnershipKey('reply', ''));
  assert.notEqual(getComposeDraftOwnershipKey('compose', ''), getComposeDraftOwnershipKey('compose', 'gmail-message-1'));

  const payloadBytes = getJsonRequestByteLength({ text: 'café', attachments: [{ data: 'Zml4dHVyZQ==' }] });
  assert.equal(payloadBytes, Buffer.byteLength(JSON.stringify({ text: 'café', attachments: [{ data: 'Zml4dHVyZQ==' }] })));

  const oversized = new File([new Uint8Array(transportMax + 1)], 'too-large.bin', { type: 'application/octet-stream' });
  await assert.rejects(readComposeAttachment(oversized, transportMax), /size limit/);
  assert.equal(readers.length, 0, 'oversized files are rejected before FileReader allocation');

  const controller = new AbortController();
  const pending = readComposeAttachment(new File(['pending'], 'pending.txt', { type: 'text/plain' }), transportMax, controller.signal);
  const pendingReader = readers[0];
  const lateLoad = pendingReader.onload;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(pendingReader.aborted, true);
  lateLoad?.();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(pendingReader.onload, null, 'cancelled reads release late-load handlers');

  FakeReader.mode = 'error';
  await assert.rejects(readComposeAttachment(new File(['bad'], 'bad.txt'), transportMax), /synthetic reader failure/);
  FakeReader.mode = 'success';
  const recovered = await readComposeAttachment(new File(['good'], 'good.txt', { type: 'text/plain' }), transportMax);
  assert.equal(recovered.filename, 'good.txt');
  assert.equal(recovered.contentType, 'text/plain');
  assert.equal(recovered.data, 'Zml4dHVyZQ==');

  const root = path.resolve(import.meta.dirname, '..');
} finally {
  if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader);
  else Reflect.deleteProperty(globalThis, 'FileReader');
}

console.log('Assistant attachment safety contracts passed.');
