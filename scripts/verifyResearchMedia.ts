// Optional live check: synthetic audio/video only; consumes native Codex turns.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';
import { mediaProjection } from '../src/features/ask-ai/server/research/mediaReader';
import { wav } from '../tests/fixtures/researchFiles';

const root = await mkdtemp(path.join(os.tmpdir(), 'research-media-check-')), engine = createCodexResearchEngine({ sessionRoot: root });
const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 120000);
try {
  const status = await engine.status(controller.signal); assert.ok(status.installed && status.authenticated, 'Sign in to Codex first.');
  const model = status.models.find(item => /gpt-6-luna/.test(item.id)) || status.models[0]; assert.ok(model);
  const selection = { model: model.id, ...(model.efforts.includes('low') ? { effort: 'low' } : {}), tools: [], signal: controller.signal, callTool: async () => { throw new Error('No tools authorized.'); }, onText: () => {} };
  let recording = wav();
  if (process.platform === 'darwin') { const spoken = path.join(root, 'spoken.wav'); execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', spoken, '--file-format=WAVE', '--data-format=LEI16@16000', 'This is a synthetic audio test. The secret color is orange.']); recording = await readFile(spoken); }
  const audio = await mediaProjection(recording, false, controller.signal);
  if (process.platform === 'darwin') assert.match(audio.text, /orange/i);
  const answer = await engine.run({ ...selection, prompt: `Use this local machine-generated speech transcript as context. ${audio.text}\nWhat color was mentioned? Reply with one word.`, attachments: [{ id: randomUUID(), name: 'speech.wav', size: audio.audio!.length, mime: 'audio/wav', kind: 'audio', ...audio }] });
  if (process.platform === 'darwin') assert.match(answer.trim(), /^orange[.!]?$/i);
  else assert.ok(answer.trim()); console.log('PASS: local speech transcript interpreted by native Codex.');
  const file = path.join(root, 'square.mp4'); execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=96x64:d=1', '-c:v', 'mpeg4', '-threads', '1', file]);
  const video = await mediaProjection(await readFile(file), true, controller.signal);
  const result = await engine.run({ ...selection, prompt: 'What is the prominent color in the sampled video frames? Reply with one color word only.', attachments: [{ id: randomUUID(), name: 'square.mp4', size: 1000, mime: 'video/mp4', kind: 'video', ...video }] });
  assert.match(result.trim(), /^blue[.!]?$/i); console.log('PASS: sampled video recognized.');
} finally { clearTimeout(timer); controller.abort(); await engine.dispose(); await rm(root, { recursive: true, force: true }); }
