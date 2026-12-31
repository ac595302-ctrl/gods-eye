/** How many rows a maintenance step looks at, set by how long the last step took (24 Dec 2026: a window of 2,000 or 5,000
 * receipts was one statement of 1.3 to 2.2 s from a cold disk, and every request waited). Starts small, doubles while a
 * step is quick, and falls at once when one is slow. */
export function timedWindow(least: number, most: number, wanted = 25) {
  let rows = Math.min(most, Math.max(least, 100));
  return {
    get rows() { return rows; },
    took(ms: number) {
      if (ms > wanted * 2) rows = Math.max(least, Math.floor(rows * Math.max(0.1, wanted / ms)));
      else if (ms < wanted / 2) rows = Math.min(most, rows * 2);
    },
  };
}
