import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// The trackpad's light tap (desktop/touch/tap.m): about 50 KB for macOS, both processor kinds in one file. Other systems
// have no such trackpad call. `node desktop/buildTouch.mjs [output]`.
const desktop = path.dirname(fileURLToPath(import.meta.url));
if (process.platform === 'darwin') {
  const output = path.resolve(process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] || path.join(desktop, 'backend', 'touch.node'));
  await fs.mkdir(path.dirname(output), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn('xcrun', ['clang', '-O2', '-Wall', '-Wextra', '-Werror', '-fobjc-arc', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0', '-bundle', '-undefined', 'dynamic_lookup',
      '-framework', 'AppKit', '-o', output, path.join(desktop, 'touch', 'tap.m')], { stdio: 'inherit' });
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error('The trackpad part did not compile.')));
  });
  console.log('Compiled the light tap of the trackpad.');
}
