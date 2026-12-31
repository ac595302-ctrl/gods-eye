import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// An alert change is written one second later. A quit inside that second must not lose it (21 Dec 2026).
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alerts-exit-'));
process.env.GODS_EYE_DATA_DIR = root;
try {
  const { saveAlertsBeforeExit, sharedAlerts } = await import('../src/features/alerts/server/sharedAlerts');
  saveAlertsBeforeExit(); // Nothing started yet: a quit must not create the engine.
  const file = path.join(root, 'alerts', 'alerts.json');
  assert.equal(fs.existsSync(file), false);
  const engine = sharedAlerts();
  engine.markSeen('all');
  engine.putRule(null, { name: 'Port closures', keywords: ['port strike'], topics: [], publishers: [], match: 'any', agent: 'codex', instructions: 'Summarise what changed and list the sources.', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  assert.equal(fs.existsSync(file), false, 'the write is delayed');
  saveAlertsBeforeExit();
  assert.match(fs.readFileSync(file, 'utf8'), /Port closures/);
  assert.match(fs.readFileSync('src/server/bootstrap/serveApplication.ts', 'utf8'), /shutting down server runtime\.`\);\s+saveAlertsBeforeExit\(\);/);
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log('Alert changes are saved when the app closes.');
