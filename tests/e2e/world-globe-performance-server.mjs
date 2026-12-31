import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(tmpdir(), 'world-globe-compiled-'));
const release = () => rmSync(root, { recursive: true, force: true });
process.once('exit', release);

// The isolated map must use the application's CSS. A utility class without
// compilation or a stylesheet served as octet-stream silently changes layout.
await build({
  configFile: false,
  envFile: false,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve('.'), '@vis.gl/react-google-maps': path.resolve('tests/e2e/fixtures/world-globe-sdk.tsx') } },
  build: {
    outDir: root,
    target: 'esnext',
    rollupOptions: { input: process.env.WORLD_MAP_PAINTS === '1' ? ['tests/e2e/fixtures/world-map-painted.html']
      : ['tests/e2e/fixtures/world-globe-performance.html', 'tests/e2e/fixtures/world-satellite-workflow.html'] },
  },
  logLevel: 'warn',
});
const types = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404);
    return res.end();
  }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
});
server.listen(4329, '127.0.0.1');
const stop = () => { server.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
