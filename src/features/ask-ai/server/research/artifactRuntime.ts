import type { Express, RequestHandler } from 'express';
import { randomBytes } from 'node:crypto';
import { registerResearchSceneRuntime } from './sceneRuntime';
import { registerResearchProgramFrame } from './programFrame';
import { RESEARCH_COMPUTATION_FRAME_URL } from '../../../../shared/researchRuntimePaths';

export const RESEARCH_ARTIFACT_WORKER_PATH = '/api/connectors/research/artifact-worker.js';
export const RESEARCH_ARTIFACT_FRAME_PATH = '/api/connectors/research/artifact-frame.html';
export const RESEARCH_ARTIFACT_MAX_CODE_BYTES = 72 * 1024;
export const RESEARCH_ARTIFACT_MAX_OUTPUT_BYTES = 256 * 1024;
export const RESEARCH_ARTIFACT_MAX_IMAGE_BYTES = 96 * 1024;

export type ResearchArtifactOutput = {
  kind: 'svg' | 'html' | 'json' | 'image';
  content: string;
};

// The frame policy intentionally permits eval only inside the opaque-origin frame.
// The legacy worker endpoint is returned as inert text and cannot execute same-origin.
export const RESEARCH_ARTIFACT_WORKER_CSP = [
  "default-src 'none'",
  "connect-src 'none'",
  "script-src 'none'",
  "worker-src 'none'",
  "frame-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function researchArtifactFrameCsp(nonce: string): string {
  return [
    "default-src 'none'",
    "connect-src 'none'",
    "script-src 'nonce-" + nonce + "' 'unsafe-eval'",
    'worker-src blob:',
    "frame-src 'none'",
    "media-src 'none'",
    "img-src 'none'",
    "font-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "navigate-to 'none'",
    "manifest-src 'none'",
    "style-src 'none'",
  ].join('; ');
}

function buildArtifactFrameHtml(nonce: string): string {
  const workerSource = JSON.stringify(RESEARCH_ARTIFACT_WORKER_SOURCE).replace(/</g, '\\u003c');
  const script = [
    "'use strict';",
    '(() => {',
    '  const workerSource = ' + workerSource + ';',
    '  let parentPort = null;',
    '  let activeWorker = null;',
    '  let activeWorkerUrl = null;',
    '  let workerResponsePort = null;',
    '  let activeToken = null;',
    '  let watchdog = 0;',
    '  let resultSent = false;',
    '  function stopWorker() {',
    '    if (watchdog) window.clearTimeout(watchdog);',
    '    watchdog = 0;',
    '    if (workerResponsePort) { workerResponsePort.onmessage = null; try { workerResponsePort.close(); } catch {} }',
    '    workerResponsePort = null;',
    '    if (activeWorker) { activeWorker.onerror = null; try { activeWorker.terminate(); } catch {} }',
    '    activeWorker = null;',
    '    if (activeWorkerUrl) { try { URL.revokeObjectURL(activeWorkerUrl); } catch {} }',
    '    activeWorkerUrl = null;',
    '  }',
    '  function send(type, extra) {',
    '    if (!parentPort || !activeToken) return;',
    '    try { parentPort.postMessage(Object.assign({ type: type, token: activeToken }, extra || {})); } catch {}',
    '  }',
    '  function plainWithKeys(value, keys) {',
    '    if (!value || typeof value !== "object" || Array.isArray(value)) return false;',
    '    try {',
    '      const prototype = Object.getPrototypeOf(value);',
    '      if (prototype !== Object.prototype && prototype !== null) return false;',
    '      const own = Reflect.ownKeys(value);',
    '      return own.length === keys.length && keys.every((key) => { const descriptor = Object.getOwnPropertyDescriptor(value, key); return own.includes(key) && descriptor && "value" in descriptor; });',
    '    } catch { return false; }',
    '  }',
    '  window.addEventListener("message", (event) => {',
    '    const message = event.data;',
    '    if (event.source !== parent || event.origin !== location.origin || !plainWithKeys(message, ["type", "token"]) || message.type !== "connect" || !Number.isSafeInteger(message.token) || !event.ports || event.ports.length !== 1) return;',
    '    if (parentPort) try { parentPort.close(); } catch {}',
    '    parentPort = event.ports[0];',
    '    activeToken = message.token;',
    '    parentPort.onmessage = (portEvent) => {',
    '      const request = portEvent.data;',
    '      if (plainWithKeys(request, ["type", "token"]) && request.type === "stop" && request.token === activeToken) { resultSent = true; stopWorker(); return; }',
    '      if (!plainWithKeys(request, ["type", "token", "code"]) || request.type !== "run" || request.token !== activeToken || typeof request.code !== "string") return;',
    '      if (activeWorker) return;',
    '      resultSent = false;',
    '      try {',
    '        activeWorkerUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));',
    '        activeWorker = new Worker(activeWorkerUrl, { type: "classic", name: "research-artifact-isolated" });',
    '        const channel = new MessageChannel();',
    '        workerResponsePort = channel.port1;',
    '        workerResponsePort.onmessage = (workerEvent) => {',
    '          if (resultSent) return;',
    '          const response = workerEvent.data;',
    '          if (response && response.type === "result") { resultSent = true; send("result", { output: response.output }); stopWorker(); }',
    '          else if (response && response.type === "error") { resultSent = true; send("error", { error: String(response.error || "Artifact execution failed.").slice(0, 300) }); stopWorker(); }',
    '        };',
    '        activeWorker.onerror = () => { if (!resultSent) { resultSent = true; send("error", { error: "Artifact execution failed in the isolated worker." }); stopWorker(); } };',
    '        watchdog = window.setTimeout(() => {',
    '          if (!resultSent) { resultSent = true; send("error", { error: "Execution exceeded 1.4 seconds and was stopped." }); }',
    '          stopWorker();',
    '        }, 1400);',
    '        activeWorker.postMessage({ type: "run", code: request.code }, [channel.port2]);',
    '      } catch {',
    '        send("error", { error: "The isolated artifact worker could not be started." });',
    '        stopWorker();',
    '      }',
    '    };',
    '    parentPort.start();',
    '    parentPort.postMessage({ type: "ready", token: activeToken });',
    '  });',
    '})();',
  ].join('\n');
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"></head><body><script nonce="'
    + nonce + '">' + script + '</script></body></html>';
}

export const RESEARCH_ARTIFACT_WORKER_SOURCE = String.raw`'use strict';
(() => {
  const MAX_CODE_BYTES = 72 * 1024;
  const MAX_OUTPUT_BYTES = 256 * 1024;
  const MAX_IMAGE_BYTES = 96 * 1024;
  const encoder = new TextEncoder();
  // Untrusted code must not monkey-patch the output byte counter after execution.
  const encode = TextEncoder.prototype.encode.bind(encoder);
  const apply = Reflect.apply;
  const byteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;
  const utf8Bytes = value => apply(byteLength, encode(value), []);
  let consumed = false;

  function disableNestedWorkerApi(name) {
    let target = self;
    while (target) {
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      if (descriptor) {
        if (descriptor.configurable) {
          Object.defineProperty(target, name, { value: undefined, configurable: false, enumerable: descriptor.enumerable, writable: false });
        } else if ('value' in descriptor && descriptor.writable) {
          Object.defineProperty(target, name, { value: undefined, writable: false });
        } else if (!('value' in descriptor) || descriptor.value !== undefined) {
          throw new Error('Nested worker API could not be disabled.');
        }
      }
      target = Object.getPrototypeOf(target);
    }
    const own = Object.getOwnPropertyDescriptor(self, name);
    if (!own || own.value !== undefined || own.writable || own.configurable) {
      Object.defineProperty(self, name, { value: undefined, configurable: false, enumerable: true, writable: false });
    }
  }

  // The bootstrap worker needs blob: in inherited CSP. Lock every constructor
  // path before running user code, so it cannot use that allowance recursively.
  disableNestedWorkerApi('Worker');
  disableNestedWorkerApi('SharedWorker');

  function fail(port, message) {
    if (!port) return;
    try { port.postMessage({ type: 'error', error: String(message || 'Artifact execution failed.').slice(0, 300) }); } catch {}
    try { port.close(); } catch {}
  }

  function hasImageSignature(content) {
    const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(content);
    if (!match) return false;
    const base64 = match[2];
    if (base64.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) return false;
    let binary;
    try { binary = atob(base64); } catch { return false; }
    if (!binary.length || binary.length > MAX_IMAGE_BYTES || btoa(binary) !== base64) return false;
    if (match[1] === 'png') return binary.length >= 8
      && binary.charCodeAt(0) === 0x89 && binary.charCodeAt(1) === 0x50
      && binary.charCodeAt(2) === 0x4e && binary.charCodeAt(3) === 0x47
      && binary.charCodeAt(4) === 0x0d && binary.charCodeAt(5) === 0x0a
      && binary.charCodeAt(6) === 0x1a && binary.charCodeAt(7) === 0x0a;
    return binary.length >= 3 && binary.charCodeAt(0) === 0xff && binary.charCodeAt(1) === 0xd8 && binary.charCodeAt(2) === 0xff;
  }

  function validateOutput(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Return one plain { kind, content } object.');
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error('Artifact output must be a plain object.');
    const keys = Reflect.ownKeys(value);
    if (keys.length !== 2 || !keys.includes('kind') || !keys.includes('content')) throw new Error('Artifact output must contain only kind and content.');
    const kindDescriptor = Object.getOwnPropertyDescriptor(value, 'kind');
    const contentDescriptor = Object.getOwnPropertyDescriptor(value, 'content');
    if (!kindDescriptor || !('value' in kindDescriptor) || !contentDescriptor || !('value' in contentDescriptor)) throw new Error('Artifact output fields must be plain values.');
    const kind = kindDescriptor.value;
    const content = contentDescriptor.value;
    if ((kind !== 'svg' && kind !== 'html' && kind !== 'json' && kind !== 'image') || typeof content !== 'string' || !content.length) throw new Error('Return kind svg, html, json, or image with non-empty string content.');
    if (utf8Bytes(content) > MAX_OUTPUT_BYTES) throw new Error('Artifact output exceeds the 256 KB limit.');
    if (kind === 'json') { try { JSON.parse(content); } catch { throw new Error('JSON artifact content must be valid JSON.'); } }
    if (kind === 'image' && !hasImageSignature(content)) throw new Error('Image output must be a bounded PNG or JPEG data URL with a matching file signature.');
    return { kind, content };
  }

  self.addEventListener('message', (event) => {
    if (consumed) return;
    consumed = true;
    const port = event.ports && event.ports[0];
    try {
      const request = event.data;
      if (!port || request === null || typeof request !== 'object' || Array.isArray(request)
        || Reflect.ownKeys(request).length !== 2 || request.type !== 'run' || typeof request.code !== 'string') throw new Error('Invalid artifact worker request.');
      if (utf8Bytes(request.code) > MAX_CODE_BYTES) throw new Error('JavaScript source exceeds the 72 KB limit.');
      const execute = new Function('"use strict";' + String.fromCharCode(10) + request.code);
      const output = validateOutput(execute());
      port.postMessage({ type: 'result', output });
      port.close();
    } catch (error) {
      fail(port, error instanceof Error ? error.message : 'Artifact execution failed.');
    }
  });
})();`;

function hasImageSignature(content: string): boolean {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(content);
  if (!match) return false;
  const base64 = match[2];
  if (base64.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) return false;
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > RESEARCH_ARTIFACT_MAX_IMAGE_BYTES || bytes.toString('base64') !== base64) return false;
  if (match[1] === 'png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Strict host-side mirror used for contract tests and non-browser callers. */
export function validateResearchArtifactOutput(value: unknown): ResearchArtifactOutput | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== 2 || !keys.includes('kind') || !keys.includes('content')) return null;
    const kindDescriptor = Object.getOwnPropertyDescriptor(value, 'kind');
    const contentDescriptor = Object.getOwnPropertyDescriptor(value, 'content');
    if (!kindDescriptor || !('value' in kindDescriptor) || !contentDescriptor || !('value' in contentDescriptor)) return null;
    const kind = kindDescriptor.value;
    const content = contentDescriptor.value;
    if (!['svg', 'html', 'json', 'image'].includes(kind) || typeof content !== 'string' || !content.length) return null;
    if (Buffer.byteLength(content, 'utf8') > RESEARCH_ARTIFACT_MAX_OUTPUT_BYTES) return null;
    if (kind === 'json') { try { JSON.parse(content); } catch { return null; } }
    if (kind === 'image' && !hasImageSignature(content)) return null;
    return { kind: kind as ResearchArtifactOutput['kind'], content };
  } catch {
    return null;
  }
}

export function registerResearchArtifactRuntime(app: Pick<Express, 'get'>, readguard: RequestHandler): void {
  registerResearchSceneRuntime(app, readguard);
  registerResearchProgramFrame(app);
  const computationFrame: RequestHandler = (_request, response) => {
    const nonce = randomBytes(18).toString('base64url');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', researchArtifactFrameCsp(nonce));
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.status(200).send(buildArtifactFrameHtml(nonce));
  };
  // Electron deliberately withholds API capabilities from subframes. This
  // fixed bootstrap contains no app data and retains the opaque Worker CSP.
  app.get(RESEARCH_COMPUTATION_FRAME_URL, computationFrame);
  app.get(RESEARCH_ARTIFACT_FRAME_PATH, readguard, computationFrame);
  app.get(RESEARCH_ARTIFACT_WORKER_PATH, readguard, (_request, response) => {
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Content-Security-Policy', RESEARCH_ARTIFACT_WORKER_CSP);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.status(200).send(RESEARCH_ARTIFACT_WORKER_SOURCE);
  });
}
