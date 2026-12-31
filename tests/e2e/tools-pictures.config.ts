import path from 'node:path';
import base from '../../playwright.config';

// Pictures of every Tactical Tools screen, at two sizes in both looks (tactical-tools-walk.spec.ts). Usage:
// npx playwright test --config tests/e2e/tools-pictures.config.ts -g "1440 px .blue"
process.env.GE_SHOTS = '1';
const root = new URL('../..', import.meta.url).pathname;
export default { ...base, globalSetup: path.join(root, 'tests/e2e/warmServer.ts'), testDir: '.', testMatch: ['tactical-tools-walk.spec.ts'], testIgnore: [], grep: /every screen fits/, webServer: { ...base.webServer, cwd: root } };
