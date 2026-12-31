
import { researchOutputUrl } from '../../../shared/researchOutputUrl';

const separator: Record<string, string> = { sol: '/', bsol: '\\', colon: ':', period: '.', percnt: '%', amp: '&', tab: '\t', newline: '\n' };
const escaped = /&(?:#(x[a-f0-9]{1,8}|\d{1,10});?|(sol|bsol|colon|period|percnt|amp|tab|newline);)|%([a-f0-9]{2})/gi;

/** Only used for recognition. Never turn encoded text into a link or a
 * capability. Recognise the same dot segments as URL and Markdown parsers. */
function normalized(value: string) {
  let text = value;
  for (let pass = 0; pass < 4; pass++) {
    const next = text.replace(escaped, (whole, point: string, name: string, encoded: string) => {
      if (name) return separator[name.toLowerCase()];
      const n = encoded ? parseInt(encoded, 16) : /^x/i.test(point) ? parseInt(point.slice(1), 16) : Number(point);
      return n <= 127 ? String.fromCharCode(n) : whole;
    });
    if (next === text) break;
    text = next;
  }
  return text.replace(/[\s\u0000-\u001f\u007f\u200b-\u200f\ufeff]/g, '').replaceAll('\\', '/').toLowerCase();
}
export function hasWorkspaceLink(value: string) {
  if (!/[/%\\&]/.test(value)) return false;
  const test = normalized(value);
  return /(?:^|\/|:|[("'`])(?:api\/[^?#]{0,350}?\/)?workspace\/[^?#]{0,350}?originals(?:\/|[?#]|$)/.test(test)
    || /(?:^|\/)originals\/[a-f0-9]{8}-[a-f0-9-]{27,}/.test(test)
    || /(?:^|\/)api\/workspace\//.test(test);
}

/** Report publication deliberately accepts only public, absolute URLs.
 * The standalone page places verified pictures through a separate adapter. */
export function publicReportLink(value: string) {
  if (!/^https?:\/\/[^\s\\&][^\s\\]*$/i.test(value) || hasWorkspaceLink(value)) return undefined;
  const checked = researchOutputUrl(value);
  if (!checked || hasWorkspaceLink(checked)) return undefined;
  return value;
}

export const OMITTED = 'Local map picture omitted.';
export const LOCAL_PICTURE = /!\[([^\]\n]{0,300})\]\((\/api\/workspace\/originals\/[^\s()<>]{1,4000})\)/gi;
export function reportMessageMarkdown(input: string): string {
  return input.replace(LOCAL_PICTURE, OMITTED)
    .replace(/!?\[[^\]\n]{0,300}\]\(([^)\n]{1,4000})\)/g, (all, target: string) =>
      hasWorkspaceLink(target) ? OMITTED : publicReportLink(target) ? all : 'Local link omitted.')
    .replace(/\S+/g, token => hasWorkspaceLink(token) ? OMITTED : token);
}

/** Never silently change the operator's text at the point of sending. */
export function assertShareableText(...fields: string[]) {
  if (fields.some(value => hasWorkspaceLink(value) || reportMessageMarkdown(value) !== value))
    throw Error('Remove the local link before sharing this text. A map picture can be copied separately.');
}
