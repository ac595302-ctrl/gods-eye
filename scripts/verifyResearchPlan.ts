// Optional synthetic native planning check. No provider/plugin tools or personal data.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';
const root = await mkdtemp(path.join(os.tmpdir(), 'research-plan-check-')), engine = createCodexResearchEngine({ sessionRoot: root });
const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 120000);
try {
  const status = await engine.status(controller.signal); assert.ok(status.authenticated);
  const model = status.models.find(item => /gpt-6-sol/.test(item.id)) || status.models[0]; assert.ok(model);
  let questions = 0;
  const result = await engine.run({ model: model.id, effort: model.efforts.includes('low') ? 'low' : model.defaultEffort, mode: 'plan', signal: controller.signal, tools: [], prompt: 'Plan a synthetic garden. Before proposing a plan, use request_user_input to ask me whether I prefer flowers or vegetables. This is a test, no external tools or actions. After my answer, return one short sentence.', askUser: async items => { questions++; console.log('Native question received:', items.map(item => item.header).join(', ')); return Object.fromEntries(items.map(item => [item.id, { answers: ['Flowers'] }])); }, onText() {}, callTool: async () => { throw new Error('No tools authorized.'); } });
  assert.ok(questions > 0, 'Native plan did not ask a clarification.'); assert.match(result, /flower/i); console.log('PASS: native plan question answered and planning resumed.');
} finally { clearTimeout(timer); controller.abort(); await engine.dispose(); await rm(root, { recursive: true, force: true }); }
