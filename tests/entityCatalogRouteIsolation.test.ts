import assert from 'node:assert/strict';
import fs from 'node:fs';

const databaseRoute = fs.readFileSync('src/features/unified-memory/ui/catalog/index.tsx', 'utf8');
const catalogShell = fs.readFileSync('src/features/unified-memory/ui/UnifiedMemoryShell.tsx', 'utf8');
const neuralMap = fs.readFileSync('src/features/neural-map/ui/index.tsx', 'utf8');

assert.match(databaseRoute, /from '\.\.\/UnifiedMemoryShell'/);
assert.doesNotMatch(databaseRoute, /from '\.\.\/neural-map'/);
assert.doesNotMatch(databaseRoute, /react-force-graph-3d/);
assert.doesNotMatch(databaseRoute, /from 'three'/);

assert.match(catalogShell, /import Files from/);
assert.doesNotMatch(catalogShell, /neural-map\/ui/);
assert.doesNotMatch(catalogShell, /react-force-graph-3d/);
assert.doesNotMatch(catalogShell, /from 'three'/);
assert.doesNotMatch(catalogShell, /NeuralGraphCanvas/);

// A launch that names a record (Saved article, Send to) reaches the library with it.
assert.match(databaseRoute, /launchData=\{launchData\}/);
assert.match(catalogShell, /<Files launchData=\{launchData\}/);

assert.match(neuralMap, /lazy\(\(\) => import\('\.\/NeuralGraphCanvas'\)\)/);
assert.match(neuralMap, /lazy\(\(\) => import\('\.\/NeuralAnalysisPane'\)\)/);
const analysisPane = fs.readFileSync('src/features/neural-map/ui/NeuralAnalysisPane.tsx', 'utf8');
assert.match(analysisPane, /lazy\(\s*\(\) => import\(["']\.\/legacy-reports\/AnalysisPanel["']\)/);
assert.match(analysisPane, /mode === ["']reports["']/);
assert.match(neuralMap, /lazy\(\(\) => import\('\.\.\/\.\.\/unified-files\/ui'\)\)/);
assert.doesNotMatch(neuralMap, /from 'react-force-graph-3d'/);
assert.doesNotMatch(neuralMap, /from 'three'/);
assert.doesNotMatch(neuralMap, /from 'three-spritetext'/);
assert.doesNotMatch(neuralMap, /import AnalysisPanel from/);
assert.doesNotMatch(neuralMap, /import EntityCatalog from/);

const library=fs.readFileSync('src/features/unified-files/ui/index.tsx','utf8');
assert.doesNotMatch(library,/useFileSystem|useEntityStore|useNewsStore|react-force-graph-3d|three-spritetext/);
assert.match(library,/CanonicalRecordDetails/);
console.log('Library, compatibility route and Neural Map picker share one 2D reader without eager graph libraries.');
