import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ts from 'typescript';

// One-shot mechanical relocation. Refuses collisions; source logic stays exact.
const root = process.cwd();
const dirs = {
  'src/pages/apps/global-feed': 'src/features/global-feed/ui',
  'src/pages/apps/world-map': 'src/features/world-map/ui',
  'src/pages/apps/neural-map': 'src/features/neural-map/ui',
  'src/pages/apps/intel-search': 'src/features/intel-search/ui',
  'src/pages/apps/external-apps': 'src/features/external-apps/ui',
  'src/pages/apps/alco': 'src/features/stock-desk/ui',
  'src/pages/apps/sports': 'src/features/global-feed/ui/sports',
  'src/pages/apps/analytics': 'src/features/analytics/ui',
  'src/pages/apps/notepad': 'src/features/notepad/ui',
  'src/pages/apps/files': 'src/features/unified-files/ui',
  'src/pages/apps/database': 'src/features/unified-memory/ui/catalog',
  'src/pages/apps/add-entity': 'src/features/unified-memory/ui/add-entity',
  'src/pages/apps/echo': 'src/features/echo-memos/ui',
  'src/pages/apps/recycle-bin': 'src/features/recycle-bin/ui',
  'src/pages/apps/tools': 'src/features/tactical-tools/ui',
  'src/pages/apps/terminal': 'src/features/terminal/ui',
  'src/pages/apps/timeline': 'src/features/global-feed/ui/timeline',
  'src/pages/apps/dossier': 'src/features/report-studio/compat',
  'src/pages/apps/flash-wire': 'src/features/external-apps/compat',
  'src/components/apps/neural-map': 'src/features/neural-map/ui/legacy-reports',
  'src/components/apps/unified-memory': 'src/features/unified-memory/ui/entities',
  'src/components/apps/tools': 'src/features/tactical-tools/ui/creators',
  'src/server/research': 'src/features/ask-ai/server/research',
  'src/server/connectors': 'src/features/external-apps/server/connectors',
};
const files = {
  'src/server/unifiedNewsService.ts': 'src/features/global-feed/server/ingestion/unifiedNewsService.ts',
  'src/server/sportsService.ts': 'src/features/global-feed/server/sports/service.ts',
  'src/server/alcoMarketRoutes.ts': 'src/features/stock-desk/server/market/routes.ts',
  'src/server/alcoMarketStore.ts': 'src/features/stock-desk/server/market/store.ts',
  'src/server/alcoMarketMigrations.ts': 'src/features/stock-desk/server/market/migrations.ts',
  'src/server/alcoQuoteService.ts': 'src/features/stock-desk/server/quotes/service.ts',
  'src/server/openSecretsService.ts': 'src/features/stock-desk/server/alternative-data/openSecretsService.ts',
  'src/server/worldViewProviders.ts': 'src/features/world-map/server/providers.ts',
  'src/server/worldViewMemory.ts': 'src/features/world-map/server/memory.ts',
  'src/server/trafficCameraSourceCache.ts': 'src/features/world-map/server/cameras/sourceCache.ts',
  'src/server/txdotDistricts.ts': 'src/features/world-map/server/cameras/txdotDistricts.ts',
  'src/server/readerParse.worker.ts': 'src/features/article-reader/server/parse/readerParse.worker.ts',
  'src/server/readerParseService.ts': 'src/features/article-reader/server/parse/service.ts',
  'src/server/readerReadability.ts': 'src/features/article-reader/server/parse/readability.ts',
  'src/server/readerMediaGate.ts': 'src/features/article-reader/server/mediaGate.ts',
  'src/server/readerFetchCache.ts': 'src/features/article-reader/server/fetchCache.ts',
  'src/server/publisherArticleIdentity.ts': 'src/features/article-reader/server/publisherIdentity.ts',
  'src/server/publisherSearchIdentity.ts': 'src/features/article-reader/server/searchIdentity.ts',
  'src/server/publisherImages.ts': 'src/features/article-reader/server/publisherImages.ts',
  'src/server/nprTextUrl.ts': 'src/features/article-reader/server/nprTextUrl.ts',
};
const researchFiles = new Set(['ResearchPanel.tsx','ResearchAnswer.tsx','ResearchMessageList.tsx','ResearchActivity.tsx','ResearchAddMenu.tsx','ResearchInlineImage.tsx','ResearchResizeHandle.tsx','DeferredResearchPanel.tsx','DeferredResearchFeature.tsx','DeferredResearchAutomation.tsx','ConversationPanel.tsx','AgentActivity.tsx','NativeQuestion.tsx','ModelReasoningPicker.tsx','ArtifactPreview.tsx','InteractiveResearchVisual.tsx','InstructionEditor.tsx','PluginPanel.tsx','AutomationPanel.tsx','researchClient.ts','conversationClient.ts','preferencesClient.ts','automationClient.ts','researchDiscoveryCache.ts','researchStreamIdle.ts','researchReadRecovery.ts','researchTextBuffer.ts','useResearchDiscoveryRecovery.ts','research.css','researchVisual.css','artifacts.css','agentActivity.css','instructionEditor.css','automation.css']);
for (const name of researchFiles) files['src/pages/apps/external-apps/' + name] = 'src/features/ask-ai/ui/research/' + name;

const ignores = new Set(['node_modules', '.git', 'dist', 'out', 'backend', 'test-results', 'playwright-report', 'output', '.data', '.cache', 'reference']);
const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  if (ignores.has(entry.name) || entry.isSymbolicLink()) return [];
  const target = path.join(directory, entry.name);
  return entry.isDirectory() ? walk(target) : [path.relative(root, target)];
});
const existing = walk(root), existingSet = new Set(existing);
const mapped = file => {
  if (files[file]) return files[file];
  for (const [from,to] of Object.entries(dirs)) if (file === from || file.startsWith(from + '/')) return to + file.slice(from.length);
  return file;
};
const moves = existing.filter(file => mapped(file) !== file).map(from => ({ from, to: mapped(from) }));
if (!moves.length) throw Error('This migration has already run, or the expected source checkout is missing.');
for (const move of moves) if (fs.existsSync(move.to)) throw Error('Destination collision: ' + move.to);
if (new Set(moves.map(move => move.to)).size !== moves.length) throw Error('Non-unique destination.');
const candidates = file => [file, ...['.ts','.tsx','.mjs','.js','.css','.json'].map(ext => file + ext), ...['index.ts','index.tsx','index.js'].map(name => file + '/' + name)];
const resolveLiteral = (owner, value) => {
  if (!value.startsWith('.')) return null;
  const absolute = path.resolve(root, path.dirname(owner), value);
  return candidates(path.relative(root, absolute)).find(file => existingSet.has(file)) || null;
};
const explicit = [...moves.map(move => [move.from, move.to]), ...Object.entries(dirs)].sort((a,b) => b[0].length - a[0].length);
const rewriteLiteral = (owner, value) => {
  const target = resolveLiteral(owner, value);
  if (target) {
    if (mapped(owner) === owner && mapped(target) === target) return value;
    let relative = path.relative(path.dirname(mapped(owner)), mapped(target));
    const originalTarget = path.resolve(root, path.dirname(owner), value);
    if (path.resolve(root,target) !== originalTarget) {
      if (path.basename(target).startsWith('index.')) relative = path.dirname(relative);
      else relative = relative.replace(/\.(?:tsx?|m?js)$/, '');
    }
    return relative.startsWith('.') ? relative : './' + relative;
  }
  // Explicit paths in tests, build commands, architecture checks and docs.
  let next = value;
  for (const [from,to] of explicit) {
    next = next.replaceAll(from, to);
    if (next !== value) break;
  }
  return next;
};
const plan = [], manifest = [];
for (const move of moves) if (!/\.(?:tsx?|m?js|css|json|md)$/.test(move.from)) throw Error('Unsupported binary move needs explicit handling: '+move.from);
for (const owner of existing) {
  if (!/\.(?:tsx?|m?js|css|json|md)$/.test(owner) || owner === 'scripts/organizeFeatureOwners.mjs' || owner === 'tests/globalFeedPerformanceRollback.test.ts') continue;
  const source = fs.readFileSync(owner, 'utf8'), edits = [];
  if (/\.(?:tsx?|m?js)$/.test(owner)) {
    const ast = ts.createSourceFile(owner,source,ts.ScriptTarget.Latest,true,owner.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = node => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const value = node.text, next = rewriteLiteral(owner,value);
        if (next !== value) {
          const before = node.getText(ast), quote = before[0];
          const after = quote + next.replaceAll('\\','\\\\').replaceAll(quote,'\\'+quote).replaceAll('\n','\\n').replaceAll('\r','\\r') + quote;
          edits.push({ start: node.getStart(ast), end: node.end, before, after });
        }
      } else ts.forEachChild(node,visit);
    }; visit(ast);
  } else {
    // JSON paths and docs are exact path text; CSS also has relative imports.
    if (owner.endsWith('.css')) for (const match of source.matchAll(/(['"])(\.[^'"\n]+)\1/g)) {
      const next = rewriteLiteral(owner,match[2]); if (next !== match[2]) edits.push({start:match.index,end:match.index+match[0].length,before:match[0],after:match[1]+next+match[1]});
    }
    else {
      let changed = source;
      for (const [from,to] of explicit) changed = changed.replaceAll(from,to);
      if (changed !== source) edits.push({start:0,end:source.length,before:source,after:changed});
    }
  }
  let next = source;
  for (const edit of edits.sort((a,b) => b.start - a.start)) next = next.slice(0,edit.start)+edit.after+next.slice(edit.end);
  if (mapped(owner) !== owner || next !== source) {
    plan.push({ from: owner, to: mapped(owner), source, next });
    if (mapped(owner) !== owner) manifest.push({ from: owner, to: mapped(owner), sha256: crypto.createHash('sha256').update(source).digest('hex'), edits: edits.map(({start,end,before,after}) => ({start,end,before,after})) });
  }
}
if (!process.argv.includes('--apply')) { console.log(JSON.stringify({ moved: moves.length, rewritten: plan.length, owners: [...new Set(moves.map(move=>move.to.split('/').slice(0,3).join('/')))] },null,2)); process.exit(0); }
// Preflight every original before mutating; no foreign/pre-existing file can be overwritten.
for (const item of plan) if (fs.readFileSync(item.from,'utf8') !== item.source) throw Error('Source changed during planning: '+item.from);
for (const item of plan) { fs.mkdirSync(path.dirname(item.to),{recursive:true}); fs.writeFileSync(item.from,item.next); if(item.to!==item.from)fs.renameSync(item.from,item.to); }
fs.writeFileSync('tests/ledgers/feature-owner-migration.json',JSON.stringify({version:1,files:manifest},null,2)+'\n');
console.log(JSON.stringify({ moved:moves.length,rewritten:plan.length,manifest:'tests/ledgers/feature-owner-migration.json' }));
