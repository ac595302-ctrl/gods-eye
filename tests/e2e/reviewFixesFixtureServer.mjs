// Compiled component fixtures only. No account, SQLite, model or external requests.
import {buildFixturePages} from './helpers/buildFixturePages.mjs';
import {mkdtempSync,readFileSync,existsSync,statSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';import {createServer} from 'node:http';
const out=mkdtempSync(path.join(tmpdir(),'gods-eye-review-ui-'));
// The build is about 75 MB. It goes when the server stops in any way (3 Dec 2026: 21 copies, 1.6 GB, were left behind when
// the runner stopped the server before its close finished).
process.on('exit',()=>{try{rmSync(out,{recursive:true,force:true});}catch{}});
for(const signal of ['SIGINT','SIGHUP'])process.on(signal,()=>process.exit(0));
buildFixturePages(out,['tests/e2e/fixtures/unified-library.html','tests/e2e/fixtures/news-workflow.html','tests/e2e/fixtures/research-add.html','tests/e2e/fixtures/professional-workflow.html','tests/e2e/fixtures/investigation-widgets.html','tests/e2e/fixtures/article-reader.html','tests/e2e/fixtures/feed-research.html','tests/e2e/fixtures/neural-node-preview.html','tests/e2e/fixtures/neural-renderer.html','tests/e2e/fixtures/professional-workflows.html']);
const server=createServer((req,res)=>{const file=path.resolve(out,'.'+new URL(req.url,'http://fixture').pathname);if(!file.startsWith(out+path.sep)||!existsSync(file)||!statSync(file).isFile()){res.statusCode=404;res.end();return;}res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream');res.end(readFileSync(file));}).listen(4323,'127.0.0.1');
process.on('SIGTERM',()=>{server.closeAllConnections();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),2000).unref();});
