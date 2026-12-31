#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const assetsDir = path.join(root, 'dist', 'assets');
const manifestPath = path.join(root, 'dist', '.vite', 'manifest.json');

const HEAVY_CHUNKS = {
  appShell: /^App-/,
  forceGraph: /vendor-force-graph/,
  threeCore: /vendor-three-core/,
  threeExamples: /vendor-three-examples/,
  pdf: /(?:vendor-pdf|jspdf)/,
  charts: /lightweight-charts/,
  aiGeneration: /(?:aiProvider|geminiService)-/,
  entityCatalog: /EntityCatalog/,
  flowEditor: /^Flows-/,
};

const routeBudgets = [
  {
    id: 'article-reader', label: 'Article Reader initial view',
    sources: ['src/components/modals/ReaderModal.tsx'], maxKiB: 700,
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf', 'charts', 'aiGeneration'],
  },
  {
    id: 'feed', label: 'Global Feed default view', sources: [],
    // User-requested rollback restores the pre-resilience eager feed owners.
    outputMarker: 'Search the feed', maxKiB: 1100,
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf'],
  },
  {
    id: 'research', label: 'Shared Research conversation', sources: [],
    // A sentence that only the panel itself has (the earlier one went with its old empty state, 22 Dec 2026).
    outputMarker: 'Finish dictation before sending.', maxKiB: 700,
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf', 'charts'],
  },
  {
    id: 'world-map', label: 'World Map default view',
    sources: ['src/features/world-map/ui/index.tsx'], maxKiB: 1600,
    // Shared scene contracts can make Rollup name this dynamic entry by its
    // emitted common chunk. Resolve that same owner without raising its limit.
    outputMarker: 'World Map needs a Google Maps API key to show the 3D map.',
    // Layer/detail charts are useful map content, not an accidental dependency.
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf'],
  },
  {
    id: 'neural-selector', label: 'Neural Map renderer selector',
    sources: ['src/features/neural-map/ui/NeuralGraphCanvas.tsx'], maxKiB: 250,
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf', 'charts'],
  },
  {
    id: 'neural-overview', label: 'Neural Map overview renderer',
    sources: ['src/features/neural-map/ui/NeuralOverviewCanvas.tsx'], maxKiB: 1600,
    // Three core and OrbitControls retain the existing 3D visuals and navigation.
    banned: ['forceGraph', 'pdf', 'charts', 'appShell'],
  },
  {
    id: 'files',
    label: 'Unified Files default view',
    sources: ['src/features/unified-files/ui/index.tsx'],
    maxKiB: 620,
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf', 'charts', 'entityCatalog'],
  },
  {
    id: 'command-center',
    label: 'Command Center',
    sources: ['src/features/command-center/ui/CommandCenter.tsx'],
    outputMarker: 'Command Center widgets',
    maxKiB: 940,
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf', 'charts'],
  },
  {
    id: 'tactical-tools',
    label: 'Tactical Tools landing view',
    sources: ['src/features/tactical-tools/ui/index.tsx'],
    // Its tools share the list with it, so the build names the chunk without its source.
    outputMarker: 'tools-hero-copy',
    maxKiB: 525,
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf', 'charts', 'flowEditor'],
  },
  {
    id: 'sports',
    label: 'Global Feed Sports compatibility view',
    sources: ['src/features/global-feed/ui/sports/compat.tsx'],
    maxKiB: 1200,
    // Sports renders charts as useful content. It must not inherit graph, 3D,
    // or PDF engines merely because the shell is shared with other features.
    banned: ['forceGraph', 'threeCore', 'threeExamples', 'pdf'],
  },
];

// Modules reached only through deferred imports can silently disappear from a
// production build. Their presence proves that each heavy owner remains
// available after it leaves the default route closure.
const requiredDynamicModules = [
  'src/components/modals/ReaderModal.tsx',
  'src/components/modals/ReaderIntelPanel.tsx',
  'src/features/ask-ai/ui/research/ModelReasoningPicker.tsx',
  'src/features/unified-files/ui/index.tsx',
  'src/features/unified-memory/ui/entities/NewsActorRepairPanel.tsx',
  'src/features/unified-memory/ui/entities/MergeCorrectionHistory.tsx',
  'src/features/automation/ui/Flows.tsx',
  'src/features/global-feed/ui/sports/index.tsx',
  'src/features/external-apps/runtime/flashWireService.ts',
  'src/features/neural-map/ui/NeuralForceCanvas.tsx',
  'src/features/neural-map/ui/NeuralOverviewCanvas.tsx',
  'src/features/ask-ai/ui/research/AutomationPanel.tsx',
  'src/features/ask-ai/ui/research/ConversationPanel.tsx',
  'src/features/ask-ai/ui/research/PluginPanel.tsx',
  'src/features/ask-ai/ui/research/InstructionEditor.tsx',
  'src/features/world-map/ui/components/WorldScenesPanel.tsx',
  'src/features/world-map/ui/components/CloseMapPreviewLayer.tsx',
];

if (!fs.existsSync(assetsDir) || !fs.existsSync(manifestPath)) {
  console.error('Production manifest/assets are missing. Run npm run build first.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

function entrySource(key, entry) {
  return (typeof entry?.src === 'string' ? entry.src : key).replace(/\\/g, '/');
}

function routeStartKeys(route) {
  const starts = Object.entries(manifest)
    .filter(([key, entry]) => route.sources.includes(entrySource(key, entry)))
    .map(([key]) => key);
  if (starts.length || !route.outputMarker) return starts;
  return Object.entries(manifest)
    .filter(([, entry]) => {
      if (!entry?.isDynamicEntry || typeof entry.file !== 'string') return false;
      const outputPath = path.join(root, 'dist', entry.file);
      return fs.existsSync(outputPath) && fs.readFileSync(outputPath, 'utf8').includes(route.outputMarker);
    })
    .map(([key]) => key);
}

function staticClosure(startKeys) {
  const seenKeys = new Set();
  const files = [];
  const queue = [...startKeys];
  while (queue.length) {
    const key = queue.pop();
    if (seenKeys.has(key)) continue;
    const entry = manifest[key];
    if (!entry) continue;
    seenKeys.add(key);
    if (typeof entry.file === 'string') files.push(entry.file);
    for (const dependency of entry.imports || []) queue.push(dependency);
  }
  return [...new Set(files)].sort();
}

/** How the start comes to a file: the shortest way over static imports. */
function importPath(startKeys, file) {
  const from = new Map(startKeys.map(key => [key, null])), queue = [...startKeys];
  for (const key of queue) {
    if (manifest[key]?.file === file) { const steps = []; for (let at = key; at; at = from.get(at)) steps.unshift(path.basename(manifest[at].file)); return steps.join(' > '); }
    for (const next of manifest[key]?.imports || []) if (!from.has(next)) { from.set(next, key); queue.push(next); }
  }
  return '';
}

let failed = false;
for (const route of routeBudgets) {
  const starts = routeStartKeys(route);
  if (!starts.length) {
    console.error(`${route.label}: no production entry matched ${route.sources.join(', ') || route.outputMarker}.`);
    failed = true;
    continue;
  }
  if (starts.length > 1) {
    console.error(`${route.label}: ambiguous production entries: ${starts.join(', ')}`);
    failed = true;
    continue;
  }
  const files = staticClosure(starts);
  const bytes = files.reduce((total, file) => total + fs.statSync(path.join(root, 'dist', file)).size, 0);
  const kib = bytes / 1024;
  const violations = [];
  for (const file of files) {
    const basename = path.basename(file);
    for (const key of route.banned) {
      if (HEAVY_CHUNKS[key].test(basename)) violations.push(`${file} (${key})`);
    }
  }

  console.log(`${route.label} static closure:`);
  console.log(`- start: ${starts[0]}`);
  console.log(`- chunks: ${files.length}`);
  console.log(`- transfer source: ${kib.toFixed(1)} KiB / ${route.maxKiB} KiB`);
  files.forEach((file) => console.log(`  ${file}`));

  if (kib > route.maxKiB) {
    console.error(`- budget exceeded by ${(kib - route.maxKiB).toFixed(1)} KiB`);
    const size = file => fs.statSync(path.join(root, 'dist', file)).size;
    for (const file of [...files].sort((left, right) => size(right) - size(left)).slice(0, 16)) console.error(`  ${(size(file) / 1024).toFixed(1)} KiB, ${importPath(starts, file)}`);
    failed = true;
  }
  if (violations.length) {
    console.error('- forbidden static owners:');
    violations.forEach((violation) => console.error(`  ${violation}: ${importPath(starts, violation.replace(/ \([^)]*\)$/, ''))}`));
    failed = true;
  }
  console.log('');
}

const manifestSources = new Set(Object.entries(manifest).map(([key, entry]) => entrySource(key, entry)));
const missingDynamicModules = requiredDynamicModules.filter((required) => !manifestSources.has(required));
if (missingDynamicModules.length) {
  console.error('Deferred dynamic modules are missing from the production build:');
  missingDynamicModules.forEach((moduleSource) => console.error(`- ${moduleSource}`));
  failed = true;
}

console.log(`Deferred dynamic modules present: ${requiredDynamicModules.length - missingDynamicModules.length}/${requiredDynamicModules.length}`);
if (failed) process.exit(1);
console.log('Route closure budgets passed.');
