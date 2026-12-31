import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'world-map-recall-scope-'));
const previous = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
try {
  const source = fs.readFileSync('src/features/world-map/ui/index.tsx', 'utf8');
  // e2c99a19 moved the map dropdown onto the canonical search's meaning lane;
  // it stays bounded and never hydrates the graph or returns to the old recall.
  assert.match(source, /searchUnifiedMemory\(\s*\{ query: cleanQuery, mode: 'meaning', limit: 8/);
  assert.doesNotMatch(source, /recallWorldMemory\(|includeGraph: true|getWorldMemoryGraph/);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  if (previous === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
  else process.env.GODS_EYE_WORLD_MEMORY_DIR = previous;
}
console.log('World Map dropdown uses bounded canonical meaning search; no graph hydration or retired recall.');
