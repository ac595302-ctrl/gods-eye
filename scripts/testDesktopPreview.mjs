import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron } from "playwright";
import { expect } from "@playwright/test";
import {jsPDF} from 'jspdf';
import JSZip from 'jszip';
import { qualificationEnvironment, qualificationArgs, verifyDesktop } from './packagedQualification.mjs';
import { installPackagedFeedFixture, checkPackagedFeedReader } from './packagedFeedFixture.mjs';

// Explicit developer smoke test: never imports the operator's credentials/data.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "desktop", "package.json"));
const profile = await fs.mkdtemp(
  path.join(os.tmpdir(), "gods-eye-desktop-smoke-"),
);
let desktop;
const screenshots = await fs.mkdtemp(
  path.join(os.tmpdir(), "gods-eye-desktop-shots-"),
);
const pageErrors = [];
const env = qualificationEnvironment(profile, '3468');
const packagedExecutable = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
// Development Electron uses desktop/backend, not dist. Refuse a stale native
// smoke rather than silently testing a previous source build for minutes.
if(!packagedExecutable){
  for(const file of ['server.cjs','dist/index.html']){
    const compiled=file==='server.cjs'?path.join(root,'dist/server.cjs'):path.join(root,file);
    const prepared=path.join(root,'desktop/backend',file);
    assert.equal((await fs.readFile(prepared)).equals(await fs.readFile(compiled)),true,'Native resources are stale. Prepare desktop:build from the reviewed source before desktop:test.');
  }
}
// Standalone Playwright has no test-runner deadline. Bound native operations
// like evaluate(), capture and quit separately from actions and navigation.
let phase, deadline;
function checkpoint(name, ms = 90_000) {
  clearTimeout(deadline);
  phase = name;
  console.log('[desktop smoke] ' + name);
  deadline = setTimeout(() => {
    console.error('[desktop smoke] Timed out after ' + ms + ' ms during ' + name);
    const child = desktop?.process();
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') {
        spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { timeout: 10_000, stdio: 'inherit' });
      }
      child.kill('SIGKILL');
    }
    process.exit(1);
  }, ms);
}
const launch = async () => {
  checkpoint('launch Electron');
  const app = await _electron.launch({
    executablePath: packagedExecutable || require("electron"),
    args: [...qualificationArgs(), ...(packagedExecutable ? [] : [path.join(root, "desktop")])],
    env,
    timeout: 45000,
  });
  app.context().setDefaultTimeout(25_000);
  app.context().setDefaultNavigationTimeout(35_000);
  return app;
};
async function capture(_window, name) {
  checkpoint('native capture ' + name);
  // Capture the visible native surface: browser screenshot clipping can use
  // unzoomed CSS dimensions and add blank margins at non-100% page zoom.
  const png = await desktop.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    for (let attempt = 0; ; attempt++) {
      try {
        const image = await contents.capturePage();
        if (image.isEmpty()) throw Error('Empty native capture');
        return image.toPNG().toString('base64');
      } catch (error) {
        if (attempt >= 2 || !String(error).includes('UnknownVizError')) throw error;
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    }
  });
  await fs.writeFile(
    path.join(screenshots, name + ".png"),
    Buffer.from(png, "base64"),
  );
}
async function assertDefaultZoom() {
  const factor = await desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getZoomFactor(),
  );
  assert(
    Math.abs(factor - 0.9) < 0.000001,
    `Expected 90% native zoom, got ${factor}`,
  );
}
async function assertStopped() {
  await expect
    .poll(async () => {
      try {
        await fetch("http://127.0.0.1:3468/api/health", {
          signal: AbortSignal.timeout(500),
        });
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
}
try {
  desktop = await launch();
  checkpoint('first window and identity');
  const window = await desktop.firstWindow({ timeout: 35000 });
  window.on("pageerror", (error) => pageErrors.push(error.message));
  await window.waitForLoadState("domcontentloaded");
  await expect(window.getByText('Preview', { exact: true }).first()).toBeVisible();
  if (packagedExecutable) console.log(JSON.stringify(await verifyDesktop(desktop, window, profile, 'http://127.0.0.1:3468')));
  checkpoint('health and application policy');
  const health = await window.evaluate(async () => {
    const response = await fetch("/api/health");
    return { status: response.status, body: await response.json() };
  });
  assert.equal(health.status, 200);
  assert.equal(health.body.environment, "production");
  assert.equal(health.body.status, "ok");
  // DevTools evaluation can exempt eval from CSP, including synchronous inline
  // insertion. Fetch a same-origin test script as the page normally would.
  await window.route('**/native-policy-fixture.js', route => route.fulfill({
    contentType: 'application/javascript', body: `(async () => {
      let javascriptEvalBlocked = false;
      try { window.eval('1 + 1'); } catch { javascriptEvalBlocked = true; }
      try {
        const module = await WebAssembly.compile(new Uint8Array([0,97,115,109,1,0,0,0]));
        window.__nativeExecutionPolicy = { javascriptEvalBlocked, wasmCompiled: module instanceof WebAssembly.Module };
      } catch { window.__nativeExecutionPolicy = { javascriptEvalBlocked, wasmCompiled: false }; }
    })();`,
  }));
  await window.evaluate(() => {
    const script = document.createElement('script');
    script.src = '/native-policy-fixture.js';
    document.head.append(script);
  });
  await expect.poll(() => window.evaluate(() => Boolean(window.__nativeExecutionPolicy))).toBe(true);
  const executionPolicy = await window.evaluate(() => window.__nativeExecutionPolicy);
  assert.equal(executionPolicy.javascriptEvalBlocked, true, 'Maps WASM support must not enable JavaScript eval');
  assert.equal(executionPolicy.wasmCompiled, true, 'trusted Maps renderer can compile its WASM');
  checkpoint('reader media policy');
  const mediaPolicy = await window.evaluate(async () => {
    const response = await fetch('/api/news/reader-media?url=http%3A%2F%2F127.0.0.1%3A1%2Fprivate.png');
    return response.status;
  });
  assert.equal(mediaPolicy, 502, 'Reader media policy must reject private destinations, not its own authenticated window.');
  if (process.env.GODS_EYE_DESKTOP_TEST_PUBLIC_MEDIA === '1') {
    const decoded = await window.evaluate(async () => {
      const image = document.createElement('img');
      const loaded = new Promise((resolve,reject) => { image.onload=()=>resolve(image.naturalWidth);image.onerror=()=>reject(new Error('Public media recovery did not decode')); });
      image.src='/api/news/reader-media?'+new URLSearchParams({url:'https://a.espncdn.com/i/mlb/infographics/greyline.png',source:'https://www.espn.com/'});
      document.body.append(image);
      try { return await loaded; } finally { image.remove(); }
    });
    assert(decoded > 0); console.log('Actual publisher media passed the native image/authentication recovery path.');
  }
  checkpoint('graph API');
  const graph = await window.evaluate(async () => {
    const response = await fetch("/api/world-memory/graph-v2?limit=10");
    return { status: response.status, body: await response.json() };
  });
  assert.equal(graph.status, 200, JSON.stringify(graph.body));
  checkpoint('keyword recall');
  const recall = await window.evaluate(async () => {
    // The 384-d recall route is retired (F-002); canonical search owns retrieval.
    const response = await fetch('/api/world-memory/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'desktop-local-recall-fixture', limit: 8, mode: 'keyword' }),
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(recall.status, 200, JSON.stringify(recall.body));
  assert(Array.isArray(recall.body.hits));
  assert.equal(recall.body.lanes?.keyword, 'used', 'canonical keyword search answered the desktop read');
  checkpoint('catalog API');
  const catalog = await window.evaluate(async () => {
    const response = await fetch('/api/world-memory/objects?query=desktop-catalog-fixture&limit=1&includeTotal=0&includeRelations=1&relationLimit=120');
    return { status: response.status, body: await response.json() };
  });
  assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
  assert(Array.isArray(catalog.body.objects));
  assert(Number.isSafeInteger(catalog.body.graphRevision));
  checkpoint('lookup by ID');
  const byIds = await window.evaluate(async () => {
    const response = await fetch('/api/world-memory/objects/by-ids?ids=desktop-catalog-fixture-missing');
    return { status: response.status, body: await response.json() };
  });
  assert.equal(byIds.status, 200, JSON.stringify(byIds.body));
  assert.deepEqual(byIds.body.objects, []);
  assert(Number.isSafeInteger(byIds.body.graphRevision));
  checkpoint('reader worker');
  const parsed = await desktop.evaluate(async ({ app }) => {
    const path = process.getBuiltinModule('node:path');
    const { Worker } = process.getBuiltinModule('node:worker_threads');
    const resources = app.isPackaged
      ? path.join(process.resourcesPath, "backend")
      : path.join(app.getAppPath(), "backend");
    const modules = app.isPackaged
      ? path.join(process.resourcesPath, "app.asar.unpacked/node_modules")
      : path.join(app.getAppPath(), "node_modules");
    const worker = new Worker(path.join(resources, "readerParse.worker.cjs"), {
      env: { ...process.env, GODS_EYE_NODE_MODULES_DIR: modules },
      execArgv: ["--require", path.join(resources, "workerBoot.cjs")],
    });
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error("Packaged reader worker timed out.")),
          10000,
        );
        worker.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        worker.once("message", (message) => {
          clearTimeout(timer);
          if (message.error) reject(Error(message.error));
          else
            resolve({
              title: message.result?.title,
              text: message.result?.textContent,
              hasImage: message.result?.content?.includes(
                "https://example.test/hero.jpg",
              ),
            });
        });
        worker.postMessage({
          url: "https://example.test/article",
          html:
            '<html><head><title>Packaged reader fixture</title></head><body><article><h1>Packaged reader fixture</h1><img data-src="https://example.test/hero.jpg"><p>' +
            "Packaged extraction preserves this source paragraph and its accompanying image. ".repeat(
              20,
            ) +
            "</p></article></body></html>",
        });
      });
    } finally {
      await worker.terminate();
    }
  });
  assert.equal(parsed.title, "Packaged reader fixture");
  assert(parsed.text.includes("Packaged extraction preserves"));
  assert.equal(parsed.hasImage, true);
  // The worker-only check cannot catch a bundle endpoint's missing internal
  // capability. A private publisher URL is denied before any external fetch;
  // the rejection must come from URL policy, not from its own desktop guard.
  checkpoint('reader bundle and API policy');
  const bundleAccess = await window.evaluate(async () => {
    const response = await fetch('/api/news/reader-bundle', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:1/desktop-fixture' }) });
    const body = await response.json(); return { status: response.status, error: String(body.error || '') };
  });
  assert.notEqual(bundleAccess.status, 401, 'Internal reader request must carry the desktop capability.');
  assert(!bundleAccess.error.includes('Desktop API session required'));
  assert.equal((await fetch("http://127.0.0.1:3468/api/health")).status, 401);
  const policy = await desktop.evaluate(({ BrowserWindow, app }) => {
    const preferences =
      BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return {
      profile: app.getPath("userData"),
      sandbox: preferences.sandbox,
      contextIsolation: preferences.contextIsolation,
      nodeIntegration: preferences.nodeIntegration,
    };
  });
  assert.equal(policy.profile, profile);
  assert.equal(policy.sandbox, true);
  assert.equal(policy.contextIsolation, true);
  assert.equal(policy.nodeIntegration, false);
  await assertDefaultZoom();
  await window.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.name = "desktop-api-boundary";
    frame.src = "/logo-64.png";
    document.body.append(frame);
  });
  await expect
    .poll(() => Boolean(window.frame({ name: "desktop-api-boundary" })))
    .toBe(true);
  const frame = window.frame({ name: "desktop-api-boundary" });
  await frame.waitForLoadState("domcontentloaded");
  assert.equal(
    await frame.evaluate(async () => (await fetch("/api/health")).status),
    401,
    "Subframes do not inherit the private API capability.",
  );
  await window.evaluate(() =>
    document.querySelector('iframe[name="desktop-api-boundary"]').remove(),
  );
  // Real packaged boundary: sandbox bootstraps must work WITHOUT inheriting
  // this window's API header. This caught a production-only timeout missed by
  // the unprivileged dev server and by the plain subframe denial test above.
  checkpoint('artifact sandbox');
  const sandboxResult=await window.evaluate(async()=>{
    const frame=document.createElement('iframe');frame.sandbox.add('allow-scripts');frame.hidden=true;
    const result=new Promise((resolve,reject)=>{
      // Distinguish cold subframe navigation on a VM from the actual
      // handshake and computation. The runtime's own watchdog still applies.
      let timer=setTimeout(()=>reject(Error('Packaged sandbox frame navigation timed out')),10000);
      frame.onload=()=>{
        clearTimeout(timer);
        let stage='waiting for ready';
        timer=setTimeout(()=>reject(Error('Packaged sandbox timed out ' + stage)),10000);
        const channel=new MessageChannel();
        channel.port1.onmessage=message=>{
          const value=message.data;if(value?.token!==71)return;
          if(value.type==='ready'){
            stage='waiting for the calculation';
            clearTimeout(timer);
            timer=setTimeout(()=>reject(Error('Packaged sandbox timed out ' + stage)),10000);
            channel.port1.postMessage({type:'run',token:71,code:'return {kind:"json",content:JSON.stringify({sum:2+3,nestedWorkers:typeof Worker,origin:self.origin})};'});
          }
          else if(value.type==='result'){clearTimeout(timer);channel.port1.close();resolve(JSON.parse(value.output.content));}
          else if(value.type==='error'){clearTimeout(timer);channel.port1.close();reject(Error(value.error));}
        };
        frame.contentWindow.postMessage({type:'connect',token:71},'*',[channel.port2]);
      };
    });frame.src='/research-runtime/artifact-frame.html';document.body.append(frame);
    try{return await result;}finally{frame.remove();}
  });
  assert.equal(sandboxResult.sum,5);assert.equal(sandboxResult.nestedWorkers,'undefined');assert.equal(sandboxResult.origin,'null');
  checkpoint('scene sandbox');
  const sceneResult=await window.evaluate(async()=>{
    const frame=document.createElement('iframe');frame.sandbox.add('allow-scripts');frame.hidden=true;
    const result=new Promise((resolve,reject)=>{
      let timer=setTimeout(()=>reject(Error('Packaged scene frame navigation timed out')),10000);
      frame.onload=()=>{
        clearTimeout(timer);
        timer=setTimeout(()=>reject(Error('Packaged scene bridge timed out')),10000);
        const channel=new MessageChannel();channel.port1.onmessage=message=>{const value=message.data;if(value?.token!==72)return;
          if(value.type==='ready')channel.port1.postMessage({type:'render',token:72,html:'<button data-scene-event="select" data-scene-value="node:qualified">Qualified scene</button>',media:{}});
          // This deliberate hidden frame verifies the real bootstrap/private-API
          // boundary, not compositor hit testing. Visible surfaces wait for the
          // separate, paint-qualified rendered acknowledgment.
          else if(value.type==='dom-committed'){clearTimeout(timer);channel.port1.close();resolve(true);}
        };
        frame.contentWindow.postMessage({type:'connect',token:72},'*',[channel.port2]);
      };
    });frame.src='/research-runtime/scene-frame.html';document.body.append(frame);try{return await result;}finally{frame.remove();}
  });
  assert.equal(sceneResult,true,'The real packaged renderer commits scene DOM without private API access.');
  checkpoint('feed fixture admission');
  const feedFixture = await installPackagedFeedFixture(window);
  // Exercise the compiled intake worker and canonical admission in this freshly
  // created smoke profile. No operator source or native model is involved.
  checkpoint('open Analytics');
  await window.goto("http://127.0.0.1:3468/dashboard/analytics");
  await expect(window.getByRole('heading',{name:'Drop files here',exact:true})).toBeVisible();
  await capture(window,'analytics-empty');
  // A previous workbook can still be ready while the next upload is queued.
  // Require readiness in the header of the file we just selected.
  const waitForPreparedSource = async (name) => {
    const header = window.locator('.analytics-source-title').filter({
      has: window.getByRole('heading', {name, exact:true}),
    });
    // Saving and selecting a file precedes the worker's own 30 second limit.
    // Allow for the status poll after extraction without extending that limit.
    checkpoint('selected source header ' + name, 25_000);
    await expect(header).toBeVisible({timeout:15000});
    const readyMs = process.platform === 'win32' ? 90_000 : 35_000;
    // The phase watchdog must leave time for Playwright to report the actual source status.
    checkpoint('source preparation ' + name, readyMs + 10_000);
    await expect(header).toContainText('Ready to prepare', {timeout:readyMs});
    checkpoint('prepared preview ' + name);
  };
  checkpoint('PDF generation and upload');
  const sourcePdf=new jsPDF();
  for(let number=1;number<=2;number++){
    if(number>1)sourcePdf.addPage();sourcePdf.setFontSize(24);sourcePdf.text('Shipping risk brief',20,25);sourcePdf.setFontSize(11);sourcePdf.text('Synthetic packaged qualification source | no operator data',20,37);
    sourcePdf.addImage((await fs.readFile(path.join(root,'public/assets/world-map/natural-earth-relief.jpg'))).toString('base64'),'JPEG',20,50,170,70);
    sourcePdf.setFontSize(13);sourcePdf.text('Suez Canal traffic remains exposed to disruption.',20,140);sourcePdf.setFontSize(10);sourcePdf.text('Reference map | bundled Natural Earth relief',20,126);sourcePdf.text('Original PDF rendering and exact page text qualification.',20,156);sourcePdf.text('Page '+number,20,280);
  }
  await window.locator('input[type=file]').setInputFiles({name:'packaged-synthetic-brief.pdf',mimeType:'application/pdf',buffer:Buffer.from(sourcePdf.output('arraybuffer'))});
  await waitForPreparedSource('packaged-synthetic-brief.pdf');
  await expect(window.locator('canvas[aria-label="Original PDF page 1"]')).toHaveAttribute('data-rendered','true');
  checkpoint('PDF preview page 2');
  await window.getByRole('button',{name:'Next PDF page',exact:true}).click();
  await expect(window.locator('canvas[aria-label="Original PDF page 2"]')).toHaveAttribute('data-rendered','true');
  await capture(window,'analytics-original-pdf-synthetic');
  checkpoint('PDF text and image import');
  await window.getByRole('button',{name:'Extracted text',exact:true}).click();
  await expect(window.getByRole('checkbox',{name:'Select Page 2 for Codex',exact:true})).toBeVisible();
  await window.locator('input[type=file]').setInputFiles({name:'packaged-synthetic-image.jpg',mimeType:'image/jpeg',buffer:await fs.readFile(path.join(root,'public/assets/world-map/natural-earth-relief.jpg'))});
  await expect(window.getByRole('img',{name:'Original image: packaged-synthetic-image.jpg',exact:true})).toBeVisible();
  await capture(window,'analytics-image-synthetic');
  checkpoint('Office document import');
  const word=new JSZip();word.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');word.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');word.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Packaged synthetic Office document.</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>');
  await window.locator('input[type=file]').setInputFiles({name:'packaged-synthetic-document.docx',mimeType:'application/octet-stream',buffer:await word.generateAsync({type:'nodebuffer'})});
  await expect(window.frameLocator('iframe[title="Page preview"]').getByText('Packaged synthetic Office document.')).toBeVisible({timeout:30000});
  await capture(window,'analytics-original-word-synthetic');
  checkpoint('Office text and font handling');
  await window.getByRole('button',{name:'Extracted text',exact:true}).click();
  await expect(window.locator('.analytics-text-units pre')).toContainText('Packaged synthetic Office document.');
  // A real malicious font must stay CSS text after the compiled renderer's
  // serialization boundary; sandbox/CSP alone do not prevent clicked navigation.
  const fontAttack='a</style><a id="font-breakout-link" href="https://exfil.example/click">Injected action</a><meta http-equiv="refresh" content="0;url=https://exfil.example/refresh"><img src="https://exfil.example/image"><style>';
  const fontXml=fontAttack.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  word.file('word/_rels/document.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  word.file('word/styles.xml',`<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="${fontXml}"/></w:rPr></w:style></w:styles>`);
  await window.locator('input[type=file]').setInputFiles({name:'packaged-font-boundary.docx',mimeType:'application/octet-stream',buffer:await word.generateAsync({type:'nodebuffer'})});
  const safeWord=window.frameLocator('iframe[title="Page preview"]');await expect(safeWord.getByText('Packaged synthetic Office document.')).toBeVisible({timeout:30000});await expect(safeWord.locator('#font-breakout-link,[href],meta[http-equiv="refresh"],img[src^="https:"]')).toHaveCount(0);
  // Use the installed worker/API/renderer, not a mocked workbook response.
  checkpoint('workbook import');
  const workbook=new JSZip();
  workbook.file('xl/workbook.xml','<workbook xmlns:r="r"><sheets><sheet name="Ledger" r:id="s1"/><sheet name="Mixed" r:id="s2"/></sheets></workbook>');
  workbook.file('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="s1" Target="worksheets/sheet1.xml"/><Relationship Id="s2" Target="worksheets/sheet2.xml"/></Relationships>');
  workbook.file('xl/styles.xml','<styleSheet><numFmts><numFmt numFmtId="164" formatCode="#,##0.00 [$€-407]"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/><xf numFmtId="165"/></cellXfs></styleSheet>');
  workbook.file('xl/worksheets/sheet1.xml','<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Synthetic quarterly ledger</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Region</t></is></c><c r="B2" t="inlineStr"><is><t>Amount</t></is></c><c r="C2" t="inlineStr"><is><t>Date</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>North</t></is></c><c r="B3" s="1"><v>1200.5</v></c><c r="C3" s="2"><v>59</v></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>South</t></is></c><c r="B4" s="1"><v>799.5</v></c><c r="C4" s="2"><v>60</v></c></row><row r="5"><c r="A5" t="inlineStr"><is><t>North</t></is></c><c r="B5" s="1"><v>1000</v></c><c r="C5" s="2"><v>61</v></c></row><row r="6"><c r="A6" t="inlineStr"><is><t>Total</t></is></c><c r="B6" s="1"><f>SUM(B3:B5)</f><v>3000</v></c></row></sheetData></worksheet>');
  workbook.file('xl/worksheets/sheet2.xml','<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Mixed</t></is></c></row><row r="2"><c r="A2" s="1"><v>5</v></c></row><row r="3"><c r="A3" s="3"><v>7</v></c></row></sheetData></worksheet>');
  await window.locator('input[type=file]').setInputFiles({name:'packaged-synthetic-ledger.xlsx',mimeType:'application/octet-stream',buffer:await workbook.generateAsync({type:'nodebuffer'})});
  const sheetGrid=window.frameLocator('iframe[title="Page preview"]');
  await expect(sheetGrid.getByRole('cell',{name:'€ 1200.5',exact:true})).toBeVisible({timeout:30000});
  await expect(sheetGrid.getByRole('cell',{name:'1900-02-28',exact:true})).toBeVisible();
  await expect(sheetGrid.getByRole('cell',{name:'60 (Excel 1900-02-29; not a calendar date)',exact:true})).toBeVisible();
  await waitForPreparedSource('packaged-synthetic-ledger.xlsx');
  await capture(window,'analytics-workbook-original-synthetic');
  checkpoint('workbook calculations');
  await window.getByRole('button',{name:'Prepare',exact:true}).click();await window.getByText('Sheet calculations',{exact:true}).click();
  await expect(window.getByRole('region',{name:'Sheet table preview'})).toContainText('Synthetic quarterly ledger');
  await window.getByRole('spinbutton',{name:'Header row',exact:true}).fill('2');
  await expect(window.getByRole('combobox',{name:'Calculation field'})).toContainText('Amount');
  await window.getByRole('spinbutton',{name:'Last table row',exact:true}).fill('5');
  await expect(window.locator('.analytics-sheet-summary')).toContainText('3 records in rows 3–5');
  await window.getByRole('combobox',{name:'Calculation field'}).selectOption('1');
  await window.getByRole('combobox',{name:'Calculation grouping'}).selectOption('0');
  await window.getByRole('button',{name:'Run calculation',exact:true}).click();
  const workbookReceipt=window.locator('.analytics-calculation-receipt').first();
  await expect(workbookReceipt.getByText('sum(Amount) = € 3000',{exact:true})).toBeVisible();
  await expect(workbookReceipt).toContainText('Ledger!B3:B5 · header row 2');
  await expect(workbookReceipt.getByRole('row',{name:'North € 2200.5 2',exact:true})).toBeVisible();
  await workbookReceipt.getByRole('button',{name:'Run again',exact:true}).click();
  await expect(workbookReceipt).toContainText('1 check');
  // Electron downloads are owned by its native session. Direct only this
  // disposable session's save destination, and verify the completed disk bytes.
  checkpoint('native workbook download');
  const receiptPath=path.join(profile,'source-calculation.json');
  await desktop.evaluate(({BrowserWindow},destination)=>{
    globalThis.__workbookDownload={state:'waiting'};
    BrowserWindow.getAllWindows()[0].webContents.session.once('will-download',(_event,item)=>{
      item.setSavePath(destination);item.once('done',(_event,state)=>{globalThis.__workbookDownload={state,path:item.getSavePath()};});
    });
  },receiptPath);
  await workbookReceipt.getByRole('button',{name:'Download',exact:true}).click();
  await expect.poll(()=>desktop.evaluate(()=>globalThis.__workbookDownload.state)).toBe('completed');
  const exported=JSON.parse(await fs.readFile(receiptPath,'utf8'));assert.equal(exported.result.value,3000);assert.equal(exported.verificationCount,1);assert.equal(exported.result.cells.sheet,'Ledger');
  await workbookReceipt.locator('strong').first().scrollIntoViewIfNeeded();
  await capture(window,'analytics-workbook-receipt-synthetic');
  checkpoint('mixed currency validation');
  await window.getByRole('combobox',{name:'Calculation sheet'}).selectOption('Mixed');
  await expect(window.locator('.analytics-sheet-summary')).toContainText('2 records in rows 2–3');
  await window.getByRole('button',{name:'Run calculation',exact:true}).click();
  await expect(window.locator('.analytics-source-calculations').getByRole('alert')).toContainText('Values mix units: currency € (e.g. A2); currency $ (e.g. A3)');
  checkpoint('evidence watch');
  const watchWiring=await window.evaluate(async()=>{
    const request=async(path,body,method='POST')=>{const response=await fetch(path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const value=await response.json();if(!response.ok)throw Error(value.error||'Packaged evidence-watch wiring failed');return value;};
    const base='/api/connectors/research/conversations',project=await request(base+'/projects',{name:'Packaged watch fixture',workspace:'intel-search'}),chat=await request(base,{projectId:project.id,title:'Packaged source watch'}),pin=crypto.randomUUID();
    await request(base+'/'+chat.id+'/investigation',{version:'intel-investigation/v1',revision:0,annotations:[{id:pin,kind:'note',text:'Synthetic captured source',evidence:[],context:{kind:'memory',title:'Synthetic captured source',objectId:'wmobj_packaged_watch_fixture',textRevision:'a'.repeat(64)}}]});
    const url='/api/investigations/'+chat.id+'/evidence-watch',created=await request(url,{annotationIds:[pin],intervalMinutes:15,durationDays:1}),stopped=await request(url+'/stop',{});await request(url,undefined,'DELETE');return{created:created.watch.status,stopped:stopped.watch.status};
  });assert.deepEqual(watchWiring,{created:'active',stopped:'paused'});
  checkpoint('original retention');
  const retainedBytes=await window.evaluate(async()=>{const bytes=new Uint8Array(2*1024*1024);bytes.fill(71);bytes.set(new TextEncoder().encode('RIFF'),0);bytes.set(new TextEncoder().encode('WAVE'),8);const response=await fetch('/api/workspace/originals?name=packaged-isolated.wav&mimeType=audio/wav',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:bytes});const {original}=await response.json();if(!response.ok)throw Error('Original retention failed');const content=await fetch('/api/workspace/originals/'+original.id+'/content');return{size:(await content.arrayBuffer()).byteLength,expected:original.bytes};});assert.equal(retainedBytes.size,2*1024*1024);assert.equal(retainedBytes.expected,retainedBytes.size);
  checkpoint('CSV identity review');
  await window.locator('input[type=file]').setInputFiles({name:'packaged-synthetic-source.csv',mimeType:'text/csv',buffer:Buffer.from('Organization,Context\nPackaged Fixture Harbor,Isolated smoke only')});
  await waitForPreparedSource('packaged-synthetic-source.csv');
  await window.getByRole('button',{name:'Prepare',exact:true}).click();
  await window.getByRole('button',{name:'Preview proposed identities'}).click();
  await expect(window.getByRole('heading',{name:'Packaged Fixture Harbor',exact:true})).toBeVisible();
  await window.getByRole('button',{name:'Accept as new',exact:true}).click();
  await window.getByRole('button',{name:'Review Memory impact',exact:true}).click();
  await window.getByRole('button',{name:'Add accepted records to Memory'}).click();
  await expect(window.getByRole('heading',{name:'1 record added'})).toBeVisible();
  await capture(window,'analytics-source-review-synthetic');
  checkpoint('Analytics source library');
  await window.getByRole('button',{name:'Sources',exact:true}).click();
  // On shorter displays the title can be visible while the corresponding
  // preview is below the fold. Exercise the same target the observer watches.
  for (const [file, description] of [
    ['packaged-synthetic-brief.pdf', 'First page of the PDF'],
    ['packaged-synthetic-image.jpg', 'Picture: packaged-synthetic-image.jpg'],
  ]) {
    checkpoint('Analytics cover ' + file);
    const cover = window.getByLabel('Original source preview of ' + file, {exact: true});
    await cover.scrollIntoViewIfNeeded();
    await expect(cover).toBeInViewport();
    const image = cover.getByRole('img', {name: description, exact: true});
    await expect(image).toBeVisible({timeout: 15000});
    await expect.poll(() => image.evaluate(node => node.complete && node.naturalWidth > 0)).toBe(true);
  }
  await capture(window,'analytics-library-synthetic');
  checkpoint('dashboard and Settings');
  await window.getByRole('button',{name:'Open packaged-synthetic-source.csv',exact:true}).click();
  await window.goto("http://127.0.0.1:3468/dashboard");
  await window.getByTestId("sidebar-settings").click();
  const settingsDialog=window.locator(".settings-workspace");
  await settingsDialog.waitFor({timeout:10000}).catch(async error=>{
    await capture(window,'settings-open-failure-synthetic');
    console.error('Isolated Settings opening failed:',JSON.stringify({errors:pageErrors,body:(await window.locator('body').innerText()).slice(-5000)}));
    throw error;
  });
  await expect(settingsDialog.getByRole('heading',{name:'Article summaries',exact:true})).toBeVisible();
  await expect(settingsDialog.getByRole('combobox',{name:'Article summary provider'})).toHaveValue('codex');
  await settingsDialog.getByRole("tab", { name: "API providers", exact: true }).click();
  await window.locator("#settings-ai-provider").waitFor();
  assert.deepEqual(
    await window.locator("#settings-ai-provider option").allTextContents(),
    ["Google Gemini", "Provider selection required", "Groq", "OpenRouter"],
  );
  await window.screenshot({
    path: path.join(os.tmpdir(), "gods-eye-desktop-settings.png"),
  });
  await capture(window, "settings");
  checkpoint('notification controls');
  await settingsDialog.getByRole('tab',{name:'Notifications',exact:true}).click();
  await expect(settingsDialog.getByRole('switch',{name:'Do not disturb'})).toBeVisible();
  await expect(settingsDialog.getByRole('combobox',{name:'Card and sound style',exact:true})).toBeVisible();
  await settingsDialog.getByRole("button", { name: "Done", exact:true }).click();

  // Exercise actual Electron navigation hooks. OS opening/dialogs are stubbed
  // only here so tests never launch a browser or navigate the user's accounts.
  checkpoint('external navigation');
  await desktop.evaluate(({ dialog, shell }) => {
    globalThis.__desktopLinkChecks = { response: 0, prompts: [], opened: [] };
    dialog.showMessageBox = async (_owner, options) => {
      globalThis.__desktopLinkChecks.prompts.push(options.detail);
      return {
        response: globalThis.__desktopLinkChecks.response,
        checkboxChecked: false,
      };
    };
    shell.openExternal = async (url) => {
      globalThis.__desktopLinkChecks.opened.push(url);
    };
  });
  await window.evaluate(() =>
    window.open("https://example.org/desktop-source", "_blank"),
  );
  await expect
    .poll(() =>
      desktop.evaluate(() => globalThis.__desktopLinkChecks.prompts.length),
    )
    .toBe(1);
  assert.deepEqual(
    await desktop.evaluate(() => globalThis.__desktopLinkChecks.opened),
    [],
  );
  await desktop.evaluate(() => {
    globalThis.__desktopLinkChecks.response = 1;
  });
  await window.evaluate(() =>
    window.open("https://example.org/desktop-source", "_blank"),
  );
  await expect
    .poll(() => desktop.evaluate(() => globalThis.__desktopLinkChecks.opened))
    .toEqual(["https://example.org/desktop-source"]);
  await window.evaluate(() => window.open("file:///etc/passwd", "_blank"));
  assert.equal(
    await desktop.evaluate(() => globalThis.__desktopLinkChecks.prompts.length),
    2,
  );
  assert.equal(
    (await desktop.windows()).length,
    1,
    "No privileged external Electron window is created.",
  );
  assert.equal(window.url(), "http://127.0.0.1:3468/dashboard");

  checkpoint('note editing');
  await window.goto("http://127.0.0.1:3468/dashboard/notepad");
  await window.getByPlaceholder("Note title").fill("Desktop verification note");
  const noteBody = window.getByPlaceholder(/Write here, or paste|Paste notes, app context/);
  await noteBody.fill(
    "Synthetic test evidence. No operator data or credentials imported.",
  );
  await expect
    .poll(() =>
      window.evaluate(() =>
        JSON.parse(
          localStorage.getItem("gods-eye-notepad-store") || "{}",
        ).state?.notes?.some(
          (note) =>
            note.title === "Desktop verification note" &&
            note.body.startsWith("Synthetic test evidence"),
        ),
      ),
    )
    .toBe(true);
  await capture(window, "notepad");
  checkpoint('note reload');
  await window.reload();
  await assertDefaultZoom();
  await expect(window.getByPlaceholder("Note title")).toHaveValue(
    "Desktop verification note",
  );
  await expect(window.getByPlaceholder(/Write here, or paste|Paste notes, app context/)).toHaveValue(
    "Synthetic test evidence. No operator data or credentials imported.",
  );

  for (const [route, ready] of [
    ["global-feed", "[data-global-feed-surface]"],
    ["flash-wire", ".external-apps"],
    ["intel-search", ".intel-workspace-layout"],
  ]) {
    checkpoint('open ' + route);
    await window.goto(`http://127.0.0.1:3468/dashboard/${route}`);
    await window.locator(ready).first().waitFor({ timeout: 15000 });
    if (route === "global-feed") {
      // A new start opens Global Feed on For You (owner, 6 Dec 2026). Live Feed is one click away with its own cards.
      const sections = window.getByRole("navigation", { name: "Global Feed sections" });
      await expect(sections.getByRole("button", { name: "For You", exact: true })).toHaveAttribute("aria-current", "page", { timeout: 15000 });
      await sections.getByRole("button", { name: "Live Feed", exact: true }).click();
      await expect(
        window.getByText("Collecting the latest reporting…", { exact: true }),
      ).toBeHidden({ timeout: 45000 });
      // Around local midnight the retained sample may belong to yesterday.
      // Exercise the real date-window recovery; still require actual cards.
      const widen=window.getByRole('button',{name:'Show last 2 days',exact:true});
      if(await widen.isVisible())await widen.click();
      await expect(window.locator(".global-article-card").first()).toBeVisible({
        timeout: 15000,
      });
      checkpoint('canonical Reader handoff');
      await checkPackagedFeedReader(window, feedFixture, () => capture(window, "global-feed-reader-synthetic"));
      console.log("Global Feed and Reader verified with a synthetic, canonical source revision and offline publisher transport.");
    }
    await expect(
      window.getByText(/crashed in this window|feature crashed/i),
    ).toHaveCount(0);
    await capture(window, route === "global-feed" ? "global-feed-synthetic" : route);
    await assertDefaultZoom();
  }
  checkpoint('Neural Map');
  await window.goto("http://127.0.0.1:3468/dashboard/neural-map");
  await window
    .getByRole("button", { name: "View", exact: true })
    .waitFor({ timeout: 15000 });
  await capture(window, "neural-map");
  assert.deepEqual(
    pageErrors,
    [],
    "No unhandled renderer errors across exercised routes.",
  );

  checkpoint('first shutdown', 20_000);
  await desktop.close();
  desktop = undefined;
  await assertStopped();
  desktop = await launch();
  checkpoint('relaunch and persisted note');
  const restarted = await desktop.firstWindow({ timeout: 35_000 });
  await restarted.waitForLoadState("domcontentloaded");
  await restarted.getByRole("button", { name: /INITIATE|NEW SESSION/ }).waitFor();
  await restarted.goto("http://127.0.0.1:3468/dashboard/notepad");
  await assertDefaultZoom();
  await expect(restarted.getByPlaceholder("Note title")).toHaveValue(
    "Desktop verification note",
  );
  await expect(
    restarted.getByPlaceholder(/Write here, or paste|Paste notes, app context/),
  ).toHaveValue(
    "Synthetic test evidence. No operator data or credentials imported.",
  );
  checkpoint('persisted Analytics admission');
  await restarted.goto("http://127.0.0.1:3468/dashboard/analytics");
  await expect(restarted.getByRole('heading',{name:'1 record added'})).toBeVisible();
  checkpoint('publisher filter and alert composer');
  await restarted.goto('http://127.0.0.1:3468/dashboard/alerts');
  const alerts = restarted.locator('.alerts-host');
  await alerts.getByRole('button', { name: /^Rules/ }).first().click();
  const editor = alerts.getByRole('region', { name: 'New rule' });
  await editor.getByText('More choices', { exact: true }).click();
  const publisher = editor.getByLabel('Only these news publishers');
  await expect(publisher).toHaveAttribute('placeholder', 'Any publisher');
  assert.ok(await publisher.evaluate(input => {
    const style = getComputedStyle(input);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = style.font;
    return ctx.measureText(input.placeholder).width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  }), 'The full publisher placeholder must fit');
  await expect(alerts.getByRole('button', {name: 'Draft rule', exact: true})).toBeDisabled();
  await capture(restarted, 'alerts-rules');

  checkpoint('new session and feed switch');
  const home = 'http://127.0.0.1:3468/';
  await restarted.goto(home);
  await restarted.getByRole('button', {name: /INITIATE/}).click();
  const sessionName = restarted.getByLabel('Session name', {exact: true});
  await sessionName.fill('Desktop smoke session');
  await sessionName.press('Enter');
  await restarted.waitForURL('**/dashboard');
  const openSessionSettings = async () => {
    await restarted.getByRole('button', {name: /SESSIONS/}).click();
    await restarted.getByRole('button', {name: 'Settings for Desktop smoke session', exact: true}).click();
  };
  await restarted.goto(home);
  await openSessionSettings();
  const feed = restarted.getByRole('switch', {name: 'Stream Global Feed into Memory'});
  await expect(feed).toBeChecked();
  await expect(feed).toHaveCSS('width', '40px');
  await expect(feed).toHaveCSS('background-image', 'none');
  await feed.click();
  await expect(feed).not.toBeChecked();
  await restarted.reload();
  await openSessionSettings();
  await expect(feed).not.toBeChecked();
  await capture(restarted, 'session-settings');
  await restarted.getByRole('button', {name: 'Use default settings'}).click();
  await expect(feed).toBeChecked();
  await restarted.getByRole('dialog', {name: 'Sessions'}).getByRole('button', {name: 'Back', exact: true}).click();
  console.log('Installed Alerts publisher field, composer and session switch persistence passed.');
  checkpoint('final shutdown', 20_000);
  await desktop.close();
  desktop = undefined;
  await assertStopped();
  console.log(
    "Electron startup, 90% native zoom across reload/routes/relaunch, graph/catalog/recall reads, compiled Analytics extraction/admission/restart, private API/subframes, navigation, external-link cancel/approval, note persistence and shutdown passed.",
  );
  console.log("Screenshots: " + screenshots);
} catch (error) {
  // A native prompt can block shutdown. Print the original failure first.
  console.error('[desktop smoke] Failed during ' + phase, error);
  if (pageErrors.length) console.error('[desktop smoke] Renderer errors', pageErrors.slice(0, 4));
  process.exitCode = 1;
} finally {
  checkpoint('cleanup', 30_000);
  try {
    await desktop?.close();
    await assertStopped();
    // Windows may briefly hold Chromium files after the backend stops.
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } finally { clearTimeout(deadline); }
}
