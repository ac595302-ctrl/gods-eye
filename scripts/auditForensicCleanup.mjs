import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { importMetaReference } from './importMetaReference.mjs';

const root = process.cwd();
const fail = (message) => {
  console.error(`[forensic-cleanup] ${message}`);
  process.exitCode = 1;
};
const exists = (relative) => fs.existsSync(path.join(root, relative));
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const retiredPaths = [
  'src/store/useStore.ts',
  'docs/ALCO_V5_PASS_1.md',
  'docs/ALCO_V5_PASS_2.md',
  'docs/ALCO_V5_PASS_2_EXTENDED_FIXED.md',
  'docs/ALCO_V5_PASS_2_FEEDBACK_FIXED.md',
  'docs/ALCO_V5_PASS_2_TYPES_FIXED.md',
  'docs/ALCO_V5_PASS_3.md',
  'docs/ALCO_RUNTIME_ARCHITECTURE_FINAL.md',
  'docs/BUG_FIX_MASTER_PLAN.md',
  'docs/BUG_FIX_PLAN.md',
  'docs/COVERAGE_MAP.md',
  'docs/FEATURE_IMPLEMENTATION_PLAN.md',
  'docs/FIXES_SUMMARY.md',
  'docs/INTEL_010_V4_EMPTY_EXECUTIVE_ANALYSIS.md',
  'docs/INTEL_SEARCH_HANDOFF_CUTOVER.md',
  'docs/NEW_FEATURES_IMPLEMENTATION_PLAN.md',
  'docs/PHASE_0_BUG_RECONCILIATION.md',
  'docs/assets/intel-agent-os-cover.png',
  'docs/intel-agent-os.md',
  'docs/sota_hardening_implementation_report.md',
  'scripts/analyze_feature_gains.py',
  'scripts/generate_intel_agent_os_paper.py',
  'scripts/pass3_bugs_data.py',
];
for (const relative of retiredPaths) {
  if (exists(relative)) fail(`retired file returned: ${relative}`);
}

const runtimeRoots = ['src', 'server.ts'];
const runtimeFiles = [];
const visit = (relative) => {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) return;
  const stat = fs.statSync(absolute);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(absolute)) visit(path.posix.join(relative, name));
    return;
  }
  if (/\.(?:[cm]?[jt]sx?)$/.test(relative)) runtimeFiles.push(relative);
};
for (const relative of runtimeRoots) visit(relative);

for (const relative of runtimeFiles) {
  const source = read(relative);
  if (source.includes('ai-assistant-storage')) {
    fail(`retired Assistant storage ID is reachable from runtime source: ${relative}`);
  }
  if (/from\s*['"][^'"]*store\/useStore['"]|import\s*\(\s*['"][^'"]*store\/useStore['"]\s*\)/.test(source)) {
    fail(`retired Assistant store import is reachable from runtime source: ${relative}`);
  }
  if (source.includes('reference/tactical-tools-retired')) fail(`retired Tactical Tools archive is imported by runtime source: ${relative}`);
  if (source.includes('reference/intel-search-reset')) {
    fail(`inert Intel Search archive is imported by runtime source: ${relative}`);
  }
  if (source.includes('intel-search-inbox')) {
    fail(`retired unconsumed Intel Search inbox is reachable from runtime source: ${relative}`);
  }
}

const benchmark = read('scripts/benchmarkRemainingStorePersistence.mjs');
if (benchmark.includes('Legacy assistant store') || benchmark.includes('ai-assistant-storage')) {
  fail('remaining-store benchmark still treats the retired Assistant store as active');
}

const pkg = JSON.parse(read('package.json'));
if (pkg.dependencies?.['@types/dompurify'] || pkg.devDependencies?.['@types/dompurify']) {
  fail('redundant @types/dompurify dependency returned; dompurify ships its own declarations');
}

// Follow static imports, exports, require calls, and string-literal dynamic
// imports from both product entrypoints and every test/tool entrypoint. Files
// outside both closures must be an explicit preserved source boundary or an
// ambient declaration; otherwise they are unowned repository residue.
const graphFiles = [];
const visitGraph = (relative) => {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) return;
  const stat = fs.statSync(absolute);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(absolute)) visitGraph(path.join(relative, name));
    return;
  }
  if (/\.(?:[cm]?[jt]sx?)$/.test(relative)) graphFiles.push(absolute);
};
for (const relative of ['src', 'tests', 'scripts']) visitGraph(relative);
for (const relative of ['server.ts', 'vite.config.ts', 'playwright.config.ts']) {
  const absolute = path.join(root, relative);
  if (fs.existsSync(absolute)) graphFiles.push(absolute);
}
const normalizedGraphFiles = [...new Set(graphFiles.map((file) => path.resolve(file)))];
const graphFileSet = new Set(normalizedGraphFiles);
const compilerOptions = {
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  jsx: ts.JsxEmit.ReactJSX,
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ESNext,
};
const dependencyGraph = new Map();
for (const absolute of normalizedGraphFiles) {
  if (!/\.(?:[cm]?[jt]sx?)$/.test(absolute)) continue;
  const source = fs.readFileSync(absolute, 'utf8');
  const sourceFile = ts.createSourceFile(absolute, source, ts.ScriptTarget.Latest, true);
  const specifiers = [];
  const addSpecifier = (node) => {
    if (node && ts.isStringLiteralLike(node)) specifiers.push(node.text);
  };
  const inspect = (node) => {
    const runtimeUrl = importMetaReference(node);
    if (runtimeUrl) specifiers.push(runtimeUrl);
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) addSpecifier(node.moduleSpecifier);
    if (ts.isCallExpression(node) && (
      node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require')
    )) addSpecifier(node.arguments[0]);
    ts.forEachChild(node, inspect);
  };
  inspect(sourceFile);
  const dependencies = [];
  for (const specifier of specifiers) {
    if (!specifier.startsWith('.') && !specifier.startsWith('/')) continue;
    const resolved = ts.resolveModuleName(specifier, absolute, compilerOptions, ts.sys).resolvedModule?.resolvedFileName;
    if (resolved && graphFileSet.has(path.resolve(resolved))) dependencies.push(path.resolve(resolved));
  }
  dependencyGraph.set(absolute, dependencies);
}
const closure = (entries) => {
  const seen = new Set();
  const pending = [...entries];
  while (pending.length) {
    const current = pending.pop();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    for (const dependency of dependencyGraph.get(current) || []) pending.push(dependency);
  }
  return seen;
};
const runtimeClosure = closure([
  path.join(root, 'src/main.tsx'),
  path.join(root, 'server.ts'),
  // Built as its own program by `npm run build`: the link that another AI app starts (dist/godseyeAgentBridge.cjs).
  path.join(root, 'src/features/external-apps/server/hub/agentBridge.entry.ts'),
]);
const supportClosure = closure(normalizedGraphFiles.filter((absolute) => (
  absolute.includes(`${path.sep}tests${path.sep}`)
  || absolute.includes(`${path.sep}scripts${path.sep}`)
  || absolute.endsWith(`${path.sep}vite.config.ts`)
  || absolute.endsWith(`${path.sep}playwright.config.ts`)
)));
const allowedInertSource = new Set([
  // Superseded Analytics/Swarm/Query Scope sources were retired to Git proofs
  // (tests/ledgers/retired-flow-git-proofs.json, commit f6dee429).
  'src/types/maps3d.d.ts',
  // Ambient API declaration for the pinned worker-owned d3-force-3d dependency.
  'src/types/d3-force-3d.d.ts',
  'src/vite-env.d.ts',
]);
// Ambient declarations have no runtime edge. Require the live worker import
// before accepting the octree declaration alongside its force simulation.
const forceOwner = path.join(root, 'src/features/neural-map/ui/neuralDetailedForces.ts');
if (runtimeClosure.has(forceOwner) && /from\s+['"]d3-octree['"]/.test(fs.readFileSync(forceOwner, 'utf8'))) {
  allowedInertSource.add('src/types/d3-octree.d.ts');
}
const sourceFiles = normalizedGraphFiles.filter((absolute) => (
  absolute.includes(`${path.sep}src${path.sep}`)
  && !/\.test\.[cm]?[jt]sx?$/.test(absolute)
));
for (const absolute of sourceFiles) {
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  if (!runtimeClosure.has(absolute) && !supportClosure.has(absolute) && !allowedInertSource.has(relative)) {
    fail(`source file has no runtime, test, or tool owner: ${relative}`);
  }
}

if (!process.exitCode) {
  console.log(`Forensic cleanup audit passed (${runtimeFiles.length} runtime files; ${sourceFiles.length} ownership closures checked).`);
}
