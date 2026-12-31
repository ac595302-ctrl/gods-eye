import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const analysis = fs.readFileSync('src/features/neural-map/ui/legacy-reports/AnalysisPanel.tsx', 'utf8');
const flashWire = fs.readFileSync('src/features/external-apps/runtime/flashWireService.ts', 'utf8');
const app = fs.readFileSync('src/App.tsx', 'utf8');
const server = readBootstrapComposition() + '\n' + fs.readFileSync('src/server/bootstrap/deploymentHttpRuntime.ts', 'utf8') + '\n' + fs.readFileSync('src/server/bootstrap/serveApplication.ts', 'utf8');

assert.match(analysis, /if\(!isOpen\)return/);
assert.match(analysis, /listWorldMemoryAnalyses[\s\S]*?limit:20/);
assert.doesNotMatch(analysis,/generateContent|analyzeNeural|connections\.filter/);
assert.doesNotMatch(analysis, /connections\.filter\(\(connection\) => connection\.source === entity\.id \|\| connection\.target === entity\.id\)\.length/);

assert.match(flashWire, /fetchWithBoundedTimeout/);
assert.match(flashWire, /X-Gods-Eye-Feature': 'flash-wire'/);
assert.match(flashWire, /8_000/);
assert.match(app, /scheduleOwnedIdleTask/);
assert.match(fs.readFileSync('src/utils/ownedIdleTask.ts', 'utf8'), /requestIdleCallback/);

// HMR always rides the app's own HTTP server (no second socket port that parallel test servers fight over);
// with HMR disabled, watch: null means no file events are ever sent on it.
assert.match(server, /hmr: \{ server: httpServer \}/);
assert.doesNotMatch(server, /hmr: disableHmr \? false/);
assert.match(server, /watch: disableHmr \? null : undefined/);
assert.match(server, /http\.createServer\(app\)/);
assert.match(server, /feature: req\.get\("X-Gods-Eye-Feature"\) \|\| null/);

console.log('Unified Memory contention and analysis guard contracts passed.');
