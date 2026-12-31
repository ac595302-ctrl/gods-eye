/** The start of an answer as plain text for the card over the map: no headings, code, links or citation marks, cut at a
 * sentence end, never mid-sentence with an ellipsis (owner, 4 Dec 2026). The full answer, with its citations, is in the
 * Analysis tab. */
export function answerExcerpt(markdown: string, max = 300): string {
  const text = markdown.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/^\s{0,3}(#{1,6}\s.*|\|.*|[-*_]{3,})$/gm, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/\[(?:[A-Z]{1,2}:?[\w:-]*\d[\w:-]*)(?:\s*,\s*[A-Z]{1,2}:?[\w:-]*\d[\w:-]*)*\]/g, '').replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '').replace(/[*_`>]+/g, '').replace(/\s+([.,;:])/g, '$1').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max), sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (sentence > max * .45) return cut.slice(0, sentence + 1);
  // A long first sentence is kept whole (up to about twice the length); otherwise the whole text is shown.
  const next = text.slice(max).search(/[.!?](\s|$)/);
  return next >= 0 && next < max ? text.slice(0, max + next + 1) : text;
}
