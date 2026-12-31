// Production-only synthetic fixture server: no Express, accounts, SQLite or APIs.
import { build } from 'vite';
import { createServer } from 'node:http';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { mkdtempSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';

const temporary = mkdtempSync(path.join(tmpdir(), 'neural-production-fixture-'));
const workspaceOnly = process.env.NEURAL_FIXTURE_WORKSPACE === '1';
const base = {
  configFile: false, envFile: false, resolve:{alias:{'@':process.cwd()}}, plugins: [react(), tailwindcss()], logLevel: 'warn',
  build: { ...(process.env.NM_DEV_PROFILE==='1'?{minify:false}:{}), manifest: true, target: 'esnext', rollupOptions: { input: ['tests/e2e/fixtures/neural-audit.html','tests/e2e/fixtures/neural-renderer.html','tests/e2e/fixtures/window-snap.html',...(process.env.NM_LOAD_FIXTURE_PAGE==='neural-app-styles.html'?['tests/e2e/fixtures/neural-app-styles.html']:[])] } },
};
function closure(directory, entry) {
  const manifest = JSON.parse(readFileSync(path.join(directory, '.vite/manifest.json'), 'utf8'));
  const files = new Set();
  function walk(key) {
    const chunk = manifest[key];
    if (!chunk || files.has(chunk.file)) return;
    files.add(chunk.file);
    for (const imported of chunk.imports || []) walk(imported);
  }
  walk(entry);
  const buffers = [...files].map((file) => readFileSync(path.join(directory, file)));
  return { files: [...files], raw: buffers.reduce((n, b) => n + b.length, 0), gzip: buffers.reduce((n, b) => n + gzipSync(b).length, 0) };
}
try {
  const baseline = path.join(temporary, 'baseline'), current = path.join(temporary, 'current');
  const original = relative => {
    const present = execFileSync('git', ['cat-file','-e','HEAD:'+relative], {stdio:'ignore'});
    return execFileSync('git',['show','HEAD:'+relative],{encoding:'utf8'});
  };
  const beforeMove = relative => {
    try { return original(relative); }
    catch {
      const ledger=JSON.parse(readFileSync('tests/ledgers/feature-owner-migration.json','utf8'));
      const moved=ledger.files.find(item=>item.to===relative); if(!moved)throw Error('No qualified baseline for '+relative);
      return original(moved.from);
    }
  };
  const oldWrapper = beforeMove('src/features/neural-map/ui/NeuralGraphCanvas.tsx');
  const oldViewport = beforeMove('src/features/neural-map/ui/neuralRendererLifecycle.ts');
  const oldForce = beforeMove('src/features/neural-map/ui/NeuralForceCanvas.tsx');
  await build({ ...base, plugins: [{ name: 'neural-baseline-wrapper', enforce: 'pre',
    load(id) { if (id.endsWith('/src/features/neural-map/ui/NeuralGraphCanvas.tsx')) return oldWrapper;
      if(id.endsWith('/src/features/neural-map/ui/neuralRendererLifecycle.ts'))return oldViewport;
      if(id.endsWith('/src/features/neural-map/ui/NeuralForceCanvas.tsx'))return oldForce; } }, ...base.plugins],base:'/baseline/',
    build: { ...base.build, outDir: baseline } });
  await build({ ...base, build: { ...base.build, outDir: current } });
  const html = workspaceOnly ? 'tests/e2e/fixtures/neural-audit.html' : 'tests/e2e/fixtures/neural-renderer.html';
  const before = closure(baseline, html), after = closure(current, html);
  const overview = closure(current, 'src/features/neural-map/ui/NeuralOverviewCanvas.tsx');
  const force = closure(current, 'src/features/neural-map/ui/NeuralForceCanvas.tsx');
  console.log('Fresh synthetic compiled JS closures (raw/gzip bytes; not app cold timings):', JSON.stringify({ before, after, overview, force }));
  const server=createServer((req,res)=>{
    const pathname=new URL(req.url||'/', 'http://fixture.local').pathname;
    const before=pathname.startsWith('/baseline/'),root=before?baseline:current;
    const file=path.resolve(root,'.'+decodeURIComponent(before?pathname.slice('/baseline'.length):pathname));
    if(!file.startsWith(root+path.sep)||!existsSync(file)||!statSync(file).isFile()){res.statusCode=404;res.end();return;}
    const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'};
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(readFileSync(file));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(Number(process.argv[2]),'127.0.0.1',resolve);});
  const stop = async () => { server.closeAllConnections();await new Promise((resolve) => server.close(resolve)); rmSync(temporary, { recursive: true, force: true }); process.exit(0); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
} catch (error) {
  rmSync(temporary, { recursive: true, force: true });
  throw error;
}
