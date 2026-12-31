#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcRoot = path.join(repoRoot, 'src');

const APPROVED_BRIDGE_WRITERS = new Set([
  'src/features/article-reader/ui/ArticleReader.tsx',
  'src/features/neural-map/ui/index.tsx',
  // Neural Map tabs (18 Dec 2026): a tab is written and read through the shared app adapter; this module uses the bridge
  // only to withdraw the one record of a tab the operator deletes.
  'src/features/neural-map/ui/neuralTabsMemory.ts',
  // One bounded, receipt-gated owner for map layer records. Moved out of GlobeView.
  'src/features/world-map/runtime/geoLayerMemory.ts',
  'src/features/world-map/ui/index.tsx',
  // Saved map views (28 Nov 2026; one app record each since 18 Dec 2026): the view is written through the shared app
  // adapter; this module only flushes that journal at once, withdraws one removed view's source and restores it on
  // undo, and withdraws a view's older capture-bridge record after the view has its own record.
  'src/features/world-map/ui/worldViewsMemory.ts',
  'src/features/external-apps/runtime/flashWireService.ts',
  // addAppData/useAppSession now converge here. It reuses the durable outbox
  // and existing atomic canonical source/original projection, not another store.
  'src/platform/memory/adapter/appDataAdapter.ts',
  // Inspector entity/link edits (F-036): canonical object/relation writes held
  // in the encrypted delivery journal until acknowledged. It uses the queue the
  // bridge chunk hosts, never queueWorldMemoryIngest or packet admission.
  'src/store/useEntityStore.ts',
  'src/store/useNotificationStore.ts',
]);

const RECOVERY_ONLY_BRIDGE_CONSUMERS = new Map([
  ['src/components/layout/DashboardLayout.tsx', [
    'flushQueuedWorldMemoryNow',
  ]],
  ['src/components/modals/SettingsModal.tsx', [
    'recoverWorldMemoryDeliveries',
    'acknowledgeMemoryCaptureFailure',
  ]],
  ['src/features/unified-memory/ui/useMemoryDeliveryStatus.ts', [
    'getWorldMemoryDeliveryStatus',
  ]],
  // Reviewed 23 Dec 2026: sends the kept saves of a closed window once more; it makes no new save.
  ['src/features/unified-memory/ui/MemoryDeliveryNotice.tsx', [
    'finishUnsentMemoryChanges',
  ]],
  ['src/features/unified-memory/ui/MemoryDeliveryDetails.tsx', [
    'inspectPausedMemoryChanges',
  ]],
]);

const CRITICAL_CACHE_ONLY_FILES = new Map([
  ['src/features/global-feed/runtime/sources-review/newsSummaryMemory.ts', [
    'worldMemoryIngestBridge',
    'queueWorldMemoryIngest',
    'UnifiedAI',
    'localStorage',
  ]],
  ['src/store/useNewsStore.ts', [
    'worldMemoryIngestBridge',
    'queueWorldMemoryIngest',
    'ingestIntelligencePackets',
    'articleToIntelligencePacket',
    'projectArticleToWorldMemory',
  ]],
]);

const MUTATING_BRIDGE_FUNCTIONS = [
  'queueWorldMemoryIngest',
  'deleteWorldMemorySourceFromBridge',
  'cancelQueuedWorldMemoryIngest',
  'recoverWorldMemoryDeliveries',
  'acknowledgeMemoryCaptureFailure',
];

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (/\.(ts|tsx|mts|mjs)$/.test(entry.name)) files.push(full);
  }
  return files;
}

const relative = (file) => path.relative(repoRoot, file).split(path.sep).join('/');
const directBridgeImport = /(?:from\s+['"][^'"]*worldMemoryIngestBridge['"]|import\(\s*['"][^'"]*worldMemoryIngestBridge['"]\s*\))/;
const errors = [];
const warnings = [];
const discoveredWriters = [];
const discoveredRecoveryConsumers = [];

for (const file of walk(srcRoot)) {
  const rel = relative(file);
  const source = fs.readFileSync(file, 'utf8');

  if (directBridgeImport.test(source)) {
    if (APPROVED_BRIDGE_WRITERS.has(rel)) {
      discoveredWriters.push(rel);
    } else if (RECOVERY_ONLY_BRIDGE_CONSUMERS.has(rel)) {
      discoveredRecoveryConsumers.push(rel);
      const allowedFunctions = new Set(RECOVERY_ONLY_BRIDGE_CONSUMERS.get(rel));
      for (const mutation of MUTATING_BRIDGE_FUNCTIONS) {
        if (!allowedFunctions.has(mutation) && new RegExp(`\\b${mutation}\\b`).test(source)) {
          errors.push(`${rel}: recovery-only bridge consumer references mutating function ${mutation}.`);
        }
      }
    } else {
      errors.push(`${rel}: new direct World Memory bridge import is not registered.`);
    }
  }

  const forbiddenTokens = CRITICAL_CACHE_ONLY_FILES.get(rel) || [];
  for (const token of forbiddenTokens) {
    if (source.includes(token)) {
      errors.push(`${rel}: cache/local-projection boundary contains forbidden token ${token}.`);
    }
  }
}

for (const approved of APPROVED_BRIDGE_WRITERS) {
  if (!discoveredWriters.includes(approved)) {
    warnings.push(`${approved}: approved legacy writer is no longer present; remove it from the allowlist after review.`);
  }
}
for (const approved of RECOVERY_ONLY_BRIDGE_CONSUMERS.keys()) {
  if (!discoveredRecoveryConsumers.includes(approved)) {
    warnings.push(`${approved}: recovery-only bridge path is no longer present; remove it from the allowlist after review.`);
  }
}

console.log('[memory:write-audit] Registered bridge writers:');
for (const file of discoveredWriters.sort()) console.log(`  - ${file}`);
console.log('[memory:write-audit] Recovery-only bridge consumers:');
for (const file of discoveredRecoveryConsumers.sort()) console.log(`  - ${file}`);
for (const warning of warnings) console.warn(`[memory:write-audit] WARN ${warning}`);

if (errors.length) {
  for (const error of errors) console.error(`[memory:write-audit] ERROR ${error}`);
  process.exit(1);
}

console.log(`[memory:write-audit] Passed with ${discoveredWriters.length} registered writer(s) and ${discoveredRecoveryConsumers.length} recovery consumer(s).`);
