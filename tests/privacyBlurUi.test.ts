import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const modalSource = fs.readFileSync(path.resolve('src/components/ui/ModalBase.tsx'), 'utf8');
const dashboardSource = fs.readFileSync(path.resolve('src/components/layout/DashboardLayout.tsx'), 'utf8');

assert.ok(modalSource.includes('Privacy mode active'), 'privacy-aware modals should render an explicit safe state');
assert.ok(modalSource.includes('Reveal content'), 'users must be able to exit privacy mode from an open modal');
assert.equal(
  /fixed inset-0[^`]*\$\{privacyBlur \? 'pointer-events-none/.test(modalSource),
  false,
  'privacy mode must not make the entire modal, including its close control, non-interactive',
);
assert.ok(dashboardSource.includes('privacy-mask'), 'the dashboard still needs a dedicated content shield');

console.log('privacy blur UI tests passed');
