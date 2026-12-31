import type { Express, RequestHandler } from 'express';
import { randomBytes } from 'node:crypto';
import { RESEARCH_PROGRAM_FRAME_URL } from '../../../../shared/researchRuntimePaths';
import { PROGRAM_LIMITS } from '../../../../shared/researchProgram';
import { researchArtifactFrameCsp } from './artifactRuntime';

/** The worker of one program. Its words go out while it runs, so a search that reaches its time limit keeps what it found:
 * the first lines at once, then six times a second.
 * The frame's policy allows no request of any kind; nested workers are shut as well. */
export const RESEARCH_PROGRAM_WORKER_SOURCE = String.raw`'use strict';
(() => {
  for (const name of ['Worker', 'SharedWorker']) for (let target = self; target; target = Object.getPrototypeOf(target)) {
    const own = Object.getOwnPropertyDescriptor(target, name);
    if (own && own.configurable) Object.defineProperty(target, name, { value: undefined, configurable: false, writable: false });
  }
  const now = performance.now.bind(performance), Async = (async () => {}).constructor;
  const plain = (key, value) => typeof value === 'bigint' ? value.toString() : value instanceof Map || value instanceof Set ? [...value] : ArrayBuffer.isView(value) ? [...value] : value;
  const words = value => typeof value === 'string' ? value : value === undefined ? 'undefined' : typeof value === 'object' && value !== null ? JSON.stringify(value, plain) : String(value);
  const cell = value => value === '' ? null : /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : value;
  self.addEventListener('message', event => {
    const port = event.ports[0], post = port.postMessage.bind(port), input = event.data, most = ${PROGRAM_LIMITS.outputChars};
    let waiting = '', size = 0, lines = 0, over = false, last = now();
    const flush = () => { if (waiting) post({ type: 'print', text: waiting }); waiting = ''; last = now(); };
    const print = (...values) => {
      const line = values.map(words).join(' ') + '\n';
      if (size + line.length > most) { if (!over) { over = true; waiting += '(more output than ' + most + ' characters: the rest is not shown)\n'; } return; }
      size += line.length; waiting += line; if (++lines <= 200 || now() - last > 150) flush();
    };
    const data = {};
    for (const [id, source] of Object.entries(input.data)) {
      if ('text' in source) { data[id] = source.text; continue; }
      const table = source.rows.split('\n').filter(Boolean).map(line => {
        const cells = line.split(',');
        return Object.fromEntries(source.columns.map((column, index) => [column, cell(cells[index] ?? '')]));
      });
      // Keep existing row loops and array serialization unchanged.
      if (source.market) Object.defineProperty(table, 'market', { value: Object.freeze(source.market) });
      data[id] = table;
    }
    const quiet = { log: print, info: print, warn: print, error: print, table: print, debug: print };
    Promise.resolve().then(() => new Async('data', 'print', 'console', '"use strict";\n' + input.code)(data, print, quiet)).then(
      value => { if (value !== undefined) print(value); flush(); post({ type: 'done' }); },
      error => { flush(); post({ type: 'failed', error: String(error && error.message || error).slice(0, 500) }); });
  }, { once: true });
})();`;

const frameHtml = (nonce: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"></head><body><script nonce="${nonce}">'use strict';
(() => {
  const source = ${JSON.stringify(RESEARCH_PROGRAM_WORKER_SOURCE).replace(/</g, '\\u003c')};
  window.addEventListener('message', event => {
    const message = event.data;
    if (event.source !== parent || event.origin !== location.origin || !message || message.type !== 'program' || typeof message.code !== 'string' || !event.ports[0]) return;
    const port = event.ports[0], url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url, { name: 'research-program' }), channel = new MessageChannel();
    const stop = () => { worker.terminate(); URL.revokeObjectURL(url); };
    channel.port1.onmessage = reply => { port.postMessage(reply.data); if (reply.data.type !== 'print') stop(); };
    worker.onerror = problem => { port.postMessage({ type: 'failed', error: String(problem.message || 'The program could not run.').slice(0, 500) }); stop(); };
    port.onmessage = request => { if (request.data === 'stop') { stop(); port.postMessage({ type: 'stopped' }); } };
    worker.postMessage({ code: message.code, data: message.data }, [channel.port2]);
  }, { once: true });
  parent.postMessage({ type: 'program-frame-ready' }, location.origin);
})();</script></body></html>`;

/** A fixed page with no app data, like the other two frames: Electron gives a subframe no right to call the app. */
export function registerResearchProgramFrame(app: Pick<Express, 'get'>): void {
  const frame: RequestHandler = (_request, response) => {
    const nonce = randomBytes(18).toString('base64url');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', researchArtifactFrameCsp(nonce));
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.status(200).send(frameHtml(nonce));
  };
  app.get(RESEARCH_PROGRAM_FRAME_URL, frame);
}
