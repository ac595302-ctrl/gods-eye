import { mapColours, themedRgb, type ColourRole, type Rgb, type ThemeName } from './themeColour';

/** The app's look for CSS and markup that is written while the app runs, such as an interactive answer: the build step
 * (scripts/themeCss.ts) never sees those colours, so an answer stayed navy in Dark (21 Dec 2026). Same rule, no DOM. */
const INK = /^(?:color|fill|stroke|caret-color|accent-color|outline(?:-color)?|border(?:-(?:top|right|bottom|left|block|inline))?(?:-color)?|text-decoration(?:-color)?)$/i;
const roleOf = (property: string): ColourRole => (INK.test(property.trim()) ? 'ink' : 'surface');
type Paint = (rgb: Rgb, role: ColourRole) => Rgb;
const inLook = (look: ThemeName): Paint => (rgb, role) => themedRgb(rgb, look, role);
const valueIn = (property: string, value: string, paint: Paint) => mapColours(value, colour => [...paint(colour.rgb, roleOf(property))]) ?? value;

/** Style rules, or the declarations of one style attribute. Selectors such as #add are not values and stay as written. */
export const lookCss = (css: string, look: ThemeName) => paintCss(css, inLook(look));
function paintCss(css: string, paint: Paint): string {
  return css.replace(/([{;]|^)(\s*)([\w-]+)(\s*:)([^;{}]*)(?=[;}]|$)/g, (_all, before: string, space: string, property: string, colon: string, value: string) => before + space + property + colon + valueIn(property, value, paint));
}

/** Serialized markup: its style elements, style attributes and drawing attributes. */
export const lookMarkup = (html: string, look: ThemeName) => paintMarkup(html, inLook(look));
/** Any other rule for the written colours of a markup, on the same walk. */
export function paintMarkup(html: string, paint: Paint): string {
  return html
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_all, open: string, css: string, close: string) => open + paintCss(css, paint) + close)
    .replace(/(<[a-z][^<>]*?)(?=\/?>)/gi, tag => tag
      .replace(/(\sstyle=")([^"]*)(")/gi, (_all, open: string, css: string, close: string) => open + paintCss(css, paint) + close)
      .replace(/(\s(fill|stroke|stop-color|flood-color|color)=")([^"]*)(")/gi, (_all, open: string, property: string, value: string, close: string) => open + valueIn(property, value, paint) + close));
}
