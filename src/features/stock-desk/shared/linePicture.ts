/** Scales for a line over time, without drawing: round ticks, and month or year names that never touch. */
export function roundTicks(low: number, high: number, wanted = 4): number[] {
  if (!(high > low)) return [low];
  const rough = (high - low) / wanted, power = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 2.5, 5, 10].map((times) => times * power).find((size) => size >= rough * 0.999)!;
  const ticks: number[] = []; for (let value = Math.ceil(low / step - 1e-9) * step; value <= high + step * 1e-9; value += step) ticks.push(Number(value.toPrecision(12)));
  return ticks;
}
/** The first day of each month (or of each year, over a long span), with the room in pixels that a name needs. */
export function dateTicks(dates: string[], place: (index: number) => number, room: number): Array<{ index: number; text: string }> {
  if (dates.length < 2) return [];
  const years = (Date.parse(dates.at(-1)!) - Date.parse(dates[0])) / 31_557_600_000 > 2.2, part = years ? 4 : 7, ticks: Array<{ index: number; text: string }> = [];
  for (let index = 1; index < dates.length; index += 1) {
    if (dates[index].slice(0, part) === dates[index - 1].slice(0, part)) continue;
    const last = ticks.at(-1); if (last && place(index) - place(last.index) < room) continue;
    ticks.push({ index, text: years ? dates[index].slice(0, 4) : new Date(`${dates[index]}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) });
  }
  return ticks;
}
/** At most `most` places of a long series, with the first, the last, and the highest and lowest of every step kept, so
 * that a year of days and ten years of days draw at the same cost and no peak is lost. */
export function thinned(values: number[], most: number): number[] {
  if (values.length <= most) return values.map((_value, index) => index);
  const kept = new Set([0, values.length - 1]), size = values.length / (most / 2);
  for (let start = 0; start < values.length; start += size) {
    let low = Math.floor(start), high = low; for (let index = low; index < Math.min(values.length, start + size); index += 1) { if (values[index] < values[low]) low = index; if (values[index] > values[high]) high = index; }
    kept.add(low); kept.add(high);
  }
  return [...kept].sort((a, b) => a - b);
}
