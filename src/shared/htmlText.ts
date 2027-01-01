/** Readable text from publisher markup that arrived entity-encoded (for example a feed title double-encoded as
 * "Huang&amp;#039;s", which the XML parser leaves as "Huang&#039;s"). One pass, so literal text such as "&amp;lt;"
 * keeps its meaning; unknown names stay as written. Presentation and admission both use it (24 Nov 2026). */
const NAMED: Record<string, string> = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  ndash: '–', mdash: '—', hellip: '…', middot: '·', eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', uacute: 'ú', iacute: 'í', ntilde: 'ñ', uuml: 'ü', ouml: 'ö', auml: 'ä',
};

/** Some feeds encode a CDATA section as text ("&lt;![CDATA[ Title ]]&gt;"), so after decoding the markup is left in
 * the title. A CDATA wrapper is never readable text; its content is (4 Dec 2026). */
export function unwrapCdata(value: string): string {
  if (!value.includes('CDATA[')) return value;
  return value.replace(/<?!\[CDATA\[\s*([\s\S]*?)\s*\]\]>?/g, '$1').trim();
}

export function decodeHtmlText(value: string): string {
  if (!value.includes('&')) return unwrapCdata(value);
  return unwrapCdata(decodeEntities(value));
}

function decodeEntities(value: string): string {
  return value.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, (entity, body: string) => {
    if (body[0] !== '#') return NAMED[body.toLowerCase()] ?? entity;
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity;
  });
}

/** A feed's summary as a reader sees it: decoded, without what is left of a link's markup (some feeds nest a link in a
 * link's address, which leaves `Name">Name`) and without a syndication line before the text. */
export function readableFeedSnippet(value: string): string {
  const decoded = decodeHtmlText(value), text = decoded.replace(/([^\s"<>]{2,60})">\s*\1/g, '$1').replace(/^This article was originally published on [^.!?]{2,160}[.!?]\s+/i, '')
    // Even English editions can have localized boilerplate. Remove it before language detection.
    .replace(/\s*La entrada .{2,400}? se publicó primero en [^.]{2,120}\.?\s*$/iu, '')
    // WordPress feed footers ("The post <title> appeared first on <site>.") and truncation marks are not the summary.
    .replace(/\s*The post .{2,400}? appeared first on [^.]{2,120}\.?\s*$/i, '')
    .replace(/\s*\[(?:\.{3}|…)\]\s*$/, '').trim();
  return text && /\[(?:\.{3}|…)\]$/.test(decoded.trim()) && !/[.!?…"”')]$/.test(text) ? `${text}…` : text;
}
