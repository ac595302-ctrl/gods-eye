export const CHARSET_SNIFF_BYTES = 1024;
/** A fetched document's declared character set: the HTTP Content-Type charset first,
 * then a byte-order mark, then an XML declaration or HTML meta charset in the
 * first bytes. Unknown or missing labels keep UTF-8. (ISO-8859-1 feeds such as
 * Folha de S.Paulo's were decoded as UTF-8, which replaced accented letters.) */
export function declaredCharset(contentType: string | null, head: Uint8Array): string {
  const usable = (label: string | undefined) => {
    if (!label) return undefined;
    try { return new TextDecoder(label.trim()).encoding; } catch { return undefined; }
  };
  const declared = usable(/;\s*charset\s*=\s*"?([^";\s]+)/i.exec(contentType || '')?.[1]);
  if (declared) return declared;
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return 'utf-8';
  if (head[0] === 0xfe && head[1] === 0xff) return 'utf-16be';
  if (head[0] === 0xff && head[1] === 0xfe) return 'utf-16le';
  const ascii = new TextDecoder('latin1').decode(head.subarray(0, CHARSET_SNIFF_BYTES));
  const inline = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(ascii)?.[1]
    || /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(ascii)?.[1];
  return usable(inline) || 'utf-8';
}
