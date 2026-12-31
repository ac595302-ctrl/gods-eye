import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// Owner, 4 Dec 2026: "Whenever it has ... or cut off text it pisses me off, it looks cheap." Text wraps in full; no
// ellipsis, line clamp or Tailwind `truncate` in the app's styles. A `-webkit-line-clamp: unset` override is allowed.
const root = path.resolve(import.meta.dirname, '../src');
const files: string[] = [];
const walk = (dir: string) => { for (const name of readdirSync(dir)) { const full = path.join(dir, name); if (statSync(full).isDirectory()) walk(full); else if (/\.(css|tsx|ts)$/.test(name)) files.push(full); } };
walk(root);
const rules: [RegExp, string][] = [
  [/text-overflow\s*:\s*ellipsis/i, 'text-overflow: ellipsis'],
  [/(?:-webkit-)?line-clamp\s*:\s*\d/i, 'line-clamp'],
  [/textOverflow\s*:\s*['"]ellipsis/, 'textOverflow ellipsis'],
  [/WebkitLineClamp\s*:\s*\d/, 'WebkitLineClamp'],
  [/className\s*=\s*(?:"[^"]*|\{`[^`]*)(?<![\w-])(?:truncate|line-clamp-\d)(?![\w-])/, 'Tailwind truncate/line-clamp'],
  // Code that cuts a string and marks the cut: `text.slice(0, n) + '…'` or `${text.slice(0, n)}...`.
  [/\.(?:slice|substring|substr)\([^()]*(?:\([^()]*\)[^()]*)*\)(?:\.trim(?:End)?\(\))?\s*\+\s*['"`](?:…|\.\.\.)['"`]/, 'string cut + ellipsis'],
  [/\$\{[^{}]*\.(?:slice|substring|substr)\([^{}]*\}(?:…|\.\.\.)`/, 'template cut + ellipsis'],
];
// Allowed: outgoing email bodies keep their own bound (a pathological 60k-character body), outside the app's UI.
// Model input bounds (never shown as the app's text) mark their cut for the model.
const allowed = new Set(['features/external-apps/server/gmail/gmailTemplates.ts: template cut + ellipsis', 'shared/researchView.ts: string cut + ellipsis']);
const found: string[] = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [rule, name] of rules) { const entry = `${path.relative(root, file)}: ${name}`; if (rule.test(text) && !allowed.has(entry)) found.push(entry); }
}
assert.deepEqual(found, [], 'cut-off text rules found');
console.log(`no cut-off text: ${files.length} style and component files have no ellipsis, line clamp or truncate`);
