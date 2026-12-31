/** A combined stock-split factor as filers write it. Factors above 1 are forward splits (per-share values fall, share
 * counts rise); factors below 1 are reverse splits (per-share values rise, share counts fall). 10 → "10-for-1",
 * 0.1 → "1-for-10" (24 Nov 2026: reverse splits had gone unmarked). */
export const splitRatio = (factor: number) => factor >= 1 ? `${Math.round(factor)}-for-1` : `1-for-${Math.round(1 / factor)}`;
export const splitKind = (factor: number) => factor >= 1 ? 'stock split' : 'reverse stock split';
/** Whether a factor is a split at all (2-for-1 or more, 1-for-2 or more), not a rounding residue of several. */
export const isSplitFactor = (factor: number) => factor >= 2 || (factor > 0 && factor <= 0.5);
