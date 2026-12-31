/** Blue-family colours that carry a meaning, so neither look may change them: the build step (scripts/themeCss.ts)
 * leaves a declaration as written when its rule's selector or its property matches one of these. Add a pattern here
 * with the reason; do not add chrome (selection, borders, accents), which must follow the look. */
const KEEP_SELECTORS: readonly RegExp[] = [
  // Political lean of a source: blue is "left" on every surface that shows a rating.
  /(?:^|[^a-z])bias(?:[^a-z]|$)|(?:^|[^a-z])lean(?:[^a-z]|$)|coverage-(?:bar|split|side|left|centre|center|right)/i,
  // Settings › Appearance: each look's own small picture.
  /app-look-swatch/,
];
/** Variables whose name says they hold a data colour. */
const KEEP_PROPERTIES = /^--(?:data|series|bias|lean|team|party)-/;

export const keepsHue = (selector: string, property: string) => KEEP_PROPERTIES.test(property) || KEEP_SELECTORS.some(pattern => pattern.test(selector));
