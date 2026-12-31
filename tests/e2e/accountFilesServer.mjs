import http from 'node:http';
import { FakeAccounts } from '../fixtures/fakeAccounts.mjs';

/** The test server with invented accounts (22 Dec 2026): what the app asks of Google Drive and OneDrive is answered in this
 * process, everything else as ever. A second port lets the test do what a person does in the browser and what other
 * people do to the files. No account and no network. */
const HOSTS = /^(?:oauth2|www)\.googleapis\.com$|^login\.microsoftonline\.com$|^graph\.microsoft\.com$|^upload\.example\.test$/;
const world = new FakeAccounts(), real = globalThis.fetch;
globalThis.fetch = (input, init) => { const url = String(input instanceof Request ? input.url : input); return URL.canParse(url) && HOSTS.test(new URL(url).hostname) ? world.fetch(url, init) : real(input, init); };
const DO = {
  browse: ({ url, ...how }) => ({ back: world.browse(url, how) }),
  addGoogle: ({ id, bytes, ...file }) => { world.addGoogle(id, { ...file, bytes: Buffer.from(bytes, 'base64') }); return {}; },
  addOneDrive: ({ id, bytes, ...file }) => { world.addOneDrive(id, { ...file, ...(bytes ? { bytes: Buffer.from(bytes, 'base64') } : {}) }); return {}; },
  change: ({ in: where, id, bytes, by }) => { world.change(world[where].get(id), Buffer.from(bytes, 'base64'), by); return {}; },
  read: ({ in: where, id }) => ({ bytes: world[where].get(id).bytes.toString('base64') }),
  end: ({ account }) => { Object.assign(world.tokens[account], { access: 'ended', dead: true }); return {}; },
  allow: ({ account }) => { world.tokens[account].dead = false; return {}; },
};
http.createServer(async (request, response) => {
  let body = ''; for await (const part of request) body += part;
  try { response.end(JSON.stringify(DO[request.url.slice(1)](JSON.parse(body || '{}')))); } catch (error) { response.statusCode = 500; response.end(String(error)); }
}).listen(Number(process.env.ACCOUNTS_PORT), '127.0.0.1').unref();
await import('../../scripts/startPlaywrightServer.mjs');
