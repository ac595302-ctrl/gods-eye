#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { auditUnifiedIntelligenceRelease } from '../src/platform/memory/server/unifiedIntelligenceReleaseAudit';

const requestedPath = process.argv[2] || process.env.GODS_EYE_INTEL_DB_PATH || '';
if (!requestedPath) {
  console.error('Usage: npm run release:audit-db -- /absolute/path/to/runtime.sqlite');
  process.exit(2);
}
const dbPath = path.resolve(requestedPath);
if (!fs.existsSync(dbPath) || !fs.statSync(dbPath).isFile()) {
  console.error(`Runtime database not found: ${dbPath}`);
  process.exit(2);
}

const db = new Database(dbPath, { readonly: true, fileMustExist: true });
try {
  const result = auditUnifiedIntelligenceRelease(db);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
} finally {
  db.close();
}
