import { spawnSync } from 'node:child_process';
import { packagedExecutable } from './packagedQualification.mjs';
const executable = packagedExecutable();
const child = spawnSync(process.execPath, ['scripts/testDesktopPreview.mjs'], { stdio: 'inherit', env: { ...process.env, GODS_EYE_DESKTOP_TEST_EXECUTABLE: executable } });
process.exit(child.status ?? 1);
