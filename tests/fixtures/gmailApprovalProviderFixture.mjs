// Loaded only by the disposable live-route test child. No network request escapes.
import fs from 'node:fs';

if (process.env.GODS_EYE_GMAIL_APPROVAL_FIXTURE !== '1') throw new Error('Gmail approval fixture is test-only');
const logFile = process.env.GODS_EYE_GMAIL_APPROVAL_LOG;
const readLogFile = process.env.GODS_EYE_GMAIL_APPROVAL_READ_LOG;
if (!logFile) throw new Error('Gmail approval fixture needs an isolated log file');
if (!readLogFile) throw new Error('Gmail approval fixture needs an isolated read log file');

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const method = String(init.method || 'GET').toUpperCase();
  if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?') && method === 'GET') {
    const account = init.headers?.Authorization === 'Bearer fixture-b-access-token' ? 'b' : 'a';
    fs.appendFileSync(readLogFile, `${JSON.stringify({ method, path: '/messages', account })}\n`);
    return Response.json({ messages: [{ id: `fixture-${account}-mail-1`, threadId: `fixture-${account}-thread` }] });
  }
  if (/^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/fixture-[ab]-mail-1\?/.test(url) && method === 'GET') {
    const account = url.includes('fixture-b-mail-1') ? 'b' : 'a';
    fs.appendFileSync(readLogFile, `${JSON.stringify({ method, path: '/messages/detail', account })}\n`);
    return Response.json({ id: `fixture-${account}-mail-1`, threadId: `fixture-${account}-thread`,
      snippet: `Private ${account} message`, payload: { headers: [
        { name: 'From', value: `${account}@example.test` }, { name: 'Subject', value: `Account ${account} only` },
      ] } });
  }
  if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send' && method === 'POST') {
    const lines = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean) : [];
    const id = `fixture-message-${lines.length + 1}`;
    fs.appendFileSync(logFile, `${JSON.stringify({ method, path: '/messages/send', id })}\n`);
    return Response.json({ id, threadId: `fixture-thread-${lines.length + 1}` });
  }
  if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/drafts' && method === 'POST') {
    const lines = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean) : [];
    const id = `fixture-draft-${lines.length + 1}`;
    fs.appendFileSync(logFile, `${JSON.stringify({ method, path: '/drafts', id })}\n`);
    return Response.json({ id, message: { id: `fixture-draft-message-${lines.length + 1}` } });
  }
  if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages/fixture-source-') && method === 'GET') {
    fs.appendFileSync(readLogFile, `${JSON.stringify({ method, path: new URL(url).pathname })}\n`);
    return Response.json({ id: new URL(url).pathname.split('/').pop(), threadId: 'fixture-original-thread', payload: { headers: [
      { name: 'From', value: 'Source Person <source@example.test>' },
      { name: 'Subject', value: 'Original subject' },
      { name: 'Message-ID', value: '<original@example.test>' },
    ] } });
  }
  throw new Error(`External network disabled in Gmail approval fixture: ${method} ${url}`);
};
