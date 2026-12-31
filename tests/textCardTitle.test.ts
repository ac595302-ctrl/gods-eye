import assert from 'node:assert/strict';
import { textCardTitleSize } from '../src/features/global-feed/ui/textCardTitle';

// A card of the feed is 300 to 440 px wide. The surface has the height of a photo (16:9) and of the text under it (about
// 135 px); 18 and 19 px of it are padding. A letter takes about half of its size, a line 1.15 of it.
const height = (length: number, size: number, width: number) => { const font = Math.min(40, Math.max(18, size * width / 100)); return Math.ceil(length * font * .52 / (width - 40)) * font * 1.15; };
for (const width of [300, 360, 440]) for (const length of [20, 60, 75, 76, 110, 115, 116, 170, 171, 220]) {
  const room = width * 9 / 16 + 135 - 37;
  assert.ok(height(length, textCardTitleSize(length, false), width) <= room, `a headline alone of ${length} letters fits a card of ${width} px`);
  // Under a headline there is room for four lines of the publisher's text (14 px, line 21 px) and the space between.
  assert.ok(height(length, textCardTitleSize(length, true), width) + 12 + 84 <= room, `a headline of ${length} letters leaves room for the text on ${width} px`);
}
for (const text of [true, false]) for (let length = 1; length < 300; length += 1) assert.ok(textCardTitleSize(length + 1, text) <= textCardTitleSize(length, text), 'a longer headline is never larger');
