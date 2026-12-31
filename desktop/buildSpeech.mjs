import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const desktop = path.dirname(fileURLToPath(import.meta.url));
if (process.platform === 'darwin') {
  const output = path.join(desktop, 'backend', 'speech-helper');
  await fs.mkdir(path.dirname(output), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn('xcrun', ['swiftc', '-O', path.join(desktop, 'speech', 'Transcribe.swift'), '-o', output], { stdio: 'inherit' });
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error('On-device speech helper did not compile.')));
  });
  console.log('Compiled small on-device speech helper; no speech model was downloaded.');
}
