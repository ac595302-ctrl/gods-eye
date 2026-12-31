import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mediaToolPath, soundToolsHere } from '../src/features/ask-ai/server/research/mediaReader';

// A desktop app opened from Finder gets launchd's short PATH, which leaves out Homebrew (24 Nov 2026).
const launchd = '/usr/bin:/bin:/usr/sbin:/sbin';
assert.equal(mediaToolPath(launchd, 'darwin'), `${launchd}:/opt/homebrew/bin:/usr/local/bin`, 'the usual install folders come after the inherited ones');
assert.equal(mediaToolPath('/opt/homebrew/bin:/usr/bin', 'darwin'), '/opt/homebrew/bin:/usr/bin:/usr/local/bin', 'a folder already on the PATH keeps its place and is not repeated');
assert.equal(mediaToolPath('', 'darwin'), '/opt/homebrew/bin:/usr/local/bin');
assert.equal(mediaToolPath('/usr/bin', 'linux'), '/usr/bin:/usr/local/bin');

// Both tools must be there; on Windows the files end in .exe. Without them the page opens the sound itself.
const saved = { PATH: process.env.PATH, ffmpeg: process.env.GODS_EYE_FFMPEG_PATH, ffprobe: process.env.GODS_EYE_FFPROBE_PATH };
const root = await mkdtemp(path.join(os.tmpdir(), 'media-tool-path-'));
try {
  delete process.env.GODS_EYE_FFMPEG_PATH; delete process.env.GODS_EYE_FFPROBE_PATH; process.env.PATH = root;
  assert.equal(await soundToolsHere('win32'), false);
  await writeFile(path.join(root, 'ffmpeg.exe'), '', { mode: 0o755 }); assert.equal(await soundToolsHere('win32'), false, 'one of the two is not enough');
  await writeFile(path.join(root, 'ffprobe.exe'), '', { mode: 0o755 }); assert.equal(await soundToolsHere('win32'), true);
  process.env.GODS_EYE_FFMPEG_PATH = path.join(root, 'absent'); assert.equal(await soundToolsHere('win32'), false);
} finally {
  for (const [key, value] of [['PATH', saved.PATH], ['GODS_EYE_FFMPEG_PATH', saved.ffmpeg], ['GODS_EYE_FFPROBE_PATH', saved.ffprobe]] as const) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  await rm(root, { recursive: true, force: true });
}
console.log('Media tools: Homebrew and /usr/local are searched after the inherited PATH, so a Finder-launched app finds FFmpeg.');
