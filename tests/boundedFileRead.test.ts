import assert from 'node:assert/strict';
import { readBoundedDataUrl, readBoundedText } from '../src/utils/boundedFileRead';

const originalReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
const readers: FakeReader[] = [];
class FakeReader {
  static readError: Error | null = null;
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  aborted = false;
  constructor() { readers.push(this); }
  readAsDataURL() { if (FakeReader.readError) throw FakeReader.readError; }
  readAsText() { if (FakeReader.readError) throw FakeReader.readError; }
  abort() { this.aborted = true; this.onabort?.(); }
}
Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: FakeReader });
const file = new File(['hello'], 'fixture.txt');
try {
  await assert.rejects(readBoundedDataUrl(file, 4), /size limit/);
  assert.equal(readers.length, 0, 'oversize rejected before FileReader allocation');
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(readBoundedDataUrl(file, 5, cancelled.signal), { name: 'AbortError' });
  assert.equal(readers.length, 0);
  const controller = new AbortController();
  const pending = readBoundedDataUrl(file, 5, controller.signal);
  const lateLoad = readers[0].onload;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  readers[0].result = 'data:text/plain;base64,bGF0ZQ==';
  lateLoad?.();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(readers[0].aborted, true);
  assert.equal(readers[0].onload, null);
  const success = readBoundedDataUrl(file, 5);
  readers[1].result = 'data:text/plain;base64,aGVsbG8=';
  readers[1].onload?.();
  assert.equal(await success, readers[1].result);
  assert.equal(readers[1].onerror, null);
  const failed = readBoundedDataUrl(file, 5);
  readers[2].error = new Error('disk read failed');
  readers[2].onerror?.();
  await assert.rejects(failed, /disk read failed/);

  const nativeAbort = readBoundedDataUrl(file, 5);
  readers[3].onabort?.();
  await assert.rejects(nativeAbort, { name: 'AbortError' });
  assert.equal(readers[3].onload, null);
  assert.equal(readers[3].onabort, null);

  FakeReader.readError = new Error('synchronous FileReader failure');
  const throwingController = new AbortController();
  await assert.rejects(readBoundedDataUrl(file, 5, throwingController.signal), /synchronous FileReader failure/);
  throwingController.abort();
  assert.equal(readers[4].aborted, false, 'a failed read must release its signal listener');
  assert.equal(readers[4].onerror, null);
  FakeReader.readError = null;

  const completedController = new AbortController();
  const completed = readBoundedDataUrl(file, 5, completedController.signal);
  readers[5].result = 'data:text/plain;base64,aGVsbG8=';
  readers[5].onload?.();
  await completed;
  completedController.abort();
  assert.equal(readers[5].aborted, false, 'settled reads must release their signal listener');

  const textReaderCount = readers.length;
  await assert.rejects(readBoundedText(file, 4), /size limit/);
  assert.equal(readers.length, textReaderCount, 'oversize text is rejected before FileReader allocation');
  const textController = new AbortController();
  const textRead = readBoundedText(file, 5, textController.signal);
  readers[textReaderCount].result = 'hello';
  readers[textReaderCount].onload?.();
  assert.equal(await textRead, 'hello');
  textController.abort();
  assert.equal(readers[textReaderCount].aborted, false, 'settled text reads release their signal listener');

  const cancelledTextController = new AbortController();
  const cancelledText = readBoundedText(file, 5, cancelledTextController.signal);
  cancelledTextController.abort();
  await assert.rejects(cancelledText, { name: 'AbortError' });
  assert.equal(readers[textReaderCount + 1].aborted, true);
  assert.equal(readers[textReaderCount + 1].onload, null);
} finally {
  if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader);
  else Reflect.deleteProperty(globalThis, 'FileReader');
}
console.log('Bounded file read contracts passed.');
