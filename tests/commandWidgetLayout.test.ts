import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_WIDGET_LAYOUT, DEFAULT_OVERVIEW_WIDGETS, EARLIER_OVERVIEW_WIDGETS, INTRODUCED_WIDGETS, WIDGET_IDS, dropWidget, lastRowWidths, overviewWidth, parseWidgetLayout, moveWidget, introduceWidgets, stepWidth } from '../src/features/command-center/widgets/widgetLayout';
const initial = parseWidgetLayout(DEFAULT_WIDGET_LAYOUT);
assert.equal(initial.length, 7); assert.equal(initial[1].size, 'large');
assert.deepEqual(parseWidgetLayout(null), initial);
assert.deepEqual(parseWidgetLayout(null,DEFAULT_OVERVIEW_WIDGETS),DEFAULT_OVERVIEW_WIDGETS,'invalid overview storage restores the original composition, not the retired generic grid');
assert.deepEqual(parseWidgetLayout([{ id: 'world-map', size: 'large', variant: 'detail' }, { id: 'world-map', size: 'large' }, { id: '__proto__' }]), [{ id: 'world-map', size: 'large', variant: 'detail' }]);
assert.deepEqual(parseWidgetLayout([]), [], 'an intentionally empty layout remains editable');
assert.equal(moveWidget(initial, 'world-map', 'world-map'), initial);
assert.equal(moveWidget(initial, 'intel-search', 'global-feed')[0].id, 'intel-search'); assert.equal(initial[0].id, 'global-feed', 'immutable layout');
const command = fs.readFileSync('src/features/command-center/ui/CommandCenter.tsx', 'utf8');
assert.doesNotMatch(command, /TacticalWorldMap|TacticalNeuralMap|setIsTacticalView|TACTICAL VIEW|tactical_alco_strategies/);
const registry = fs.readFileSync('src/features/command-center/widgets/widgetRegistry.ts', 'utf8');
// Every widget is a small part of the feature that owns it (22 Dec 2026: 22 widgets), never a whole route or window.
const parts = [...registry.matchAll(/import\('([^']+)'\)/g)].map(match => match[1]);
assert.equal(parts.length, WIDGET_IDS.length); assert.equal(new Set(WIDGET_IDS).size, WIDGET_IDS.length);
for (const part of parts) assert.match(part, /^(\.\/TodayWidget|\.\.\/\.\.\/[a-z-]+\/widgets\/[A-Za-z]+)$/);
for (const id of WIDGET_IDS) assert.match(registry, new RegExp(`^  '?${id}'?: \\{ title: `, 'm'), `${id} is registered`);
assert.match(registry, /unified-memory\/widgets\/AttentionWidget/, 'the attention list is a feature-owned widget');
assert.deepEqual(parseWidgetLayout([{id:'investigation-context',size:'wide',variant:'detail'},{id:'investigation-questions',size:'large',variant:'summary'},{id:'investigation-changes',size:'small',variant:'detail'}]).map(item=>item.id),['investigation-context','investigation-questions','investigation-changes']);
assert.deepEqual(parseWidgetLayout(EARLIER_OVERVIEW_WIDGETS), EARLIER_OVERVIEW_WIDGETS, 'the earlier view is a valid layout');
// The last row fills the page; full rows and the rows before it keep their own widths.
const row = (...columns: number[]) => lastRowWidths(columns.map((value, index) => ({ id: WIDGET_IDS[index], columns: value })));
assert.deepEqual([row(12), row(8, 4), row(4, 4, 4)], [{}, {}, {}]);
assert.deepEqual([row(12, 4), row(8, 4, 4, 4), row(4, 8, 4)], [{ [WIDGET_IDS[1]]: 12 }, { [WIDGET_IDS[2]]: 6, [WIDGET_IDS[3]]: 6 }, { [WIDGET_IDS[2]]: 12 }]);
assert.deepEqual(row(8, 8), { [WIDGET_IDS[1]]: 12 }, 'what does not fit starts a new row');
console.log('Widget layout validation, immutability, feature ownership and Tactical View retirement passed.');

// A widget added after a layout was saved appears once, after its anchor; a layout that has seen it keeps the owner's choice.
{
  const saved = parseWidgetLayout([{ id: 'for-you', size: 'full', variant: 'detail' }, { id: 'gmail', size: 'column', variant: 'detail' }], DEFAULT_OVERVIEW_WIDGETS);
  const first = introduceWidgets(saved, DEFAULT_OVERVIEW_WIDGETS, () => false);
  assert.deepEqual(first.layout.slice(0, 2).map(item => item.id), ['for-you', 'memory'], 'Memory sits beside For You');
  assert.deepEqual(first.layout.map(item => item.id), ['for-you', 'memory', 'videos', 'world-map', 'attention', 'today', 'watchlist', 'opened', 'gmail'], 'each new one in its place, or at the end when its neighbour is not on the page');
  assert.deepEqual(first.introduced, INTRODUCED_WIDGETS.map(item => item.flag));
  assert.equal(first.layout.filter(item => item.id === 'gmail').length, 1);
  const again = introduceWidgets(saved, DEFAULT_OVERVIEW_WIDGETS, () => true);
  assert.deepEqual(again.layout.map(item => item.id), ['for-you', 'gmail'], 'removing it after it was introduced sticks');
  const arranged = parseWidgetLayout([{ id: 'videos', size: 'full', variant: 'detail' }, { id: 'for-you', size: 'full', variant: 'detail' }], DEFAULT_OVERVIEW_WIDGETS);
  assert.equal(introduceWidgets(arranged, DEFAULT_OVERVIEW_WIDGETS, () => false).layout.filter(item => item.id === 'videos').length, 1, 'one that is there already keeps its place and size');
  assert.deepEqual(introduceWidgets(arranged, DEFAULT_OVERVIEW_WIDGETS, () => false).layout[0], arranged[0]);
  assert.ok(!introduceWidgets(saved, DEFAULT_WIDGET_LAYOUT, () => false).layout.some(item => item.id === 'memory' || item.id === 'videos'), 'a board whose defaults lack one does not gain it');
}

// Customize and overview behaviour that only the source can show without a browser.
{
  const read = (file: string) => fs.readFileSync(file, 'utf8');
  const board = read('src/features/command-center/widgets/WidgetBoard.tsx'), css = read('src/features/command-center/widgets/widgets.css');
  for (const id of ["'for-you'", "gmail", "workspace"]) assert.match(registry, new RegExp(`^  ${id}: \\{.*views: false`, 'm'), `${id} has one view`);
  assert.match(board, /'views' in definition\) && <button[^\n]*aria-pressed=\{item\.variant === 'detail'\}/, 'more rows only where there are more');
  assert.match(board, /\{!fixedSize && \(mainView/, 'no size choice where CSS fixes the width');
  assert.match(board, /for \(const item of INTRODUCED_WIDGETS\)[^\n]*localStorage\.setItem\(item\.flag, '1'\)[^\n]*localStorage\.setItem\(storageKey/, 'a widget taken away before the first save does not come back as new');
  assert.match(board, /value=\{!windowSeen \? false : away \? 'check' : seen\.has\(item\.id\)\}/, 'offscreen cards pause, remembered empty cards only check once');
  assert.match(board, /useWindowSeen\(\) && shown && !covered/, 'the owner window, host and covering windows all control reads');
  assert.match(read('src/platform/widgets/widgetRead.ts'), /if \(visibility !== true \|\| transient \|\| !refreshWhileVisible \|\| refreshing\) return;/, 'only visible, non-transient cards may repeat');
  assert.match(board, /releaseAnswers\(\)/, 'the page lets go of its answers when it closes');
  assert.match(board, /scrollIntoView\(\{ block: 'start' \}\)/); assert.match(board, /scrollIntoView\(\{ block: 'nearest' \}\)/);
  assert.match(board, /\{!editing && <button[^\n]*Customize overview/, 'no dead Customize button while editing');
  assert.match(board, /inlineTools \? tools : <><\/>/, 'one Refresh on the board');
  assert.match(css, /\[data-editing=true\] \.cw-head\{display:none\}/, 'one line names a section while it is arranged');
  assert.match(board, /id === 'intel-search' && items\.some\(item => item\.id === 'reasoning'\)/);
  assert.match(board, /id === 'goals' && items\.some\(item => item\.id === 'workspace'\)/);
  assert.match(board, /notice !== SAVED\) return;[^\n]*3500/, 'only the success notice leaves');
  assert.match(board, /app === 'files' && store\.windows\.find/, 'one Unified Files window from the overview');
  assert.match(read('src/features/unified-files/ui/LibraryQualityPanels.tsx'), /setOpen\(initial\);\},\[launch\]/, 'a reused window still opens the asked panel');
  assert.doesNotMatch(css, /:not\(\[data-editing=true\]\)>[^{]*memory[^{]*\{grid-column/, 'Customize places Memory as the saved layout does');
  assert.match(css, /\.cw-side-story:hover h3\{/); assert.match(css, /\.cw-story:has\(h3 button:focus-visible\)\{outline/);
  assert.match(css, /\.cw-goal \.cw-goal-check,\.cw-goal \.cw-goal-trash\{[^}]*width:28px;height:28px/);
  assert.doesNotMatch(css, /\.cw-side-more\{[^}]*position:absolute/, 'the more button lies over no story');
  assert.match(css, /\.cw-side-story\[data-part\]\{opacity:0/, 'a story that does not fit whole is not shown in part');
  assert.doesNotMatch(css, /#040b17f2/, 'the sticky toolbar is opaque');
  assert.match(read('src/features/global-feed/widgets/NewsWidget.tsx'), /!failed\.includes\(article\.image\)[^\n]*onError/, 'a failed picture leaves a placeholder');
  console.log('Customize and overview behaviour passed.');
}

// Arranging: a drop lands where the person let go, and the arrow keys walk the three widths.
{
  const row = parseWidgetLayout(['for-you', 'memory', 'videos', 'radio'].map(id => ({ id, size: 'column' })));
  assert.deepEqual(dropWidget(row, 'radio', 'memory').map(item => item.id), ['for-you', 'radio', 'memory', 'videos'], 'from below: in front of it');
  assert.deepEqual(dropWidget(row, 'for-you', 'videos').map(item => item.id), ['memory', 'videos', 'for-you', 'radio'], 'from above: behind it');
  assert.equal(dropWidget(row, 'radio', 'radio'), row);
  assert.equal(stepWidth('column', 1), 'wide'); assert.equal(stepWidth('wide', 1), 'full'); assert.equal(stepWidth('full', 1), 'full'); assert.equal(stepWidth('small', -1), 'column');
  assert.equal(overviewWidth('large'), 'wide', 'an older saved size keeps its width');
  console.log('Arranging passed.');
}
