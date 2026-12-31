import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
/** One hash over every file of a folder: names and contents, in name order. */
export function treeHash(folder) {
  const lines = [];
  const walk = inside => { for (const entry of fs.readdirSync(path.join(folder, inside), { withFileTypes: true })) { const name = path.join(inside, entry.name); if (entry.isDirectory()) walk(name); else if (entry.isFile()) lines.push(`${sha(fs.readFileSync(path.join(folder, name)))}  ./${name}`); } };
  walk('');
  return { files: lines.length, sha256: sha(lines.sort((a, b) => a.slice(66) < b.slice(66) ? -1 : 1).join('\n') + '\n') };
}
/** What was installed, from which source, over which build, and what its backup holds. */
export function writeReceipt(places, { release, app, commit, baseline, snapshot, qualification }) {
  const resources = path.join(app, 'Contents/Resources'), backend = treeHash(path.join(resources, 'backend'));
  const receipt = { owner: 'gods-eye-generated-desktop-v1', files: [path.basename(app)], createdAt: new Date().toISOString(), sourceCommit: commit, branch: 'main', baseline, preserveInstalled: true,
    appAsarSha256: sha(fs.readFileSync(path.join(resources, 'app.asar'))), backendTreeSha256: backend.sha256, backendFiles: backend.files,
    profileBackup: { vault: path.basename(places.vault), ...snapshot }, qualification };
  const text = JSON.stringify(receipt, null, 2) + '\n';
  fs.writeFileSync(path.join(path.dirname(app), '.gods-eye-generated.json'), text);
  fs.mkdirSync(places.receipts, { recursive: true });
  fs.writeFileSync(path.join(places.receipts, release + '.json'), text);
  return receipt;
}
