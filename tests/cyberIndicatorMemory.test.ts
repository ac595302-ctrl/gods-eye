import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CyberIndicator } from '../src/features/world-map/server/cyberIndicators';

// Threat indicators into Unified Memory (24 Nov 2026). SYNTHETIC indicators; real store, isolated directory.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-cyber-memory-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { retainCyberIndicators } = await import('../src/features/world-map/server/cyberMemory');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite'));
try {
  const indicators: CyberIndicator[] = [
    { id: 'tweetfeed:domain:bad.example', source: 'tweetfeed', type: 'domain', value: 'bad.example', labels: ['#phishing'], firstSeen: '2026-11-24T18:00:00.000Z', reporter: '@Researcher1', reference: 'https://x.com/Researcher1/status/1' },
    { id: 'tweetfeed:ip:192.0.2.4', source: 'tweetfeed', type: 'ip', value: '192.0.2.4', labels: [], firstSeen: '2026-11-24T17:00:00.000Z', reporter: '@Researcher1' },
    { id: 'feodo:198.51.100.7:443', source: 'feodo', type: 'ip', value: '198.51.100.7:443', labels: ['QakBot'], firstSeen: '2026-11-20T00:00:00.000Z', country: 'US', network: 'AS64500 EXAMPLE-NET' },
  ];
  assert.equal(retainCyberIndicators(store, indicators), 3);
  retainCyberIndicators(store, indicators);
  const db = (store as any).db;
  assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_objects WHERE subtype='threat_indicator' AND deleted_at IS NULL").get().n, 3, 'a repeat read adds nothing');
  assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_objects WHERE subtype='online_account'").get().n, 1, 'one reporter account for two reports');
  assert.match(db.prepare("SELECT description d FROM intel_world_memory_objects WHERE canonical_key='cyber-indicator:ip:198.51.100.7:443'").get().d, /QakBot.*hosted in US.*not an observed attack/);
  console.log('Cyber indicators in Memory: one record per indicator and per reporter, labelled as listings, never duplicated.');
} finally { store.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
