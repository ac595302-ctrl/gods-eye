/** The size of a headline on a story without a photo, in hundredths of the card's width. The words start at the top and
 * fill the place that a photo and its text have on the cards beside it: a short headline stands large, a long one leaves
 * room for the publisher's first sentences, and a headline with no text under it may take that room too. Steps, so that
 * two cards side by side look alike and not nearly alike. */
export function textCardTitleSize(length: number, hasText: boolean): number {
  const steps = [10, 8.2, 7, 6, 5], at = length <= 75 ? 0 : length <= 115 ? 1 : length <= 170 ? 2 : 3;
  return steps[at + (hasText ? 1 : 0)];
}
