import fs from 'node:fs';
import path from 'node:path';
import { coldFiles } from '../../platform/memory/server/coldTier/coldFiles';
import { idleChatFiles } from '../../features/ask-ai/server/research/chatFiles';
import type { ResearchChatStorageRow } from '../../features/ask-ai/server/research/conversationStore';
import { LARGE_ORIGINALS_DIRECTORY } from '../../platform/workspace/server/largeOriginalChunks';
import { godsEyeDataPath } from '../dataDirectory';

/** The files that may wait in Google Drive while nobody uses them (coldFiles.ts). Each reader calls `ensure` first:
 * conversationRoutes.ts and nativeSessionDirectory.ts for chats, generatedImages.ts, largeOriginalStore.ts. */
let retire: (() => unknown) | undefined;
/** The one file that held every chat before 27 Dec 2026 goes two weeks later (conversationStore.ts), at a quiet moment. */
export const retireOldChatFile = () => retire?.();
export function registerColdFileKinds(deps: { chats(): ResearchChatStorageRow[]; busy(id: string): boolean; liveKeys(): Iterable<string>; retire?(): unknown }, files = coldFiles(), dataDir = godsEyeDataPath()) {
  retire = deps.retire;
  const inside = (folder: string, wanted: RegExp) => fs.promises.readdir(folder, { withFileTypes: true }).then(entries => entries.filter(entry => entry.isFile() && wanted.test(entry.name)).map(entry => path.join(folder, entry.name)), () => [] as string[]);
  files.register({ name: 'chats', files: before => idleChatFiles(deps.chats(), before, { chat: deps.busy, keys: deps.liveKeys() }, dataDir) });
  files.register({ name: 'generated-pictures', files: () => inside(path.join(dataDir, 'research-generated-images'), /^[a-f0-9-]{36}\.json$/i) });
  files.register({ name: 'large-originals', files: async () => {
    const root = path.join(dataDir, LARGE_ORIGINALS_DIRECTORY), folders = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => []);
    return (await Promise.all(folders.filter(entry => entry.isDirectory() && /^[0-9a-f-]{36}$/.test(entry.name)).map(entry => inside(path.join(root, entry.name), /^[^.]/)))).flat();
  } });
}
