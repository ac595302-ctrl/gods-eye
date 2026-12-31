const PICTURE_SIGN = '(?:(?![©®™])\\p{Extended_Pictographic}|\\p{Regional_Indicator}|[\\u{1F3FB}-\\u{1F3FF}\\uFE0F\\u200D\\u20E3])';
const LEADING = new RegExp(`^((?:\\*\\*)?)(?:${PICTURE_SIGN})+\\s*`, 'u'), TRAILING = new RegExp(`\\s*(?:${PICTURE_SIGN})+$`, 'u');

/** Headings, list items, table cells and labels without the picture signs that some models put in front of them. */
export function plainLabel(text: string): string {
  const plain = text.replace(LEADING, '$1').replace(TRAILING, '');
  if (plain.trim()) return plain;
  return /[✅✔☑]/u.test(text) ? 'Yes' : /[❌✖❎]/u.test(text) ? 'No' : text;
}
