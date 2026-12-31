import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ADD_ENTITY_REQUEST_HEADROOM_BYTES,
  AddEntityInputLimitError,
  assertAddEntityRequestFits,
  MAX_ADD_ENTITY_TEXT_BYTES,
  readAddEntityTextFile,
} from '../src/features/unified-memory/ui/add-entity/addEntityInput';

const originalReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
let readerCount = 0;
let pendingReads = false;

class TestReader {
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  aborted = false;
  constructor() { readerCount += 1; }
  readAsText(file: File) {
    if (pendingReads) return;
    void file.text().then((text) => {
      this.result = text;
      this.onload?.();
    });
  }
  abort() { this.aborted = true; this.onabort?.(); }
}

Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: TestReader });

try {
  await assert.rejects(
    readAddEntityTextFile(new File(['binary'], 'evidence.bin', { type: 'application/octet-stream' }), ''),
    AddEntityInputLimitError,
  );
  assert.equal(readerCount, 0, 'unsupported files are rejected before FileReader allocation');

  const oversized = new File([], 'oversized.txt', { type: 'text/plain' });
  Object.defineProperty(oversized, 'size', { value: MAX_ADD_ENTITY_TEXT_BYTES + 1 });
  await assert.rejects(readAddEntityTextFile(oversized, ''), /remaining 2 MB/);
  assert.equal(readerCount, 0, 'oversized files are rejected before FileReader allocation');

  const text = new File(['grounded evidence'], 'evidence.md', { type: 'text/markdown' });
  assert.equal(
    await readAddEntityTextFile(text, 'existing evidence'),
    'existing evidence\n\n[File: evidence.md]\ngrounded evidence',
  );

  await assert.rejects(
    readAddEntityTextFile(text, 'x'.repeat(MAX_ADD_ENTITY_TEXT_BYTES)),
    /remaining 2 MB/,
  );
  assert.equal(readerCount, 1, 'cumulative overflow is rejected before another FileReader allocation');

  pendingReads = true;
  const controller = new AbortController();
  const pending = readAddEntityTextFile(text, '', controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  pendingReads = false;

  const requestBytes = assertAddEntityRequestFits('small input', 64 * 1024);
  assert.ok(requestBytes > 0);
  assert.throws(
    () => assertAddEntityRequestFits('small input', requestBytes + ADD_ENTITY_REQUEST_HEADROOM_BYTES - 1),
    AddEntityInputLimitError,
  );

  const root = path.resolve(import.meta.dirname, '..');
  const source = fs.readFileSync(path.join(root, 'src/features/unified-memory/ui/add-entity/index.tsx'), 'utf8');
  assert.doesNotMatch(source, /new FileReader|readAsText/);
  assert.match(source, /readAddEntityTextFile\(file, existingText, controller\.signal\)/);
  assert.match(source, /fetchUploadLimits\(controller\.signal\)/);
  assert.match(source, /signal: controller\.signal/);
  assert.match(source, /parseGenerationRef\.current === generation/);
  const field = fs.readFileSync(path.join(root, 'src/features/unified-memory/ui/add-entity/EditorFields.tsx'), 'utf8');
  // The canonical lookup is bounded and keyed by BOTH name and type. Responses
  // cannot outlive a new selection. The editor browser test also delays them.
  assert.doesNotMatch(source, /setDuplicateWarning|entities\.find\(\(entity\)/);
  assert.match(field, /JSON\.stringify\(\[word,type,except\?\.id\]\)/);
  assert.match(field, /if\(!controller\.signal\.aborted\)setCheck/);
  assert.match(source, /fileGenerationRef\.current === generation/);
  assert.match(source, /accept="text\/plain,/);
} finally {
  if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader);
  else Reflect.deleteProperty(globalThis, 'FileReader');
}

console.log('Add Entity input safety contracts passed.');
