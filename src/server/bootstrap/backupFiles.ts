import fs from 'node:fs';
import path from 'node:path';
import type { BackupFile } from '../../platform/memory/server/backup/storeSnapshot';
import type { ResearchChatStorageRow } from '../../features/ask-ai/server/research/conversationStore';
import { chatBackupFiles } from '../../features/ask-ai/server/research/chatFiles';
import { godsEyeDataPath } from '../dataDirectory';

/** What a Google Drive backup keeps beside the Memory database (27 Dec 2026). One list for the whole app: a feature that
 * keeps work of the person in its own file adds the file here, or the work is lost with the computer.
 *
 * Not here, on purpose: sign-ins, keys and webhook addresses (a person connects again); browser profiles; live joint-editing
 * links; and what the app can make or load again (search indexes, models, map data, logos, usage counts, caches). */

/** One file each. `cold-files.json` names the files that are only in Google Drive, so that a restored app finds them. */
const FILES = [
  'cold-files.json',
  'research-automations.json', 'research-preferences.json',
  'alerts/dataset-rules.json',
  'hub/posting.json', 'hub/inbox.json',
  'agent-chats/index.json', 'agent-chats/projects.json',
  'global-feed-x.json', 'global-feed-video-settings.json', 'global-feed-video-channels.json',
  'predictions-settings.json', 'speech.json', 'world-map/picture-requests.json',
];
/** Databases beside Memory, copied through SQLite itself: automations and their runs, and the market history of Stock Desk. */
const DATABASES = ['workflow-runtime.sqlite', 'alco-market.sqlite', 'data-packets.sqlite'];
/** Folders with one file for each saved thing: node engine builds, imported report files, generated pictures, what the
 * window itself keeps (notes, drafts, views, layouts), and the chats of the agent views. */
const FOLDERS = ['node-builds', 'report-studio-originals', 'research-generated-images', 'window-state', 'agent-chats'];
const LEFT_OUT = /(^|\/)(auth\.json|[^/]*\.(key|tmp|partial|back|lock)|\.[^/]+)$/i, SECRET_FOLDER = /(^|\/)(skills|log|logs|cache|\.tmp)(\/|$)/;
const MOST_FILES = 200_000;

export function backupFiles(index: ResearchChatStorageRow[], dataDir = godsEyeDataPath()): BackupFile[] {
  const result = new Map<string, BackupFile>(chatBackupFiles(index, dataDir).map(item => [item.path, item]));
  const add = (name: string, how?: BackupFile['how']) => {
    const file = path.join(dataDir, ...name.split('/'));
    if (result.size < MOST_FILES && fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) result.set(name, { path: name, file, ...(how ? { how } : {}) });
  };
  for (const name of FILES) add(name);
  add('alerts/alerts.json', 'without-sealed');
  for (const name of DATABASES) add(name, 'database');
  const walk = (folder: string, depth: number) => {
    let entries: fs.Dirent[]; try { entries = fs.readdirSync(path.join(dataDir, ...folder.split('/')), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const name = `${folder}/${entry.name}`;
      // A link leads out of the data folder; the one of Codex leads to the sign-in.
      if (entry.isDirectory()) { if (depth < 12 && !SECRET_FOLDER.test(name)) walk(name, depth + 1); }
      else if (entry.isFile() && !LEFT_OUT.test(name)) add(name);
    }
  };
  for (const folder of FOLDERS) walk(folder, 0);
  return [...result.values()];
}
