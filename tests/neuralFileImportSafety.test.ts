import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNeuralImportRequestFits,
  MAX_NEURAL_IMPORT_BATCH_BYTES,
  MAX_NEURAL_IMPORT_FILE_BYTES,
  NEURAL_IMPORT_REQUEST_HEADROOM_BYTES,
  NeuralImportLimitError,
  readNeuralImportSelection,
} from '../src/features/neural-map/ui/neuralFileImport';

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
  readAsDataURL(file: File) {
    if (pendingReads) return;
    this.result = `data:${file.type || 'application/octet-stream'};base64,AQID`;
    queueMicrotask(() => this.onload?.());
  }
  abort() { this.aborted = true; this.onabort?.(); }
}

Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: TestReader });

try {
  const hugeBatch = new File([], 'huge.bin', { type: 'application/octet-stream' });
  Object.defineProperty(hugeBatch, 'size', { value: MAX_NEURAL_IMPORT_BATCH_BYTES + 1 });
  await assert.rejects(readNeuralImportSelection({
    files: [hugeBatch],
    currentText: '',
    existingFiles: [],
    jsonBodyLimitBytes: 12 * 1024 * 1024,
  }), NeuralImportLimitError);
  assert.equal(readerCount, 0, 'over-budget batches are rejected before FileReader allocation');

  const oversized = new File([], 'oversized.bin', { type: 'application/octet-stream' });
  Object.defineProperty(oversized, 'size', { value: MAX_NEURAL_IMPORT_FILE_BYTES + 1 });
  const oversizedResult = await readNeuralImportSelection({
    files: [oversized],
    currentText: '',
    existingFiles: [],
    jsonBodyLimitBytes: 24 * 1024 * 1024,
  });
  assert.equal(oversizedResult.files.length, 0);
  assert.match(oversizedResult.errors[0], /15 MB per-file limit/);
  assert.equal(readerCount, 0, 'oversized individual files are skipped before FileReader allocation');

  const binary = new File([new Uint8Array([1, 2, 3])], 'evidence.bin', { type: 'application/octet-stream' });
  const tightResult = await readNeuralImportSelection({
    files: [binary],
    currentText: '',
    existingFiles: [],
    jsonBodyLimitBytes: NEURAL_IMPORT_REQUEST_HEADROOM_BYTES + 100,
  });
  assert.equal(tightResult.files.length, 0);
  assert.match(tightResult.errors[0], /active server request limit/);
  assert.equal(readerCount, 0, 'transport-oversized binaries are skipped before base64 allocation');

  const text = new File(['grounded evidence'], 'evidence.txt', { type: 'text/plain' });
  const result = await readNeuralImportSelection({
    files: [text, binary],
    currentText: 'existing evidence',
    existingFiles: [],
    jsonBodyLimitBytes: 1024 * 1024,
  });
  assert.match(result.text, /existing evidence\n\n---\n\ngrounded evidence/);
  assert.deepEqual(result.files, [{
    data: 'AQID',
    mimeType: 'application/octet-stream',
    name: 'evidence.bin',
    sourceBytes: 3,
  }]);
  assert.deepEqual(result.errors, []);

  const parts = [
    { text: result.text },
    { inlineData: { data: result.files[0].data, mimeType: result.files[0].mimeType } },
  ];
  const requestBytes = assertNeuralImportRequestFits(parts, 1024 * 1024);
  assert.ok(requestBytes > 0);
  assert.throws(
    () => assertNeuralImportRequestFits(parts, requestBytes + NEURAL_IMPORT_REQUEST_HEADROOM_BYTES - 1),
    NeuralImportLimitError,
  );

  pendingReads = true;
  const controller = new AbortController();
  const pending = readNeuralImportSelection({
    files: [text],
    currentText: '',
    existingFiles: [],
    jsonBodyLimitBytes: 1024 * 1024,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  pendingReads = false;

  const root = path.resolve(import.meta.dirname, '..');
  const source = fs.readFileSync(path.join(root, 'src/features/neural-map/ui/index.tsx'), 'utf8');
  assert.doesNotMatch(source, /file\.text\(\)|new FileReader|readAsDataURL/);
  assert.match(source, /fetchUploadLimits\(controller\.signal\)/);
  assert.match(source, /readNeuralImportSelection\(\{/);
  assert.match(source, /fileReadGenerationRef\.current === generation/);
  assert.match(source, /fileReadControllerRef\.current\?\.abort\(\)/);
  assert.match(source, /openWindow\('analytics','Analytics'\)/);
  const mapImport=source.slice(source.indexOf('const handleImport ='),source.indexOf('const handleImport =')+20000);
  assert.doesNotMatch(mapImport,/new GoogleGenAI/,'External AI parsing belongs to native Analytics intake.');
} finally {
  if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader);
  else Reflect.deleteProperty(globalThis, 'FileReader');
}

console.log('Neural Map file import safety contracts passed.');
