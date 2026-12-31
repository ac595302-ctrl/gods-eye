import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanPackOutput, pruneManagedArtifacts } from './generatedCleanup.mjs';
const desktop = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[2] === '--out') {
  // Other OS candidates remain conservative until their inventory is qualified.
  if (process.platform === 'darwin') await cleanPackOutput(desktop);
  else console.log('Output cleanup skipped: process inventory not qualified on this platform.');
} else if (process.argv[2] === '--artifacts' && path.isAbsolute(process.argv[3] || '')) {
  console.log(JSON.stringify(await pruneManagedArtifacts(process.argv[3]), null, 2));
} else throw Error('Use --out, or --artifacts with an explicit absolute managed-artifact directory.');
