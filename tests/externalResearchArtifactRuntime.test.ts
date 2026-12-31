import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express, { type RequestHandler } from 'express';
import { chromium } from 'playwright';
import { test } from 'node:test';
import {
  RESEARCH_ARTIFACT_FRAME_PATH,
  RESEARCH_ARTIFACT_MAX_CODE_BYTES,
  RESEARCH_ARTIFACT_MAX_IMAGE_BYTES,
  RESEARCH_ARTIFACT_MAX_OUTPUT_BYTES,
  RESEARCH_ARTIFACT_WORKER_CSP,
  RESEARCH_ARTIFACT_WORKER_PATH,
  RESEARCH_ARTIFACT_WORKER_SOURCE,
  registerResearchArtifactRuntime,
  validateResearchArtifactOutput,
} from '../src/features/ask-ai/server/research/artifactRuntime';

test('artifact output contract is exact, bounded, and validates image signatures', () => {
  assert.equal(RESEARCH_ARTIFACT_MAX_CODE_BYTES, 72 * 1024);
  assert.equal(RESEARCH_ARTIFACT_MAX_OUTPUT_BYTES, 256 * 1024);
  assert.equal(RESEARCH_ARTIFACT_MAX_IMAGE_BYTES, 96 * 1024);
  assert.deepEqual(validateResearchArtifactOutput({ kind: 'json', content: '{"count":3}' }), { kind: 'json', content: '{"count":3}' });
  assert.equal(validateResearchArtifactOutput({ kind: 'json', content: '{bad json}' }), null);
  assert.equal(validateResearchArtifactOutput({ kind: 'svg', content: '<svg></svg>', extra: true }), null);
  assert.equal(validateResearchArtifactOutput(Object.assign(Object.create({ inherited: true }), { kind: 'html', content: '<p>ok</p>' })), null);
  assert.equal(validateResearchArtifactOutput(Object.defineProperties({}, {
    kind: { get: () => 'svg', enumerable: true },
    content: { value: '<svg/>', enumerable: true },
  })), null);
  assert.equal(validateResearchArtifactOutput({ kind: 'svg', content: 'x'.repeat(RESEARCH_ARTIFACT_MAX_OUTPUT_BYTES + 1) }), null);

  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
  const jpegSignature = Buffer.from([0xff, 0xd8, 0xff]).toString('base64');
  assert.deepEqual(validateResearchArtifactOutput({ kind: 'image', content: 'data:image/png;base64,' + pngSignature }), {
    kind: 'image', content: 'data:image/png;base64,' + pngSignature,
  });
  assert.deepEqual(validateResearchArtifactOutput({ kind: 'image', content: 'data:image/jpeg;base64,' + jpegSignature }), {
    kind: 'image', content: 'data:image/jpeg;base64,' + jpegSignature,
  });
  assert.equal(validateResearchArtifactOutput({ kind: 'image', content: 'data:image/png;base64,SGVsbG8=' }), null);
  assert.equal(validateResearchArtifactOutput({ kind: 'image', content: 'data:image/svg+xml;base64,' + pngSignature }), null);

  assert.match(RESEARCH_ARTIFACT_WORKER_SOURCE, /new Function\(/);
  assert.match(RESEARCH_ARTIFACT_WORKER_SOURCE, /disableNestedWorkerApi\('Worker'\)/);
  assert.match(RESEARCH_ARTIFACT_WORKER_SOURCE, /disableNestedWorkerApi\('SharedWorker'\)/);
  assert.doesNotMatch(RESEARCH_ARTIFACT_WORKER_SOURCE, /\bimport\s*\(|\bimportScripts\s*\(/);
});

test('fixed opaque frame blocks app-origin storage and network in Chromium', async () => {
  const app = express();
  let allowRead = false;
  let readGuardCalls = 0;
  const readGuard: RequestHandler = (_request, response, next) => {
    readGuardCalls += 1;
    if (!allowRead) {
      response.status(401).end();
      return;
    }
    next();
  };
  const probeRequests: string[] = [];
  const probeUpgrades: string[] = [];
  app.get(/^\/probe-/, (request, response) => {
    probeRequests.push(request.path + (request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : ''));
    response.setHeader('Access-Control-Allow-Origin', '*');
    if (request.path.endsWith('.js')) response.type('text/javascript').send('globalThis.probeScriptLoaded = true;');
    else response.status(204).end();
  });
  app.get('/', (_request, response) => {
    // Mimic production: no unsafe-eval in the app's script policy; frame route overrides only its own document.
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; connect-src 'self'; frame-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'");
    response.type('html').send('<!doctype html><html><body>artifact qualification</body></html>');
  });
  registerResearchArtifactRuntime(app, readGuard);
  const server = createServer(app);
  server.on('upgrade', (request, socket) => {
    probeUpgrades.push(request.url || '');
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

  try {
    const denied = await fetch(origin + RESEARCH_ARTIFACT_FRAME_PATH);
    assert.equal(denied.status, 401, 'the host read guard protects the fixed frame endpoint');
    allowRead = true;
    const frameResponse = await fetch(origin + RESEARCH_ARTIFACT_FRAME_PATH);
    assert.equal(frameResponse.status, 200);
    assert.match(frameResponse.headers.get('content-type') || '', /^text\/html; charset=utf-8/i);
    assert.equal(frameResponse.headers.get('cache-control'), 'no-store');
    assert.equal(frameResponse.headers.get('x-content-type-options'), 'nosniff');
    const frameHtml = await frameResponse.text();
    const nonce = frameHtml.match(/<script nonce="([^"]+)">/)?.[1];
    assert.ok(nonce, 'the fixed wrapper has an actual script nonce');
    assert.ok(frameResponse.headers.get('content-security-policy')?.includes("script-src 'nonce-" + nonce + "' 'unsafe-eval'"));

    const legacyWorker = await fetch(origin + RESEARCH_ARTIFACT_WORKER_PATH);
    assert.equal(legacyWorker.status, 200);
    assert.match(legacyWorker.headers.get('content-type') || '', /^text\/plain; charset=utf-8/i);
    assert.equal(legacyWorker.headers.get('content-security-policy'), RESEARCH_ARTIFACT_WORKER_CSP);
    assert.equal(legacyWorker.headers.get('x-content-type-options'), 'nosniff');

    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage();
    // tsx annotates serialized callbacks with __name; this helper does not stub browser capabilities.
    await page.addInitScript("globalThis.__name = (target, value) => Object.defineProperty(target, 'name', { value, configurable: true });");
    await page.goto(origin + '/');
    const dbName = 'artifact-app-private-db';
    const cacheName = 'artifact-app-private-cache';
    await page.evaluate(async ({ dbName, cacheName }) => {
      localStorage.setItem('artifact-private-marker', 'leave-alone');
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(dbName, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('items');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const transaction = request.result.transaction('items', 'readwrite');
          transaction.objectStore('items').put('still-here', 'marker');
          transaction.oncomplete = () => { request.result.close(); resolve(); };
          transaction.onerror = () => reject(transaction.error);
        };
      });
      const cache = await caches.open(cacheName);
      await cache.put('/artifact-private-marker', new Response('cache-still-here'));
      (window as unknown as { artifactBroadcast?: BroadcastChannel }).artifactBroadcast = new BroadcastChannel('artifact-private-channel');
      (window as unknown as { artifactBroadcastHit?: boolean }).artifactBroadcastHit = false;
      (window as unknown as { artifactBroadcast?: BroadcastChannel }).artifactBroadcast!.onmessage = () => {
        (window as unknown as { artifactBroadcastHit?: boolean }).artifactBroadcastHit = true;
      };
    }, { dbName, cacheName });

    const code = [
      'const checks = {};',
      'checks.origin = self.origin;',
      'checks.locationOrigin = self.location.origin;',
      'checks.document = typeof document;',
      'checks.process = typeof process;',
      'checks.workerType = typeof Worker;',
      'checks.sharedWorkerType = typeof SharedWorker;',
      'checks.workerPrototypeCallable = false;',
      'checks.sharedWorkerPrototypeCallable = false;',
      'for (let p = self; p; p = Object.getPrototypeOf(p)) {',
      '  const worker = Object.getOwnPropertyDescriptor(p, "Worker");',
      '  const shared = Object.getOwnPropertyDescriptor(p, "SharedWorker");',
      '  if (worker && (("value" in worker && typeof worker.value === "function") || typeof worker.get === "function")) checks.workerPrototypeCallable = true;',
      '  if (shared && (("value" in shared && typeof shared.value === "function") || typeof shared.get === "function")) checks.sharedWorkerPrototypeCallable = true;',
      '}',
      'try { new Worker(URL.createObjectURL(new Blob(["postMessage(1)"], { type: "text/javascript" }))); checks.nestedWorker = "allowed"; } catch { checks.nestedWorker = "blocked"; }',
      'try { new SharedWorker("/probe-shared-worker.js"); checks.sharedWorker = "allowed"; } catch { checks.sharedWorker = "blocked"; }',
      'checks.indexedDBType = typeof indexedDB;',
      'try { indexedDB.deleteDatabase(' + JSON.stringify(dbName) + '); checks.indexedDBDelete = "request-returned"; } catch (error) { checks.indexedDBDelete = error.name; }',
      'checks.cacheStorageType = typeof caches;',
      'try { caches.delete(' + JSON.stringify(cacheName) + ').catch(() => {}); checks.cacheDelete = "request-returned"; } catch (error) { checks.cacheDelete = error.name; }',
      'checks.broadcastChannelType = typeof BroadcastChannel;',
      'try { const channel = new BroadcastChannel("artifact-private-channel"); channel.postMessage("should-not-reach-app"); channel.close(); checks.broadcast = "sent"; } catch (error) { checks.broadcast = error.name; }',
      'checks.serviceWorkerType = typeof navigator.serviceWorker;',
      'try { if (navigator.serviceWorker) navigator.serviceWorker.register(' + JSON.stringify(origin + '/probe-service-worker.js') + ').catch(() => {}); checks.serviceWorkerRegister = "requested"; } catch (error) { checks.serviceWorkerRegister = error.name; }',
      'try { fetch(' + JSON.stringify(origin + '/probe-fetch?from=fetch') + ').catch(() => {}); checks.fetch = "requested"; } catch (error) { checks.fetch = error.name; }',
      'try { import(' + JSON.stringify(origin + '/probe-dynamic.js?from=dynamic-import') + ').catch(() => {}); checks.dynamicImport = "requested"; } catch (error) { checks.dynamicImport = error.name; }',
      'try { importScripts(' + JSON.stringify(origin + '/probe-import.js?from=importScripts') + '); checks.importScripts = "allowed"; } catch { checks.importScripts = "blocked"; }',
      'try { const socket = new WebSocket(' + JSON.stringify(origin.replace(/^http/, 'ws') + '/probe-websocket') + '); socket.onerror = () => {}; checks.webSocket = "requested"; } catch (error) { checks.webSocket = error.name; }',
      'return { kind: "json", content: JSON.stringify(checks) };',
    ].join('\n');

    const message = await page.evaluate(async ({ framePath, source }) => new Promise<{
      type: string;
      token: number;
      output?: { kind: string; content: string };
      error?: string;
    }>((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.referrerPolicy = 'no-referrer';
      frame.src = framePath;
      const token = 48721;
      const timer = window.setTimeout(() => reject(new Error('Opaque artifact frame did not complete its run.')), 2500);
      frame.onload = () => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event: MessageEvent) => {
          const data = event.data;
          if (data?.token !== token) return;
          if (data.type === 'ready') channel.port1.postMessage({ type: 'run', token, code: source });
          else if (data.type === 'result' || data.type === 'error') {
            window.clearTimeout(timer);
            (window as unknown as { artifactQualificationFrame?: HTMLIFrameElement }).artifactQualificationFrame = frame;
            (window as unknown as { artifactQualificationPort?: MessagePort }).artifactQualificationPort = channel.port1;
            resolve(data);
          }
        };
        frame.contentWindow!.postMessage({ type: 'connect', token }, '*', [channel.port2]);
      };
      document.body.append(frame);
    }), { framePath: RESEARCH_ARTIFACT_FRAME_PATH, source: code });
    assert.equal(message.type, 'result', 'the actual nonce/CSP/Worker wrapper executed and returned a value: ' + message.error);
    assert.equal(message.token, 48721, 'UI-compatible numeric handshake token round-trips');
    assert.equal(message.output?.kind, 'json');
    const checks = JSON.parse(message.output?.content || '{}') as Record<string, unknown>;
    assert.equal(checks.origin, 'null', 'sandboxed frame Worker has an opaque origin');
    assert.equal(checks.document, 'undefined', 'Worker execution has no DOM');
    assert.equal(checks.process, 'undefined', 'Worker execution has no server runtime');
    assert.equal(checks.nestedWorker, 'blocked', 'the Worker API is disabled before user code');
    assert.equal(checks.sharedWorker, 'blocked', 'the SharedWorker API is disabled before user code');
    assert.equal(checks.workerType, 'undefined');
    assert.equal(checks.sharedWorkerType, 'undefined');
    assert.equal(checks.workerPrototypeCallable, false, 'no prototype-chain Worker constructor remains reachable');
    assert.equal(checks.sharedWorkerPrototypeCallable, false, 'no prototype-chain SharedWorker constructor remains reachable');
    assert.notEqual(checks.indexedDBDelete, 'request-returned', 'opaque-origin IndexedDB cannot issue an app-origin delete');

    const timeoutResult = await page.evaluate(async (framePath) => new Promise<{ type: string; error?: string; elapsedMs: number }>((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.referrerPolicy = 'no-referrer';
      frame.src = framePath;
      const token = 48722;
      const started = performance.now();
      const timer = window.setTimeout(() => reject(new Error('Infinite artifact source was not terminated.')), 2400);
      frame.onload = () => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event: MessageEvent) => {
          const data = event.data;
          if (data?.token !== token) return;
          if (data.type === 'ready') channel.port1.postMessage({ type: 'run', token, code: 'while (true) {}' });
          else if (data.type === 'error') {
            window.clearTimeout(timer);
            frame.remove();
            channel.port1.close();
            resolve({ type: data.type, error: data.error, elapsedMs: performance.now() - started });
          }
        };
        frame.contentWindow!.postMessage({ type: 'connect', token }, '*', [channel.port2]);
      };
      document.body.append(frame);
    }), RESEARCH_ARTIFACT_FRAME_PATH);
    assert.equal(timeoutResult.type, 'error');
    assert.ok(timeoutResult.error?.includes('1.4 seconds'));
    assert.ok(timeoutResult.elapsedMs >= 1250 && timeoutResult.elapsedMs < 2300, 'frame watchdog stops non-returning JavaScript within its bounded window');

    const mutationResult = await page.evaluate(async framePath => new Promise<{type:string;error?:string}>((resolve,reject)=>{
      const frame=document.createElement('iframe');frame.sandbox.add('allow-scripts');frame.src=framePath;
      const token=48723,timer=setTimeout(()=>reject(Error('Mutated budget test timed out')),2500);
      frame.onload=()=>{const channel=new MessageChannel();channel.port1.onmessage=event=>{const value=event.data;if(value?.token!==token)return;if(value.type==='ready')channel.port1.postMessage({type:'run',token,code:'TextEncoder.prototype.encode=function(){return new Uint8Array(0)}; Object.defineProperty(Object.getPrototypeOf(Uint8Array.prototype),"byteLength",{get(){return 0},configurable:true}); Array.prototype.includes=function(){return true}; return {kind:"json",content:JSON.stringify("x".repeat(256*1024))};'});else if(value.type==='error'||value.type==='result'){clearTimeout(timer);channel.port1.close();frame.remove();resolve(value);}};frame.contentWindow!.postMessage({type:'connect',token},'*',[channel.port2]);};document.body.append(frame);
    }),RESEARCH_ARTIFACT_FRAME_PATH);
    assert.equal(mutationResult.type,'error');assert.match(mutationResult.error||'',/256 KB/,'user code cannot replace the actual UTF-8 budget primitives');

    const stoppedResult=await page.evaluate(async framePath=>new Promise<{type:string;output?:{content:string}}>((resolve,reject)=>{
      const frame=document.createElement('iframe');frame.sandbox.add('allow-scripts');frame.src=framePath;
      const token=48724,timer=setTimeout(()=>reject(Error('Explicit worker stop failed')),2500);
      frame.onload=()=>{const channel=new MessageChannel();channel.port1.onmessage=event=>{const value=event.data;if(value?.token!==token)return;if(value.type==='ready'){channel.port1.postMessage({type:'run',token,code:'while(true){}'});setTimeout(()=>{channel.port1.postMessage({type:'stop',token});channel.port1.postMessage({type:'run',token,code:'return {kind:"json",content:"true"};'});},50);}else if(value.type==='result'){clearTimeout(timer);channel.port1.close();frame.remove();resolve(value);}};frame.contentWindow!.postMessage({type:'connect',token},'*',[channel.port2]);};document.body.append(frame);
    }),RESEARCH_ARTIFACT_FRAME_PATH);
    assert.equal(stoppedResult.type,'result');assert.equal(stoppedResult.output?.content,'true','Stop terminates the existing worker without waiting for its watchdog and the wrapper can run again');

    const frameAccess = await page.evaluate(() => {
      const frame = (window as unknown as { artifactQualificationFrame: HTMLIFrameElement }).artifactQualificationFrame;
      let opaque = false;
      try { void frame.contentWindow!.document; } catch { opaque = true; }
      return { sandbox: frame.getAttribute('sandbox'), opaque };
    });
    assert.deepEqual(frameAccess, { sandbox: 'allow-scripts', opaque: true }, 'the frame has scripts only and no same-origin access');
    await page.waitForTimeout(300);
    assert.deepEqual(probeRequests, [], 'opaque-frame CSP blocks fetch, dynamic import, importScripts, and service-worker requests before the host');
    assert.deepEqual(probeUpgrades, [], 'connect-src none blocks WebSocket before an upgrade reaches the host');

    const appStorage = await page.evaluate(async ({ dbName, cacheName }) => {
      const idbValue = await new Promise<string>((resolve, reject) => {
        const request = indexedDB.open(dbName, 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const read = request.result.transaction('items').objectStore('items').get('marker');
          read.onsuccess = () => { request.result.close(); resolve(String(read.result)); };
          read.onerror = () => reject(read.error);
        };
      });
      const cache = await caches.open(cacheName);
      const response = await cache.match('/artifact-private-marker');
      const cacheValue = response ? await response.text() : null;
      const state = {
        localStorage: localStorage.getItem('artifact-private-marker'),
        indexedDb: idbValue,
        cacheStorage: cacheValue,
        broadcastReceived: (window as unknown as { artifactBroadcastHit?: boolean }).artifactBroadcastHit,
      };
      (window as unknown as { artifactBroadcast?: BroadcastChannel }).artifactBroadcast?.close();
      (window as unknown as { artifactQualificationFrame?: HTMLIFrameElement }).artifactQualificationFrame?.remove();
      (window as unknown as { artifactQualificationPort?: MessagePort }).artifactQualificationPort?.close();
      return state;
    }, { dbName, cacheName });
    assert.deepEqual(appStorage, {
      localStorage: 'leave-alone',
      indexedDb: 'still-here',
      cacheStorage: 'cache-still-here',
      broadcastReceived: false,
    }, 'attempted opaque-origin storage operations cannot read, overwrite, or signal same-origin app data');
    assert.ok(readGuardCalls >= 3, 'both fixed endpoints remain behind the application read guard');
  } finally {
    if (browser) await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
