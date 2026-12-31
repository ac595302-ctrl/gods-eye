import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dockMore, dockWheelStep } from '../src/components/ui/dockRoom';

const full = { scrollWidth: 900, clientWidth: 400 };
const wheel = (deltaX: number, deltaY: number, more = {}) => dockWheelStep({ deltaX, deltaY, deltaMode: 0, ctrlKey: false, ...more }, full);
assert.equal(wheel(0, 100), 100, 'a mouse wheel moves the tabs sideways');
assert.equal(wheel(2, -100), -100);
assert.equal(wheel(80, 10), 0, 'a sideways trackpad scroll is left to the browser');
assert.equal(wheel(0, 3, { deltaMode: 1 }), 48, 'line steps are turned into pixels');
assert.equal(wheel(0, 100, { ctrlKey: true }), 0, 'a pinch is not a scroll');
assert.equal(dockWheelStep({ deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false }, { scrollWidth: 400, clientWidth: 400 }), 0);

assert.deepEqual(dockMore({ ...full, scrollLeft: 0 }), { before: false, after: true });
assert.deepEqual(dockMore({ ...full, scrollLeft: 200 }), { before: true, after: true });
assert.deepEqual(dockMore({ ...full, scrollLeft: 500 }), { before: true, after: false });

// The dock keeps to the right of the sidebar, open or collapsed.
const sidebar = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8');
// A temporary peek overlays the compact rail. It must not displace the dock.
assert.match(sidebar, /railSpace\s*=\s*isCompactViewport\s*\|\|\s*isCollapsed\b/);
assert.match(sidebar, /setSidebarRoom\(railSpace \? COLLAPSED_REM : 13\.5\)/);
assert.match(fs.readFileSync('src/index.css', 'utf8'), /\.window-dock \{[^}]*left: var\(--ge-dock-left, 0px\);[^}]*max-width: min\(72rem, calc\(100vw - var\(--ge-dock-left, 0px\) - 32px\)\)/);
console.log('Window dock wheel, edge fade and sidebar room passed.');
