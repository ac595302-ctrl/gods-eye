/** Which tabs of a row fit whole in `room`, by their widths. With all of them there is no arrow; else the arrow has its
 * place, the open tab is always one of them, and the others keep their order. The tabs of `first` get their room before
 * the others (owner, 23 Dec 2026: both desks stand in the row in every view). */
export function sectionsThatFit(widths: readonly number[], gap: number, room: number, arrow: number, open: number, first: readonly number[] = []): number[] {
  const all = widths.map((_, index) => index), size = (indexes: readonly number[]) => indexes.reduce((sum, index) => sum + widths[index], 0) + gap * Math.max(0, indexes.length - 1);
  if (size(all) <= room) return all;
  const kept = open >= 0 && open < widths.length ? [open] : [];
  const add = (indexes: readonly number[]) => {
    for (const index of indexes) {
      if (kept.includes(index)) continue;
      if (size([...kept, index]) + gap + arrow > room) return;
      kept.push(index);
    }
  };
  add(first);
  add(all);
  return kept.sort((a, b) => a - b);
}
