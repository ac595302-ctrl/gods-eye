// Component-only qualification: no full-app optimizer, account or operator data.
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-surface-check-'));
process.once('exit',()=>fs.rmSync(root,{recursive:true,force:true}));
await build({configFile:false,envFile:false,plugins:[react(),tailwindcss()],resolve:{alias:{'@':process.cwd()}},logLevel:'warn',build:{target:'esnext',sourcemap:false,outDir:root,rollupOptions:{input:['tests/e2e/fixtures/background-reader.html','tests/e2e/fixtures/article-reader.html','tests/e2e/fixtures/memory-record.html','tests/e2e/fixtures/unified-library.html','tests/e2e/fixtures/event-chain.html']}}});
const server=createServer((req,res)=>{
  const file=path.resolve(root,'.'+new URL(req.url,'http://fixture').pathname);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream');
  res.end(fs.readFileSync(file));
}).listen(4324,'127.0.0.1');
process.once('SIGTERM',()=>{server.closeAllConnections();server.close(()=>process.exit(0));});
