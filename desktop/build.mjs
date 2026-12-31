import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import {prepareEmbeddingNode} from './prepareEmbeddingNode.mjs';
import { pruneManagedArtifacts } from './generatedCleanup.mjs';
import { thirdPartyNotices } from './thirdPartyNotices.mjs';
import { shareCopy } from '../scripts/shareCopy.mjs';
const desktop = path.dirname(fileURLToPath(import.meta.url)),
  root = path.dirname(desktop);
await new Promise((resolve, reject) => {
  const child = spawn(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["run", "build"],
    // Node refuses to start .cmd files without a shell on Windows.
    { cwd: root, stdio: "inherit", shell: process.platform === "win32" },
  );
  child.on("error", reject);
  child.on("exit", (code) =>
    code === 0
      ? resolve()
      : reject(Error(`Build failed (${code ?? "signal"})`)),
  );
});
const backend = path.join(desktop, "backend");
// Only this generated directory is replaced; stale Vite chunks must not accrue
// across installer builds. Refuse a redirected destination.
try {
  if ((await fs.lstat(backend)).isSymbolicLink())
    throw Error("Backend output must not be a symlink.");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
await fs.rm(backend, { recursive: true, force: true });
await fs.mkdir(backend, { recursive: true });
// Where the disk can do it (APFS, Btrfs, XFS), a copy shares the original's blocks: the second set of files takes no room.
const shared = constants.COPYFILE_FICLONE;
shareCopy(path.join(root, "dist"), path.join(backend, "dist"));
for (const file of await fs.readdir(path.join(backend, "dist"), { recursive: true }))
  if (file.endsWith(".cjs") || file.endsWith(".map")) await fs.rm(path.join(backend, "dist", file), { force: true });
await fs.copyFile(
  path.join(root, "dist/server.cjs"),
  path.join(backend, "server.cjs"), shared,
);
for (const worker of ["worldMemoryRead.worker.cjs", "readerParse.worker.cjs", "analyticsIntake.worker.cjs", "originalStore.worker.cjs", "memoryArchive.worker.cjs", "embeddingModel.worker.cjs", "speechModel.worker.cjs", "datasetIngest.worker.cjs", "sheetFile.worker.cjs", "godseyeAgentBridge.cjs"]) {
  await fs.copyFile(
    path.join(root, "dist", worker),
    path.join(backend, worker), shared,
  );
}
// The windows read the public files from dist. The backend itself reads the logos only.
await fs.mkdir(path.join(backend, "public"), { recursive: true });
for (const file of (await fs.readdir(path.join(root, "public"))).filter((name) => /^logo.*\.png$/.test(name))) {
  await fs.copyFile(path.join(root, "public", file), path.join(backend, "public", file));
}
await fs.copyFile(
  path.join(desktop, "backendBoot.cjs"),
  path.join(backend, "boot.cjs"),
);
await fs.copyFile(path.join(desktop, 'diagnostics.cjs'), path.join(backend, 'diagnostics.cjs'));
await fs.copyFile(
  path.join(desktop, "workerBoot.cjs"),
  path.join(backend, "workerBoot.cjs"),
);
await fs.copyFile(path.join(root, "LICENSE"), path.join(backend, "LICENSE.txt"));
await fs.copyFile(path.join(root, "NOTICE"), path.join(backend, "NOTICE.txt"));
const notices = await thirdPartyNotices([root, desktop]);
await fs.writeFile(path.join(backend, "THIRD_PARTY_NOTICES.txt"), notices.text);
if (notices.missing.length) console.warn(`Third-party notices lack ${notices.missing.length} packages that are not installed.`);
await prepareEmbeddingNode(path.join(backend,'native-runtime'));
await import('./buildSpeech.mjs');
await import('./buildVision.mjs');
await import('./buildMemory.mjs');
await import('./buildTouch.mjs');
console.log(
  "Desktop prototype resources prepared. Install desktop dependencies before launching.",
);
// Local export destinations are opt-in and never packaged or committed.
try {
  const registry = JSON.parse(await fs.readFile(path.join(desktop, 'artifact-roots.json'), 'utf8'));
  if (registry.owner !== 'gods-eye-generated-desktop-v1' || !Array.isArray(registry.roots)
    || !registry.roots.every(root => typeof root === 'string' && path.isAbsolute(root))) throw Error('Invalid local artifact registry.');
  for (const directory of registry.roots) console.log(JSON.stringify(await pruneManagedArtifacts(directory)));
} catch (error) { if (error.code !== 'ENOENT') throw error; }
