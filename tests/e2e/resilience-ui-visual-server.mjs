// Production asset-only sidecar. No Express, accounts, database, .env, or Maps API.
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const temporary = mkdtempSync(path.join(tmpdir(), 'resilience-ui-visual-build-'));
const results = process.env.RESILIENCE_UI_VISUAL_RESULTS;
const root = process.cwd();
// Pin the qualified pre-change reference; HEAD becomes the new implementation
// after commit. Never silently compare current UI to itself on subsequent runs.
const historicalRef='5a296b50';
// Last verified installed UI, before this pass; the original logo remains pinned separately.
const baselineRef=process.env.RESILIENCE_UI_BASELINE_REF||'7701b97';
const entry = 'tests/e2e/resilience-ui-visual-fixture.html';
const owners = ['src/features/ask-ai/ui/research/ResearchPanel.tsx', 'src/features/global-feed/ui/AskFeedPane.tsx', 'src/features/world-map/ui/AskMapPane.tsx', 'src/features/ask-ai/ui/research/research.css', 'src/features/global-feed/ui/AskFeedPane.css', 'src/features/world-map/ui/askMap.css', 'src/index.css'];
// The pinned reference predates feature moves. Restore its original bytes,
// rebasing only relative module paths through the immutable move ledgers.
const moves=['feature-owner-migration','remaining-owner-migration','service-owner-migration'].flatMap(name=>JSON.parse(readFileSync('tests/ledgers/'+name+'.json','utf8')).files);
const historical=new Set(execFileSync('git',['ls-tree','-r','--name-only',baselineRef],{encoding:'utf8',maxBuffer:8*1024*1024}).trim().split('\n'));
const relocate=file=>{let result=file;for(const move of moves)if(move.from===result)result=move.to;return result;};
const historicalOwner=file=>{if(historical.has(file))return file;const found=[...historical].find(candidate=>relocate(candidate)===file);if(!found)throw Error('No pinned historical owner for '+file);return found;};
const baselinePathMap={};
const gitRead=filename=>execFileSync('git',['show',baselineRef+':'+historicalOwner(filename)],{maxBuffer:8*1024*1024});
const originals=new Map(owners.map(filename=>{const old=historicalOwner(filename);baselinePathMap[filename]=old;const source=gitRead(filename).toString().replace(/((?:from\s*|import\s*\(|import\s*)['"])(\.[^'"]+)(['"])/g,(whole,prefix,specifier,suffix)=>{const absolute=path.posix.normalize(path.posix.join(path.posix.dirname(old),specifier));const resolved=[absolute,absolute+'.ts',absolute+'.tsx',absolute+'.js',absolute+'/index.ts',absolute+'/index.tsx'].find(candidate=>historical.has(candidate));if(!resolved)throw Error('Unresolved pinned relative import '+old+' '+specifier);let relative=path.posix.relative(path.posix.dirname(filename),relocate(resolved));if(!relative.startsWith('.'))relative='./'+relative;return prefix+relative+suffix;});return[path.resolve(root,filename),source];}));
const originalLogo=execFileSync('git',['show',historicalRef+':public/logo.png'],{maxBuffer:8*1024*1024});
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const inputs = () => Object.fromEntries([...owners, 'src/pages/LaunchScreen.tsx', 'src/pages/launchScreen.css', 'src/components/layout/Sidebar.tsx', 'public/logo.png', ...[64, 128, 256, 512].map(size => `public/logo-${size}.png`)].map(filename => [filename, sha(readFileSync(filename))]));
const before = inputs();
// The start screen's style is a file of its own since 21 Dec 2026; before, it stood in the component.
const launchStyle = readFileSync('src/pages/launchScreen.css', 'utf8');
if (!launchStyle.includes('.launch-logo-img')) throw new Error('Launch logo style extraction needs parent review.');
let server;
try {
  for (const mode of ['baseline', 'current']) {
    await build({ configFile: false, envDir: false, publicDir: false, root, cacheDir: path.join(temporary, 'cache'), base: `/${mode}/`, logLevel: 'error',
      plugins: [{ name: 'bounded-ui-reference', enforce: 'pre',
        resolveId(id) { if (id === 'virtual:resilience-ui-visual-launch-style') return '\0launch-style'; },
        load(id) { if (id === '\0launch-style') return `export default ${JSON.stringify(launchStyle)};`; if (mode === 'baseline') return originals.get(id); },
      }, react(), tailwindcss()],
      resolve: { alias: { '@': root }, dedupe: ['react', 'react-dom'] },
      build: { outDir: path.join(temporary, mode), target: 'esnext', rollupOptions: { input: entry } },
    });
  }
  const after = inputs();
  const qualification = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), before, after,
    changedWhileBuilding: Object.keys(before).filter(filename => before[filename] !== after[filename]),
    baselineRef,historicalRef,baselinePathMap,
    baselineScope: 'Pinned baseline research controllers and Research/Feed/Map/global CSS; current shared clients and dependencies in both builds. Baseline original logo versus current assets. Not a historical full-app build.',
  };
  if (results) writeFileSync(path.join(results, 'resilience-ui-visual-build-inputs.json'), JSON.stringify(qualification, null, 2));
  server = createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://fixture.test');
    if (url.pathname === '/health') { response.end('asset-only fixture'); return; }
    if (url.pathname === '/resilience-ui-visual-original-logo.png') { response.setHeader('Content-Type', 'image/png'); response.end(originalLogo); return; }
    if (/^\/logo(?:-(?:64|128|256|512))?\.png$/.test(url.pathname)) {
      response.setHeader('Content-Type', 'image/png'); response.end(readFileSync(path.join(root, 'public', url.pathname.slice(1)))); return;
    }
    const match = url.pathname.match(/^\/(baseline|current)\/(.+)$/);
    if (!match || request.method !== 'GET') { response.writeHead(404); response.end('No application API exists in this sidecar.'); return; }
    const directory = path.join(temporary, match[1]);
    const filename = path.resolve(directory, decodeURIComponent(match[2]));
    if (!filename.startsWith(directory + path.sep)) { response.writeHead(403); response.end(); return; }
    try {
      const body = readFileSync(filename);
      response.setHeader('Content-Type', filename.endsWith('.html') ? 'text/html' : filename.endsWith('.css') ? 'text/css' : filename.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
      response.setHeader('Cache-Control', 'no-store'); response.end(body);
    } catch { response.writeHead(404); response.end(); }
  });
  server.listen(Number(process.argv[2]), '127.0.0.1');
  const stop = () => server.close(() => { rmSync(temporary, { recursive: true, force: true }); process.exit(0); });
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
} catch (error) { rmSync(temporary, { recursive: true, force: true }); throw error; }
