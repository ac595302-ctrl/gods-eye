// Optional live native-account check. Consumes two short Codex turns; uses no
// personal files, connector tools, browser state, or mailbox data.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';

function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(kind: string, data: Buffer) {
  const type = Buffer.from(kind); const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([size, type, data, checksum]);
}
const size = 128;
const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
const pixels = Buffer.alloc(size * (1 + size * 3));
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) pixels[y * (1 + size * 3) + 1 + x * 3] = 255;
const image = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-image-check-'));
const engine = createCodexResearchEngine({ sessionRoot: root });
const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 120000);
let threadId: string | undefined;
const session = { key: randomUUID(), onThreadId(id: string) { threadId = id; } };
try {
  const status = await engine.status(controller.signal);
  assert.ok(status.installed && status.authenticated, 'Sign in to Codex first.');
  const model = status.models.find(item => /gpt-6-luna/.test(item.id)) || status.models[0];
  assert.ok(model);
  const selection = { model: model.id, ...(model.efforts.includes('low') ? { effort: 'low' } : {}), tools: [], signal: controller.signal, callTool: async () => { throw new Error('No tools are authorized.'); }, onText: () => {} };
  console.log('Checking synthetic image input and native thread continuation.');
  const answer = await engine.run({ ...selection, session, prompt: 'What is the single prominent color in the attached square? Reply with one color word only.', attachments: [{ id: randomUUID(), name: 'square.png', mime: 'image/png', size: image.length, kind: 'image', data: image }] });
  assert.match(answer.trim(), /^red[.!]?$/i);
  assert.ok(threadId);
  const followup = await engine.run({ ...selection, session: { ...session, threadId }, prompt: 'What was the color of that square? Reply with one color word only.' });
  assert.match(followup.trim(), /^red[.!]?$/i);
  console.log('PASS: native Codex read the image and retained its context after image-file cleanup.');
} finally { clearTimeout(timer); controller.abort(); await engine.dispose(); await rm(root, { recursive: true, force: true }); }
