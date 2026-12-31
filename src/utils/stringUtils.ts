export function levenshteinDistance(a: string, b: string): number {
  // Exact distance, two rolling rows rather than an O(a*b) allocation.
  let previous = Array.from({ length: a.length + 1 }, (_, index) => index);
  let current = new Array<number>(a.length + 1);
  for (let i = 1; i <= b.length; i++) {
    current[0] = i;
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        current[j] = previous[j - 1];
      } else {
        current[j] = Math.min(previous[j - 1], current[j - 1], previous[j]) + 1;
      }
    }
    [previous, current] = [current, previous];
  }
  return previous[a.length];
}

export function similarityScore(a: string, b: string): number {
  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();
  if (aLower === bLower) return 1;
  const distance = levenshteinDistance(aLower, bLower);
  const maxLength = Math.max(a.length, b.length);
  return (maxLength - distance) / maxLength;
}
