/** Earnings call tone and key lines (24 Nov 2026), shared by the call room page and its Memory record. */
// A fixed, short word list for tone. It counts words; it does not understand them.
const POSITIVE = new Set('record strong stronger strongest growth grew grow growing exceeded exceed exceeds beat beats robust momentum accelerate accelerated accelerating improve improved improvement improving expand expanded expansion increase increased increases higher gain gains gained outperform outperformed raise raised raising confident confidence healthy solid resilient resilience opportunity opportunities efficient efficiency profitable profitability tailwind tailwinds upside milestone milestones'.split(' '));
const NEGATIVE = new Set('decline declined declines declining weak weaker weakness headwind headwinds challenging challenge challenges lower lowered lowering miss missed loss losses pressure pressures uncertain uncertainty slowdown slower slowing cautious caution reduce reduced reduction cut cuts difficult soft softer softness impairment restructuring layoffs deteriorate deteriorated volatility volatile shortfall disappointing downturn risk risks delayed delay'.split(' '));
export function toneOf(text: string) {
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  let positive = 0, negative = 0;
  for (const word of words) { if (POSITIVE.has(word)) positive += 1; else if (NEGATIVE.has(word)) negative += 1; }
  return { positive, negative, words: words.length, score: positive + negative ? Math.round(((positive - negative) / (positive + negative)) * 100) / 100 : 0 };
}
/** Transcript lines that state a figure or speak about guidance, in order. */
export function keyLines(segments: Array<{ start: number; text: string }>, limit = 30) {
  return segments.filter((segment) => /\$\s?\d|\d+(\.\d+)?\s?(%|percent|billion|million|basis points)|\b(guidance|outlook|raising|lowering|reaffirm(ing)?)\b/i.test(segment.text)).slice(-limit);
}


/** Tone in windows of the call (default two minutes), for the room's chart. */
export function toneWindows(segments: Array<{ start: number; text: string }>, seconds = 120) {
  const windows = new Map<number, string[]>();
  for (const segment of segments) { const index = Math.floor(segment.start / seconds); windows.set(index, [...(windows.get(index) || []), segment.text]); }
  return [...windows.entries()].sort((a, b) => a[0] - b[0]).map(([index, texts]) => ({ start: index * seconds, ...toneOf(texts.join(' ')) }));
}
