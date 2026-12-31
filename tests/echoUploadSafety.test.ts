import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ECHO_REQUEST_HEADROOM_BYTES,
  getEchoAudioMaxBytes,
  isSupportedEchoAudio,
} from '../src/features/echo-memos/ui/echoUpload';
import { fetchUploadLimits, UploadPolicyUnavailableError } from '../src/utils/uploadPolicy';

// These values mirror server.ts's configuredJsonBodyLimitBytes policy and are
// intentionally passed into the pure Echo calculation, never used by the UI.
const serverDefaultJsonBodyLimitBytes = 12 * 1024 * 1024;
const serverMinimumJsonBodyLimitBytes = 64 * 1024;
const serverMaximumJsonBodyLimitBytes = 25 * 1024 * 1024;
const expectedRawLimit = (jsonBodyLimitBytes: number) => (
  Math.floor((jsonBodyLimitBytes - ECHO_REQUEST_HEADROOM_BYTES - 1) / 4) * 3
);
const rawLimit = getEchoAudioMaxBytes(serverDefaultJsonBodyLimitBytes);
const encodedLength = (bytes: number) => Math.ceil(bytes / 3) * 4;

assert.equal(
  getEchoAudioMaxBytes(serverDefaultJsonBodyLimitBytes),
  expectedRawLimit(serverDefaultJsonBodyLimitBytes),
);
assert.equal(
  getEchoAudioMaxBytes(serverMinimumJsonBodyLimitBytes),
  expectedRawLimit(serverMinimumJsonBodyLimitBytes),
);
assert.equal(
  getEchoAudioMaxBytes(serverMaximumJsonBodyLimitBytes),
  expectedRawLimit(serverMaximumJsonBodyLimitBytes),
);
assert.ok(
  encodedLength(rawLimit) + ECHO_REQUEST_HEADROOM_BYTES < serverDefaultJsonBodyLimitBytes,
  'the accepted raw file must fit after base64 expansion and request headroom',
);
assert.ok(
  encodedLength(rawLimit + 1) + ECHO_REQUEST_HEADROOM_BYTES >= serverDefaultJsonBodyLimitBytes,
  'the next raw byte must not cross the existing JSON body policy',
);
assert.equal(getEchoAudioMaxBytes(Number.NaN), 0);

const originalFetch = globalThis.fetch;
let policyFetches = 0;
globalThis.fetch = (async () => {
  policyFetches += 1;
  return new Response(JSON.stringify({ jsonBodyLimitBytes: serverDefaultJsonBodyLimitBytes, parseDocumentMaxBytes: 8_000_000 }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}) as typeof fetch;
try {
  assert.deepEqual(await fetchUploadLimits(), {
    jsonBodyLimitBytes: serverDefaultJsonBodyLimitBytes,
    parseDocumentMaxBytes: 8_000_000,
  });
  assert.deepEqual(await fetchUploadLimits(), {
    jsonBodyLimitBytes: serverDefaultJsonBodyLimitBytes,
    parseDocumentMaxBytes: 8_000_000,
  });
  assert.equal(policyFetches, 2, 'policy reads must not retain an unbounded cache');
} finally {
  globalThis.fetch = originalFetch;
}

globalThis.fetch = (async () => new Response(JSON.stringify({ jsonBodyLimitBytes: 26 * 1024 * 1024, parseDocumentMaxBytes: 8_000_000 }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})) as typeof fetch;
try {
  await assert.rejects(fetchUploadLimits(), UploadPolicyUnavailableError);
} finally {
  globalThis.fetch = originalFetch;
}

assert.equal(isSupportedEchoAudio(new File(['audio'], 'memo.wav', { type: 'audio/wav' })), true);
assert.equal(isSupportedEchoAudio(new File(['audio'], 'memo.OGG')), true);
assert.equal(isSupportedEchoAudio(new File(['audio'], 'memo.txt', { type: 'text/plain' })), false);

const root = path.resolve(import.meta.dirname, '..');
const echoSource = fs.readFileSync(path.join(root, 'src/features/echo-memos/ui/index.tsx'), 'utf8');
assert.match(echoSource,/retainOriginal/);
assert.match(echoSource,/file.size>ORIGINAL_MAX_BYTES/);
assert.match(echoSource,/receipt.status==='rejected'/);
assert.match(echoSource,/URL.revokeObjectURL/);
assert.match(echoSource,/owner.current\?\.abort/);
assert.doesNotMatch(echoSource,/analyzeAudio|useEntityStore|generateContent|services\/gemini/);
assert.match(echoSource,/projectToWorldMemory:false/);
// The one notice stays in view beside whichever button wrote it.
assert.match(fs.readFileSync(path.join(root, 'src/features/echo-memos/ui/echoMemos.css'), 'utf8'),/\.echo-in>\.echo-notice\{position:sticky/);
console.log('Echo upload safety and explicit local/native boundaries passed.');
const {decodeMemoDataUrl}=await import('../src/features/echo-memos/ui/echoTranscript');
assert.deepEqual(new Uint8Array(decodeMemoDataUrl('data:audio/wav;base64,AQID')),new Uint8Array([1,2,3]));
assert.throws(()=>decodeMemoDataUrl('https://example.com/recording.wav'));

// A memo's related records: registry places only when the memo says their name; everything else as found.
{
  const { relatedToMemo } = await import('../src/features/echo-memos/ui/echoRelated');
  const memo = 'We meet in the Provincia building about the harbor, then drive to San José.';
  const district = (displayLabel: string) => ({ kind: 'location', subtype: 'district', displayLabel });
  assert.equal(relatedToMemo(memo, district('Provincia de Aija')), false);
  assert.equal(relatedToMemo(memo, district('San Jose')), true);
  assert.equal(relatedToMemo(memo, { kind: 'evidence', subtype: 'note', displayLabel: 'Harbor project note' }), true);
}
