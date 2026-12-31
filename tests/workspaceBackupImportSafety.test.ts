import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  prepareWorkspaceBackupImport,
  WorkspaceBackupImportError,
} from '../src/components/modals/workspaceBackupImport';

const originalReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
let readerCount = 0;
let pendingReads = false;

class TestReader {
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() { readerCount += 1; }
  readAsText(file: File) {
    if (pendingReads) return;
    void file.text().then((text) => {
      this.result = text;
      this.onload?.();
    });
  }
  abort() { this.onabort?.(); }
}

Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: TestReader });

try {
  await assert.rejects(
    prepareWorkspaceBackupImport(new File(['nope'], 'backup.txt', { type: 'text/plain' }), 64 * 1024),
    WorkspaceBackupImportError,
  );
  assert.equal(readerCount, 0, 'non-JSON backup rejected before FileReader allocation');

  const oversized = new File([], 'backup.json', { type: 'application/json' });
  Object.defineProperty(oversized, 'size', { value: 64 * 1024 + 1 });
  await assert.rejects(prepareWorkspaceBackupImport(oversized, 64 * 1024), /server's 0\.1 MB JSON request limit/);
  assert.equal(readerCount, 0, 'transport-oversized backup rejected before FileReader allocation');

  await assert.rejects(
    prepareWorkspaceBackupImport(new File(['[1,2]'], 'backup.json', { type: 'application/json' }), 64 * 1024),
    /must be a JSON object/,
  );
  await assert.rejects(
    prepareWorkspaceBackupImport(new File(['{broken'], 'backup.json', { type: 'application/json' }), 64 * 1024),
    /not valid JSON/,
  );

  const valid = new File(['{"settings":[{"id":"one"}]}'], 'backup.json', { type: 'application/json' });
  const prepared = await prepareWorkspaceBackupImport(valid, 64 * 1024);
  assert.deepEqual(JSON.parse(prepared.body), { backup: { settings: [{ id: 'one' }] }, replace: false });
  assert.equal(prepared.requestBytes, new TextEncoder().encode(prepared.body).byteLength);

  pendingReads = true;
  const controller = new AbortController();
  const pending = prepareWorkspaceBackupImport(valid, 64 * 1024, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  pendingReads = false;

  const root = path.resolve(import.meta.dirname, '..');
  const source = fs.readFileSync(path.join(root, 'src/components/modals/SettingsModal.tsx'), 'utf8');
  assert.doesNotMatch(source, /JSON\.parse\(await file\.text\(\)\)/);
  assert.match(source, /fetchUploadLimits\(controller\.signal\)/);
  assert.match(source, /prepareWorkspaceBackupImport\(file, limits\.jsonBodyLimitBytes, controller\.signal\)/);
  assert.match(source, /signal: controller\.signal/);
  assert.match(source, /backupImportGenerationRef\.current !== generation/);
  assert.match(source, /backupImportControllerRef\.current\?\.abort\(\)/);
  assert.match(source, /!file \|\| !backupImportMountedRef\.current/);
} finally {
  if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader);
  else Reflect.deleteProperty(globalThis, 'FileReader');
}

console.log('Workspace backup import safety contracts passed.');
