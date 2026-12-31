/** The words and values of a drawing, one entry for each piece of text, in the order of the page. Pure. */
export function drawingTexts(html: string): string[] {
  const tips = [...html.matchAll(/\bdata-tip\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(match => match[1] ?? match[2] ?? '');
  const shown = html.replace(/<(style|script|defs)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, '\n').split('\n');
  return [...shown, ...tips].map(text => text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_all, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }[name] ?? ' '))
    // A season or a date (2025/26, 22/23, 2026-11-30) is a name, not an amount.
    .replace(/\b(?:\d{4}-\d{2}(?:-\d{2})?|(?:(?:19|20)\d{2}|\d{2})[/\u2013]\d{2})\b/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** The same without the marks of a scale: three or more neighbours that hold only a number, in equal steps (0, 20, 40, …). */
export function withoutScaleMarks(texts: readonly string[]): string[] {
  const value = (text: string) => { const plain = text.replace(/\u2212/g, '-').replace(/[,\s%$€£]/g, '').replace(/[kKmMbB]$/, ''); return /^-?\d+(?:\.\d+)?$/.test(plain) ? Number(plain) : null; };
  const out: string[] = [];
  for (let at = 0; at < texts.length;) {
    const first = value(texts[at]), second = at + 1 < texts.length ? value(texts[at + 1]) : null;
    let end = at + 1;
    if (first !== null && second !== null && second !== first) {
      const step = second - first; let last = second; end = at + 2;
      while (end < texts.length) { const next = value(texts[end]); if (next === null || Math.abs(next - last - step) > Math.abs(step) * 1e-6) break; last = next; end++; }
      if (end - at < 3) end = at + 1;
    }
    if (end - at < 3) out.push(texts[at]);
    at = end;
  }
  return out;
}
