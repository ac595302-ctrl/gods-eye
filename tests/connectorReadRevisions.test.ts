import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { gmailMailboxKey } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailConnection';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-read-epochs-'));
const previous = { data: process.env.GODS_EYE_DATA_DIR, key: process.env.GODS_EYE_VAULT_KEY };
process.env.GODS_EYE_DATA_DIR = directory;
process.env.GODS_EYE_VAULT_KEY = 'disposable-connector-revision-test-key';
const { ConnectorStore } = await import('../src/features/external-apps/server/connectors/connectorStore');
const database = path.join(directory, 'connectors.sqlite');
const mailbox = { accountId: 'reader@example.test', generation: 'one', scopes: ['https://www.googleapis.com/auth/gmail.readonly', 'profile'] };
let store = new ConnectorStore(database);
const revisions = () => [
  gmailMailboxKey(mailbox, store.gmailReadRevision()),
  store.xAgentReadRevision(),
] as const;
try {
  const instant = Date.parse('2026-12-29T23:59:59.999Z');
  mock.timers.enable({ apis: ['Date'], now: instant });
  store.setGrant('agent:default', 'x', 'x.read');
  store.setGmailReadsEnabled(true);
  store.setXReadsEnabled(true);
  const first = revisions();
  assert.ok(first[0] && first[1]);
  assert.equal(gmailMailboxKey({ ...mailbox, scopes: [...mailbox.scopes].reverse() }, store.gmailReadRevision()), first[0]);
  const gmailKeys = new Set([first[0]]), xKeys = new Set([first[1]]);
  for (const now of [instant, instant, instant - 60_000, instant]) {
    mock.timers.setTime(now);
    store.setGmailReadsEnabled(false);
    store.setXReadsEnabled(false);
    assert.deepEqual(revisions(), [undefined, null]);
    store.setGmailReadsEnabled(true);
    store.setXReadsEnabled(true);
    const [gmail, x] = revisions();
    assert.ok(gmail && x);
    gmailKeys.add(gmail);
    xKeys.add(x);
    store.close();
    store = new ConnectorStore(database);
    assert.deepEqual(revisions(), [gmail, x], 'restart must retain the exact current read grants');
  }
  assert.deepEqual([gmailKeys.size, xKeys.size], [5, 5], 'no retired key may return after the same or earlier wall time');
  const [gmail, x] = revisions();
  store.setCapabilityEnabled('gmail', 'gmail.labels', false);
  assert.equal(revisions()[0], undefined);
  store.setCapabilityEnabled('gmail', 'gmail.labels', true);
  assert.notEqual(revisions()[0], gmail);
  assert.equal(revisions()[1], x, 'a Gmail change does not disturb X');
} finally {
  mock.timers.reset();
  store.close();
  if (previous.data === undefined) delete process.env.GODS_EYE_DATA_DIR; else process.env.GODS_EYE_DATA_DIR = previous.data;
  if (previous.key === undefined) delete process.env.GODS_EYE_VAULT_KEY; else process.env.GODS_EYE_VAULT_KEY = previous.key;
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log('Gmail/X read grants stay distinct through frozen clocks, rollback and restart.');
