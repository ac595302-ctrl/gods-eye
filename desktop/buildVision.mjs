import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Lens reads pictures with the operating system's Vision framework (desktop/vision/Vision.swift): a 170 KB helper, no
// bundled model. Other systems run Lens without it. `node desktop/buildVision.mjs` also serves a development checkout.
const desktop = path.dirname(fileURLToPath(import.meta.url));
if (process.platform === 'darwin') {
  const output = path.join(desktop, 'backend', 'vision-helper');
  await fs.mkdir(path.dirname(output), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn('xcrun', ['swiftc', '-O', path.join(desktop, 'vision', 'Vision.swift'), '-o', output], { stdio: 'inherit' });
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error('The picture reader did not compile.')));
  });
  console.log('Compiled the on-device picture reader; no model was downloaded.');
}
