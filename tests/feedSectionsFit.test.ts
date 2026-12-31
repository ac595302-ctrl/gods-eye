import assert from 'node:assert/strict';
import { sectionsThatFit } from '../src/features/global-feed/ui/sectionsThatFit';

// The feed's section names are never cut (owner, 22 Dec 2026: "Timeline" ended in the middle beside the refresh button).
const widths = [50, 60, 60, 40, 40, 80, 90, 60, 50], gap = 10, arrow = 28;
assert.deepEqual(sectionsThatFit(widths, gap, 610, arrow, 1), [0, 1, 2, 3, 4, 5, 6, 7, 8], 'all of them fit exactly: no arrow');
assert.deepEqual(sectionsThatFit(widths, gap, 609, arrow, 1), [0, 1, 2, 3, 4, 5, 6, 7], 'one pixel less: the last one goes to the menu, the arrow has its place');
assert.deepEqual(sectionsThatFit(widths, gap, 588, arrow, 1), [0, 1, 2, 3, 4, 5, 6, 7]);
assert.deepEqual(sectionsThatFit(widths, gap, 587, arrow, 1), [0, 1, 2, 3, 4, 5, 6]);
assert.deepEqual(sectionsThatFit(widths, gap, 300, arrow, 1), [0, 1, 2, 3]);
assert.deepEqual(sectionsThatFit(widths, gap, 300, arrow, 7), [0, 1, 2, 7], 'the open section stays in the row');
assert.deepEqual(sectionsThatFit(widths, gap, 20, arrow, 6), [6], 'with no room at all the open one stands alone');
assert.deepEqual(sectionsThatFit([], gap, 300, arrow, -1), []);
assert.deepEqual(sectionsThatFit(widths, gap, 300, arrow, 1, [7, 8]), [0, 1, 7, 8], 'the tabs that come first keep their room, in their own order');
assert.deepEqual(sectionsThatFit(widths, gap, 170, arrow, 1, [7, 8]), [1, 7], 'with little room the open one, then the first of them');
assert.deepEqual(sectionsThatFit(widths, gap, 610, arrow, 1, [7, 8]), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
console.log('feedSectionsFit passed');
