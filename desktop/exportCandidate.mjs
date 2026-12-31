import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cleanPackOutput, copyAppBundle, pruneManagedArtifacts, runningExecutablePaths } from './generatedCleanup.mjs';

// Explicit post-verification export. It does not install, launch or touch profiles.
const desktop = path.dirname(fileURLToPath(import.meta.url));
const execute = promisify(execFile);
const registry = JSON.parse(await fs.readFile(path.join(desktop, 'artifact-roots.json'), 'utf8'));
if (registry.owner !== 'gods-eye-generated-desktop-v1' || !Array.isArray(registry.roots)
  || !registry.roots.length || !registry.roots.every(directory => typeof directory === 'string' && path.isAbsolute(directory))) throw Error('Configure explicit local artifact roots first.');
const root = registry.exportRoot || registry.roots[0];
if (!registry.roots.includes(root)) throw Error('Export root must be registered.');
if (!['artifacts', 'releases'].includes(path.basename(root))) throw Error('Invalid export root.');
const stat = await fs.lstat(root);
if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Export root must be a real directory.');
const running = await runningExecutablePaths();
// File-provider metadata can race signing inside Documents. An explicitly
// staged package may live in our registered, app-owned packaging area instead.
const output = process.env.GODS_EYE_VERIFIED_PACK_OUTPUT ? path.resolve(process.env.GODS_EYE_VERIFIED_PACK_OUTPUT) : path.join(desktop, 'out');
if (process.env.GODS_EYE_VERIFIED_PACK_OUTPUT) {
  const packagingRoot = path.join(path.dirname(root), 'packaging');
  if (!output.startsWith(packagingRoot + path.sep) || path.basename(output) !== 'out' || path.basename(path.dirname(output)) !== 'desktop') throw Error('Staged package must be inside the registered generated packaging area.');
  if (!(await fs.lstat(output)).isDirectory() || (await fs.lstat(output)).isSymbolicLink() || await fs.realpath(output) !== output) throw Error('Staged package output must be a real, non-redirected directory.');
}
const installers = (await fs.readdir(output)).filter(name => /^GodsEye-Preview-[0-9][A-Za-z0-9.-]*\.dmg$/.test(name));
if (installers.length !== 1) throw Error('Expected one verified macOS installer.');
const app = "God's Eye Preview.app";
const source = path.join(output, 'mac-arm64', app);
if (!(await fs.lstat(source)).isDirectory() || (await fs.lstat(source)).isSymbolicLink()) throw Error('Expected a real arm64 package.');
const target = await fs.mkdtemp(path.join(root, 'desktop-release-'));
// Keep all previous releases until both copies have completed. Partial exports
// have no ownership marker and therefore can never supersede a known-good build.
try {
  await copyAppBundle(source, path.join(target, app));
  // Finder can add metadata to copied bundle directories which invalidates
  // strict signature verification. Strip ONLY those signing-incompatible
  // attributes from this new copy; never remove quarantine/security attributes.
  const attributes = await execute('xattr', ['-r', path.join(target, app)], { maxBuffer: 8 * 1024 * 1024 });
  for (const attribute of ['com.apple.FinderInfo', 'com.apple.ResourceFork']) {
    if (attributes.stdout.includes(attribute)) await execute('xattr', ['-dr', attribute, path.join(target, app)]);
  }
  await execute('codesign', ['--verify', '--deep', '--strict', path.join(target, app)]);
  if(process.platform==='darwin')await execute('/bin/cp',['-cp',path.join(output,installers[0]),path.join(target,installers[0])]);
  else await fs.copyFile(path.join(output, installers[0]), path.join(target, installers[0]),constants.COPYFILE_FICLONE);
  await execute('hdiutil', ['verify', path.join(target, installers[0])], { maxBuffer: 8 * 1024 * 1024 });
  await fs.writeFile(path.join(target, '.gods-eye-generated.json'), JSON.stringify({
    owner: registry.owner, createdAt: new Date().toISOString(), files: [app, installers[0]],
  }));
} catch (error) {
  await fs.rm(target, { recursive: true });
  throw error;
}
console.log(`Exported verified candidate: ${target}`);
for (const directory of registry.roots) console.log(JSON.stringify(await pruneManagedArtifacts(directory, undefined, { keepLatest: directory === root }), null, 2));
await cleanPackOutput(desktop);
console.log('Removed duplicate generated pack output after successful export.');
