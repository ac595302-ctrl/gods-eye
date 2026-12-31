import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const owner = 'gods-eye-generated-desktop-v1';
const allowed = name => name === "God's Eye Preview.app" || /^GodsEye-Preview-[0-9][A-Za-z0-9.-]*\.(?:dmg(?:\.blockmap)?|exe|AppImage|deb)$/.test(name);
export async function copyAppBundle(source, target) {
  // Native APFS clones and optional reflink copies share blocks until edited. The flag
  // falls back to a complete copy on other filesystems; all byte/link/signature
  // checks below and in export qualification still apply.
  const exists=await fs.lstat(target).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(process.platform==='darwin'&&!exists)await execute('/bin/cp',['-cRpP',source,target]);
  else await fs.cp(source, target, { recursive: true, verbatimSymlinks: true,mode:constants.COPYFILE_FICLONE });
  const base = await fs.realpath(target);
  const verify = async directory => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        const resolved = await fs.realpath(filename);
        if (!resolved.startsWith(base + path.sep)) throw Error('Exported bundle has a link outside its own resources.');
      } else if (entry.isDirectory()) await verify(filename);
    }
  };
  await verify(target);
}
export async function runningExecutablePaths() {
  // Fail closed on unqualified platforms instead of deleting a running build.
  if (process.platform !== 'darwin') throw Error('Automatic deletion needs a qualified process inventory on this platform.');
  const { stdout } = await execute('ps', ['-axo', 'comm='], { maxBuffer: 8 * 1024 * 1024 });
  const mounted = await execute('hdiutil', ['info'], { maxBuffer: 8 * 1024 * 1024 });
  return [...stdout.split('\n').map(line => line.trim()).filter(Boolean),
    ...mounted.stdout.split('\n').filter(line => /^image-path\s*:/.test(line)).map(line => line.replace(/^image-path\s*:\s*/, '').trim())];
}
export async function cleanPackOutput(desktop, running = undefined) {
  const output = path.join(desktop, 'out');
  let stat;
  try { stat = await fs.lstat(output); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Pack output is not an owned real directory.');
  const entries = await fs.readdir(output, { withFileTypes: true });
  if (entries.some(entry => entry.isSymbolicLink() || !(allowed(entry.name)
    || /^(?:mac(?:-arm64|-universal)?|win(?:-arm64|-ia32)?-unpacked|linux(?:-arm64)?-unpacked)$/.test(entry.name)
    || ['builder-debug.yml', 'builder-effective-config.yaml', 'latest-mac.yml', 'latest.yml', 'latest-linux.yml', '.DS_Store'].includes(entry.name)))) {
    throw Error('Pack output contains unrecognized files; refusing to remove possible user data.');
  }
  const resolved = await fs.realpath(output);
  const processes = running || await runningExecutablePaths();
  if (processes.some(executable => executable.startsWith(resolved + path.sep) || executable.startsWith(output + path.sep))) {
    throw Error('A generated package is running. Close it before packaging; it will not be overwritten.');
  }
  await fs.rm(output, { recursive: true });
}
export async function pruneManagedArtifacts(root, running = undefined, { keepLatest = true } = {}) {
  if (!['artifacts', 'releases'].includes(path.basename(root))) throw Error('Only explicit artifact/release roots can be pruned.');
  const rootStat = await fs.lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw Error('Artifact root must be a real directory.');
  const processes = running || await runningExecutablePaths();
  const builds = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^desktop-(?:preview|performance|release)-/.test(entry.name)) continue;
    const directory = path.join(root, entry.name);
    let marker;
    try { marker = JSON.parse(await fs.readFile(path.join(directory, '.gods-eye-generated.json'), 'utf8')); }
    catch { continue; }
    if (marker.owner !== owner || !Number.isFinite(Date.parse(marker.createdAt)) || !Array.isArray(marker.files)
      || !marker.files.every(name => typeof name === 'string' && allowed(name))) continue;
    builds.push({ directory, created: Date.parse(marker.createdAt), files: marker.files });
  }
  builds.sort((a, b) => b.created - a.created);
  const removed = [], protectedFiles = [];
  for (const build of builds.slice(keepLatest ? 1 : 0)) {
    for (const name of build.files) {
      const target = path.join(build.directory, name);
      let stat;
      try { stat = await fs.lstat(target); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      if (stat.isSymbolicLink()) { protectedFiles.push(target); continue; }
      const resolved = await fs.realpath(target);
      if (processes.some(executable => executable === resolved || executable.startsWith(resolved + path.sep)
        || executable === target || executable.startsWith(target + path.sep))) {
        protectedFiles.push(target); continue;
      }
      await fs.rm(target, { recursive: stat.isDirectory() });
      removed.push(target);
    }
  }
  return { removed, protectedFiles };
}
