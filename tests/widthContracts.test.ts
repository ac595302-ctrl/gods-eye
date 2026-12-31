import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function source(relativePath: string) {
  return fs.readFileSync(path.resolve(relativePath), 'utf8');
}

const hook = source('src/hooks/useCompactViewport.ts');
assert.match(hook, /export const COMPACT_VIEWPORT_QUERY = '\(max-width: 900px\)'/);
assert.match(hook, /export const BELOW_LG_VIEWPORT_QUERY = '\(max-width: 1023px\)'/);
assert.match(hook, /export function useCompactViewport/);
assert.match(hook, /window\.matchMedia\(query\)/);

const sidebar = source('src/components/layout/Sidebar.tsx');
assert.match(sidebar, /useCompactViewport\(\)/);
assert.doesNotMatch(sidebar, /matchMedia\('\(max-width: 900px\)'\)/);

const tools = source('src/features/tactical-tools/ui/index.tsx');
assert.match(tools, /useCompactViewport\(\)/);
assert.match(tools, /const TOOLS_APP_NAV/);
assert.match(tools, /function ToolsNavButton/);
assert.match(tools, /flex-1 min-w-0 flex relative overflow-hidden/);
assert.doesNotMatch(tools, /matchMedia\('\(max-width: 900px\)'\)/);

const notepad = source('src/features/notepad/ui/index.tsx');
assert.match(notepad, /useCompactViewport\(BELOW_LG_VIEWPORT_QUERY\)/);
assert.match(notepad, /data-testid="notepad-attachments-toggle"/);
assert.match(notepad, /data-testid="notepad-attachment-pane"/);
// The editor column may shrink below its content (minmax(0,1fr)), and the layout turns compact by the window's own
// width, so a narrow window (1120 px on a 1024 x 720 Windows screen) never cuts off the 280 px column.
assert.match(notepad, /isCompactLayout \? 'grid-cols-1' : 'lg:grid-cols-\[minmax\(0,1fr\)_280px\]'/);
// The width is known before the first paint: read later, the wide layout was drawn for one frame at every opening (22 Dec 2026).
assert.match(notepad, /roomForImages = useRoomFor\(rootRef, 1000\)/);
assert.match(notepad, /isCompactLayout = viewportCompact \|\| !roomForImages/);
assert.match(source('src/platform/windows/useBoxWidth.ts'), /useLayoutEffect/);

const commandCenter = source('src/features/command-center/ui/CommandCenter.tsx');
assert.match(commandCenter, /WidgetBoard mainView/);
assert.doesNotMatch(commandCenter, /Command Center view|setCustomOverview|setView/);
const widgetCss = source('src/features/command-center/widgets/widgets.css');
assert.match(widgetCss, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
// The board's queries name the board (18 Dec 2026): a widget is a container too, so an unnamed query inside one would
// read the widget's own width. The two narrow steps are still required.
assert.match(widgetCss, /@container(?: cboard)? \(max-width:900px\)/);
assert.match(widgetCss, /@container(?: cboard)? \(max-width:450px\)/);
assert.match(widgetCss, /min-width:0;min-height:0/);

const windowBase = source('src/components/ui/WindowBase.tsx');
assert.match(windowBase, /function TrafficLightButton/);
assert.match(windowBase, /flex h-8 w-8 shrink-0 items-center justify-center/);
assert.match(windowBase, /flex h-3 w-3 items-center justify-center rounded-full/);
assert.match(windowBase, /className="window-bar-title"/);
// Corners reach inside the rounded clip, and the bar's buttons stay above them.
assert.equal(windowBase.match(/w-7 h-7 cursor-(nw|ne|sw|se)-resize/g)?.length, 4);
// Check each hit target rather than counting z-index classes across the whole window.
// A fresh window and moving the current window are separate controls.
for (const label of ['aria-label={ariaLabel}', 'aria-label={`Open ${windowTitle} in its own window`}', 'aria-label={`Open a fresh ${windowTitle} in its own window`}']) {
  const control = windowBase.split('<button').slice(1).find(part => part.split('</button>')[0].includes(label));
  assert.ok(control, label);
  assert.match(control.split('</button>')[0], /className="[^"]*relative\s+z-\[60\][^"]*"/, label);
}
assert.match(source('src/features/notepad/ui/notepad.css'), /@container notepad \(max-width:479px\)\{\s*\.notepad-page\{flex-direction:column;overflow-y:auto\}/);
assert.match(source('src/platform/featureWindow.css'), /\.window-bar-title \{ flex: 1; min-width: 0;[^}]*overflow-wrap: anywhere; \}/); // full title, wrapped (owner, 4 Dec 2026: no cut-off text)
assert.match(windowBase, /const windowTitle = currentWindowTitle\(windowState\.type, title \?\? windowState\.title\)/);
assert.match(windowBase, /title=\{windowTitle\}/);

console.log('Width contract tests passed');
