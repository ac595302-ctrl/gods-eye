import assert from 'node:assert/strict';
import fs from 'node:fs';
import {readBootstrapComposition} from './bootstrapComposition';
const entry=fs.readFileSync('src/server/bootstrap/application.ts','utf8'),runtime=fs.readFileSync('src/server/bootstrap/createApplicationRuntime.ts','utf8'),mounts=fs.readFileSync('src/server/bootstrap/mountFeatureRoutes.ts','utf8');
assert.ok(entry.split('\n').length<30);assert.equal(entry.split('createApplicationRuntime();').length,2);assert.equal(entry.split('mountFeatureRoutes(app,runtime)').length,2);assert.equal(entry.split('serveApplication(app,lifetime)').length,2);
assert.doesNotMatch(entry,/register\w+Routes|new YahooFinance|createOAuthRuntime|dotenv\.config/);
assert.match(runtime,/export function createApplicationRuntime/);assert.match(mounts,/runtime:ApplicationRuntime/);assert.doesNotMatch(runtime,/\.listen\(|process\.exit|\.use\(/);assert.doesNotMatch(mounts,/\.listen\(|process\.exit/);
const restored=readBootstrapComposition();assert.ok(restored.indexOf('dotenv.config')<restored.indexOf('const yahooFinance'));assert.ok(restored.indexOf('createOAuthRuntime')<restored.indexOf('async function startServer'));assert.ok(restored.indexOf("app.use('/api',desktopRequestGuard")<restored.indexOf('createIntegrationRuntime(app,'));assert.ok(restored.indexOf('registerServerErrorBoundary(app)')<restored.indexOf('await serveApplication(app,'));
console.log('Application composition now owns one typed runtime, ordered feature mounting and the existing serving/disposal lifetime; no duplicate listener.');
