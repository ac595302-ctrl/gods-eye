import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Freed memory goes back to the system (desktop/memory/giveback.c): a 50 KB part of the backend for macOS, both processor
// kinds in one file. Other systems take freed memory back by themselves. `node desktop/buildMemory.mjs [output]`.
const desktop = path.dirname(fileURLToPath(import.meta.url));
if (process.platform === 'darwin') {
  const output = path.resolve(process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] || path.join(desktop, 'backend', 'giveback.node'));
  await fs.mkdir(path.dirname(output), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn('xcrun', ['clang', '-O2', '-Wall', '-Wextra', '-Werror', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0', '-bundle', '-undefined', 'dynamic_lookup',
      '-o', output, path.join(desktop, 'memory', 'giveback.c')], { stdio: 'inherit' });
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error('The memory part did not compile.')));
  });
  console.log('Compiled the part that gives freed memory back to macOS.');
}
